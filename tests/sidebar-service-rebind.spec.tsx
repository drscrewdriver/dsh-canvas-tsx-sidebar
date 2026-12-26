/**
 * better-sidebar 服务重载后的重新绑定（canvas-tsx-sidebar）。
 *
 * 现场：better-sidebar 每次 client 激活重新 provide('betterSidebar', service)（HMR /
 * 插件更新）。旧实现首启 ctx.get / 属性读命中就用根 ctx.effect 一次性挂死 tab 与
 * fileViewer，surface 锁成 'bar'：服务被替换后旧注册不释放、新 service 收不到注册，
 * 服务被撤回时也不会恢复 host 原生右栏座位。
 *
 * 契约：
 *   1) 首启已有 service 也必须经 ctx.inject 订阅并绑定到 inject scope；
 *   2) bar1 上 tab + fileViewer 都注册；scope 清理后两者 disposer 都被调、native 恢复；
 *   3) bar2 到达后 tab + fileViewer 重新注册且旧 service 无重复调用；descriptor 字段不变；
 *   4) 旧 scope 迟到清理不影响 bar2；bar2 撤回后两者释放并再次恢复 native；
 *   5) 首启无 service → 先落 native；bar 到达后交接，撤回后重新落回 native。
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- dynamic fake ctx in a unit test */
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/client/index'

const TAB_ID = 'dsh-canvas-tsx:report'
const VIEWER_ID = 'dsh-canvas-tsx:viewer'

function makeBar(tag: string) {
  const tabs: any[] = []
  const viewers: any[] = []
  const disposed: string[] = []
  const openTab = vi.fn()
  const bar = {
    registerTab: vi.fn((descriptor: any) => {
      tabs.push(descriptor)
      return () => { disposed.push('tab:' + descriptor.id) }
    }),
    registerFileViewer: vi.fn((descriptor: any) => {
      viewers.push(descriptor)
      return () => { disposed.push('viewer:' + descriptor.id) }
    }),
    openTab,
  }
  return { tag, bar, tabs, viewers, disposed, openTab }
}

function createEnv(initialBar: ReturnType<typeof makeBar> | undefined) {
  const registry = {
    definitions: [] as any[],
    disposed: [] as string[],
    register: vi.fn((def: any) => {
      registry.definitions.push(def)
      return () => { registry.disposed.push(def.id) }
    }),
  }
  const slots = {
    seats: [] as any[],
    inject: vi.fn((_key: string, cb: () => any) => {
      const inner = cb()
      return () => { inner?.() }
    }),
    register: vi.fn((options: any, component: any) => {
      slots.seats.push({ options, component })
      return () => {}
    }),
  }
  const rootCleanups: (() => void)[] = []
  const scopes: Array<{ dispose: () => void }> = []
  const barCallbacks: Array<(scope: any) => unknown> = []
  let liveBar: any = initialBar?.bar
  const locale = { register: vi.fn(() => () => {}), bind: vi.fn(() => (key: string) => key) }
  const services: Record<string, any> = { locale, slots, sidebarRightTabs: registry, sidebarRight: {} }

  const deliver = (cb: (scope: any) => unknown, svc: any) => {
    const cleanups: (() => void)[] = []
    let done = false
    const run = () => {
      if (done) return
      done = true
      for (const cleanup of cleanups.splice(0).reverse()) {
        try { cleanup() } catch { /* keep tearing down */ }
      }
    }
    const scope = {
      betterSidebar: svc,
      get: (name: string) => (name === 'betterSidebar' ? svc : undefined),
      effect: (fn: () => any) => {
        const disposer = fn()
        if (typeof disposer === 'function') {
          cleanups.push(disposer as () => void)
          return disposer
        }
        return () => {}
      },
    }
    const returned = cb(scope)
    if (typeof returned === 'function') cleanups.push(returned as () => void)
    scopes.push({ dispose: run })
  }

  const ctx = {
    get: (name: string) => {
      if (name === 'betterSidebar') return liveBar
      return services[name]
    },
    effect: (fn: () => any) => {
      const disposer = fn()
      const cleanup = typeof disposer === 'function' ? (disposer as () => void) : () => {}
      rootCleanups.push(cleanup)
      return cleanup
    },
    inject: (deps: string[], cb: (scope: any) => unknown) => {
      if (!Array.isArray(deps)) return
      if (deps.includes('betterSidebar')) {
        barCallbacks.push(cb)
        // Cordis fires the inject callback immediately when the service already exists.
        if (liveBar !== undefined) deliver(cb, liveBar)
        return
      }
      const scope: Record<string, any> = {}
      for (const dep of deps) if (services[dep] !== undefined) scope[dep] = services[dep]
      if (Object.keys(scope).length > 0) cb(scope)
    },
  } as unknown as Context
  apply(ctx)
  return {
    registry,
    slots,
    locale,
    barCallbacks,
    arrive(next: ReturnType<typeof makeBar>) {
      liveBar = next.bar
      deliver(barCallbacks[0], next.bar)
    },
    withdrawScope(index: number) {
      scopes[index]?.dispose()
    },
    disposeRoot() {
      for (const cleanup of rootCleanups.splice(0).reverse()) cleanup()
    },
  }
}

