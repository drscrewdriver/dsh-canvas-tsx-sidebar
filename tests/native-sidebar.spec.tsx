/**
 * Native sidebar seat.
 *
 * On hosts that ship `dsh-client-ui-sidebar-right` the report tab is registered
 * in two stages: the tab TYPE on the registry, then the BODY under the
 * `sidebar.right.pane.tab` seat keyed by that type's id. The tests pin the
 * availability probe (a half-present host must stay inert, a strict context
 * must not throw), the two-stage wiring, the disposal order and the body's
 * error/success states.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { nativeSidebarAvailable, registerNativeReportTab } from '../src/client/native-sidebar'

const SEAT = 'sidebar.right.pane.tab'
const DEPS = { id: 'canvas-report', kind: 'canvas', order: 3, t: (key: string): string => key }

interface CapturedDefinition {
  id: string
  kind: string
  title: (address: string) => string
  guide?: { id: string; order: number; title: () => string; description?: () => string }[]
}

interface CapturedSeat {
  options: Record<string, unknown>
  component: (props: unknown) => ReactNode
}

function fakeContext(services: Record<string, unknown>): unknown {
  return { get: (name: string) => services[name] }
}

function fakeHost(): {
  services: Record<string, unknown>
  definitions: CapturedDefinition[]
  seats: CapturedSeat[]
  events: string[]
} {
  const definitions: CapturedDefinition[] = []
  const seats: CapturedSeat[] = []
  const events: string[] = []
  const registry = {
    register(definition: CapturedDefinition): () => void {
      definitions.push(definition)
      return (): void => {
        events.push('type')
      }
    },
  }
  const slots = {
    inject(key: string, callback: () => (() => void) | undefined): () => void {
      events.push(`inject:${key}`)
      const inner = callback()
      return (): void => {
        events.push('seat')
        inner?.()
      }
    },
    register(options: Record<string, unknown>, component: (props: unknown) => ReactNode): () => void {
      seats.push({ options, component })
      return (): void => {
        events.push('seat-body')
      }
    },
  }
  return { services: { sidebarRightTabs: registry, sidebarRight: {}, slots }, definitions, seats, events }
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function ok(value: unknown): Response {
  return { ok: true, status: 200, json: async () => ({ ok: true, value }) } as unknown as Response
}

function seatOf(host: ReturnType<typeof fakeHost>): CapturedSeat {
  const seat = host.seats[0]
  if (seat === undefined) throw new Error('no seat registered')
  return seat
}

describe('nativeSidebarAvailable', () => {
  it('needs the registry, the controller and the slot service together', () => {
    const full = { sidebarRightTabs: { register: () => () => {} }, sidebarRight: {}, slots: {} }
    expect(nativeSidebarAvailable(fakeContext(full) as never)).toBe(true)
    expect(nativeSidebarAvailable(fakeContext({ sidebarRight: {}, slots: {} }) as never)).toBe(false)
    expect(nativeSidebarAvailable(fakeContext({ sidebarRightTabs: {}, sidebarRight: {}, slots: {} }) as never)).toBe(false)
    expect(
      nativeSidebarAvailable(
        fakeContext({ sidebarRightTabs: { register: 1 }, sidebarRight: {}, slots: {} }) as never,
      ),
    ).toBe(false)
    expect(nativeSidebarAvailable(fakeContext({ sidebarRightTabs: { register: () => () => {} }, slots: {} }) as never)).toBe(false)
  })

  it('survives a strict context that throws on an undeclared service', () => {
    const strict = {
      get(): unknown {
        throw new Error('cannot get an undeclared service')
      },
    }
    expect(nativeSidebarAvailable(strict as never)).toBe(false)
  })
})

describe('registerNativeReportTab', () => {
  it('stages the tab type, then the keyed seat', () => {
    const host = fakeHost()
    registerNativeReportTab(fakeContext(host.services) as never, host.services.sidebarRightTabs as never, DEPS)

    const definition = host.definitions[0]!
    expect(definition.id).toBe('canvas-report')
    expect(definition.kind).toBe('canvas')
    expect(definition.title('anything')).toBe('tab.title')
    expect(definition.guide).toHaveLength(1)
    expect(definition.guide![0]!.id).toBe('canvas-report')
    expect(definition.guide![0]!.order).toBe(3)
    expect(definition.guide![0]!.description?.()).toBe('tab.desc')

    expect(host.seats).toHaveLength(1)
    const seat = seatOf(host)
    expect(seat.options['name']).toBe(SEAT)
    expect(seat.options['key']).toBe('canvas-report')
    const inject = seat.options['inject'] as (sessionId: string) => Record<string, unknown>
    expect(inject('s9')).toEqual({ t: DEPS.t, sessionId: 's9' })
  })

  it('unwinds the seat before the type', () => {
    const host = fakeHost()
    const dispose = registerNativeReportTab(fakeContext(host.services) as never, host.services.sidebarRightTabs as never, DEPS)
    dispose()
    expect(host.events).toEqual([`inject:${SEAT}`, 'seat', 'seat-body', 'type'])
  })

  it('returns an inert disposer when the host lacks the seat', () => {
    const host = fakeHost()
    const dispose = registerNativeReportTab(fakeContext({}) as never, undefined, DEPS)
    expect(typeof dispose).toBe('function')
    expect(() => dispose()).not.toThrow()
    expect(host.definitions).toHaveLength(0)
    expect(host.seats).toHaveLength(0)
  })

  it('shows the error copy when no workspace can be resolved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    const host = fakeHost()
    registerNativeReportTab(fakeContext(host.services) as never, host.services.sidebarRightTabs as never, DEPS)
    const Body = seatOf(host).component
    await act(async () => {
      root.render(createElement(Body as never, { t: DEPS.t, sessionId: 's1' }))
    })
    await flush()
    expect(container.textContent).toBe('state.error')
  })

  it('mounts the report tab once the gateway reports the workspace', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(String(url))
        return ok({ cwd: '/ws' })
      }),
    )
    const host = fakeHost()
    registerNativeReportTab(fakeContext(host.services) as never, host.services.sidebarRightTabs as never, DEPS)
    const Body = seatOf(host).component
    await act(async () => {
      root.render(createElement(Body as never, { t: DEPS.t, sessionId: 's1' }))
    })
    await flush()
    expect(calls[0]).toBe('/canvas/api/session.info')
    expect(container.textContent).toContain('state.noPathHint')
    const input = container.querySelector('input')
    expect(input?.getAttribute('placeholder')).toBe('input.placeholder')
    expect(container.querySelector('[aria-label="input.placeholder"]')).toBe(input)
  })
})