describe('sidebar service rebind (canvas-tsx-sidebar)', () => {
  it('rebinds tab + fileViewer to the replacement bar and restores native on withdrawal', () => {
    const bar1 = makeBar('bar1')
    const env = createEnv(bar1)
    try {
      // 1) Service present at mount: subscribed through inject; tab + viewer on bar1.
      expect(env.barCallbacks.length, '必须通过 ctx.inject 订阅 betterSidebar（首启已有服务也要订阅）').toBe(1)
      expect(bar1.tabs.map((t) => t.id)).toEqual([TAB_ID])
      expect(bar1.viewers.map((v) => v.id)).toEqual([VIEWER_ID])
      expect(env.registry.definitions, 'bar 在位时不得注册 native').toHaveLength(0)

      // 2) Service withdrawn: both disposers called, native seat restored.
      env.withdrawScope(0)
      expect([...bar1.disposed].sort()).toEqual([`tab:${TAB_ID}`, `viewer:${VIEWER_ID}`].sort())
      expect(env.registry.definitions.map((d) => d.id), 'bar scope 清理后必须恢复 native 类型').toEqual([TAB_ID])
      expect(env.slots.seats.length, 'native 座位（body）也必须重新注册').toBe(1)

      // 3) Replacement arrives: tab + fileViewer registered on bar2, no duplicate on bar1.
      const bar2 = makeBar('bar2')
      env.arrive(bar2)
      expect(bar2.tabs.map((t) => t.id)).toEqual([TAB_ID])
      expect(bar2.viewers.map((v) => v.id)).toEqual([VIEWER_ID])
      expect(bar1.bar.registerTab, '旧 service 不得重复注册 tab').toHaveBeenCalledTimes(1)
      expect(bar1.bar.registerFileViewer, '旧 service 不得重复注册 viewer').toHaveBeenCalledTimes(1)
      expect(env.registry.disposed, '新 bar 接管必须释放刚恢复的 native 注册').toEqual([TAB_ID])
      // Descriptor contracts preserved across rebind.
      expect(bar2.tabs[0]).toMatchObject({ id: TAB_ID, order: 60, single: true })
      expect(typeof bar2.tabs[0].title).toBe('function')
      expect(typeof bar2.tabs[0].description).toBe('function')
      expect(bar2.viewers[0]).toMatchObject({ id: VIEWER_ID, exts: ['tsx'], priority: 50, fetchStrategy: 'fsRead' })

      // 4) Late cleanup of the old scope must not disturb bar2.
      env.withdrawScope(0)
      expect(bar2.disposed, '迟到清理不得释放 bar2 的注册').toEqual([])
      expect(env.registry.definitions).toHaveLength(1)

      // 5) Withdrawing bar2 releases its own registrations and restores native again.
      env.withdrawScope(1)
      expect([...bar2.disposed].sort()).toEqual([`tab:${TAB_ID}`, `viewer:${VIEWER_ID}`].sort())
      expect(env.registry.definitions.map((d) => d.id)).toEqual([TAB_ID, TAB_ID])
    } finally {
      env.disposeRoot()
    }
  })

  it('seats native first when bar is absent, hands over on arrival, and restores native on withdrawal', () => {
    const env = createEnv(undefined)
    try {
      expect(env.barCallbacks.length, '必须注册 betterSidebar 到达回调').toBe(1)
      expect(env.registry.definitions.map((d) => d.id)).toEqual([TAB_ID])

      const bar1 = makeBar('bar1')
      env.arrive(bar1)
      expect(bar1.tabs.map((t) => t.id)).toEqual([TAB_ID])
      expect(bar1.viewers.map((v) => v.id)).toEqual([VIEWER_ID])
      expect(env.registry.disposed, '交接给 bar 时必须释放 native 座位').toEqual([TAB_ID])

      env.withdrawScope(0)
      expect([...bar1.disposed].sort()).toEqual([`tab:${TAB_ID}`, `viewer:${VIEWER_ID}`].sort())
      expect(env.registry.definitions.map((d) => d.id), '服务撤回后必须重新落 native').toEqual([TAB_ID, TAB_ID])
    } finally {
      env.disposeRoot()
    }
  })

  it('keeps native when the bar rejects registerTab, then binds when a later bar accepts', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const env = createEnv(undefined)
    try {
      expect(env.registry.definitions.map((d) => d.id)).toEqual([TAB_ID])
      const rejecting = {
        registerTab: vi.fn(() => { throw new Error('bar rejected') }),
        registerFileViewer: vi.fn(() => () => {}),
        openTab: vi.fn(),
      }
      env.arrive({ bar: rejecting } as any)
      expect(rejecting.registerTab).toHaveBeenCalledTimes(1)
      expect(rejecting.registerFileViewer, 'tag 被拒后不得继续注册 fileViewer').not.toHaveBeenCalled()
      expect(env.registry.disposed, 'bar 拒收时不得释放 native 座位').toEqual([])
      expect(error).toHaveBeenCalled()

      const bar2 = makeBar('bar2')
      env.arrive(bar2)
      expect(bar2.tabs.map((t) => t.id)).toEqual([TAB_ID])
      expect(bar2.viewers.map((v) => v.id)).toEqual([VIEWER_ID])
      expect(env.registry.disposed, '新 bar 接受后交接释放 native').toEqual([TAB_ID])

      // scope index 1 = bar2 binding (index 0 = the rejected first arrival)
      env.withdrawScope(1)
      expect([...bar2.disposed].sort()).toEqual([`tab:${TAB_ID}`, `viewer:${VIEWER_ID}`].sort())
      expect(env.registry.definitions.map((d) => d.id)).toEqual([TAB_ID, TAB_ID])
    } finally {
      error.mockRestore()
      env.disposeRoot()
    }
  })
})
