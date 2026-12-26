/**
 * Browser half: registers a Canvas report viewer and tab with better-sidebar.
 *
 * We register two entry points:
 *
 * 1. **File viewer** (`exts: ['tsx']`, priority 50): claims every `.tsx` the
 *    user opens. For `.canvas.tsx` it renders a live document with a
 *    code/preview toggle; for other `.tsx` it shows a monospace source view
 *    (a faithful fallback — the source is always available). The user can
 *    disable the viewer in the Side card settings, which restores the
 *    built-in code viewer.
 *
 * 2. **Tab** (`order: 60`, `single: true`): a manual-preview surface with a
 *    path input, useful for inspecting a canvas without opening it in the
 *    editor.
 *
 * Registration contract (docs/external-plugin-guide.md §3/§4):
 * - `inject` declares the services we need; Cordis activates us only once
 *   `betterSidebar` is published, so registration order is irrelevant.
 * - Every `register*` call rides `ctx.effect(fn, label)` so the returned
 *   disposer is revoked on fiber teardown (HMR / disable).
 * - We are a SOFT dependency: when better-sidebar is not installed the tab
 *   registers through the host's own right-sidebar (`native-sidebar.tsx`,
 *   0.1.5+) with the report tab only; on hosts without either surface the
 *   plugin is inert.
 */
import { createElement } from 'react'
import type {} from 'dsh-better-sidebar/client/service'
import type { BetterSidebarService } from 'dsh-better-sidebar/client/service'
import type { Context } from '@deepseek-ai/cordis'
import { CanvasReportTab } from './CanvasReportTab'
import { registerNativeReportTab } from './native-sidebar'
import type { NativeTabRegistryLike } from './native-sidebar'
import { CanvasFileViewer, VIEWER_ID } from './canvas/canvas-viewer'
import { CanvasIcon } from './CanvasIcon'
import { dictionaries, NS } from './locales'

/** Tab type id. Package-prefixed so it cannot collide with a built-in type. */
export const TAB_ID = 'dsh-canvas-tsx:report'

/** Tab kind on the native host-sidebar path (openTab/guide dispatch key). */
export const TAB_KIND = 'canvas-report'

/** Services required before `apply` runs. */
// Host services only — both present on every rc line this plugin claims
// (locale since 0.1.0-rc.2, per dsh-brief-sidebar's generation-neutral list).
// The 0.1.7+ strict-proxy ctx THROWS on `ctx.get` of an undeclared name, so
// `locale` must be declared here or the dictionaries never register (the
// 0.1.5 raw-`tab.title` chip). Third-party services (betterSidebar) and
// generation-specific host services (sidebarRightTabs, absent ≤0.1.2) stay
// OUT of this list and ride the deferred ctx.inject arms in apply — declaring
// those would pend the client entry forever on hosts without them (playbook §1).
export const inject = ['locale', 'slots']

/**
 * Structural view of the DSH locale service. Kept local on purpose: reaching
 * for `@deepseek-ai/dsh-client-ui-slots` types would pull a second type graph
 * into a browser-only plugin. Only the two members we call are declared.
 */
interface LocaleLike {
  register(ns: string, localeOrDicts: string | Record<string, Record<string, string>>, dict?: Record<string, string>): () => void
  bind(ns: string): (key: string) => string
}

/**
 * Narrow the locale service. The 0.1.7+ loader wraps ctx in a strict proxy that
 * THROWS on undeclared property reads (empty inject list), so the property read
 * rides a try/catch with a ctx.get fallback — same discipline as softSvc.
 */
function localeOf(ctx: Context): LocaleLike | undefined {
  let locale: LocaleLike | undefined
  try {
    locale = (ctx as unknown as { locale?: LocaleLike }).locale
  } catch { /* strict proxy: undeclared service read */ }
  if (locale === undefined) {
    try {
      locale = (ctx as unknown as { get?: (n: string) => unknown }).get?.('locale') as LocaleLike | undefined
    } catch { /* ignore */ }
  }
  if (locale === undefined) return undefined
  if (typeof locale.register !== 'function' || typeof locale.bind !== 'function') return undefined
  return locale
}

/** Console prefix for the environment probe and registration attribution. */
const LOG = '[dsh-canvas-tsx-sidebar]'

/**
 * Run a registration thunk, attributing a thrown failure to the console
 * instead of the cordis effect void: a bare throw inside `ctx.effect` leaves
 * the field reader with an empty sidebar and no clue which arm died (the
 * 0.1.5 question this probe exists to answer). Returns a disposer either way.
 */
function guarded(label: string, run: () => (() => void) | undefined | void): () => void {
  try {
    const dispose = run()
    return typeof dispose === 'function' ? (dispose as () => void) : () => {}
  } catch (error) {
    console.error(`${LOG} ${label} failed`, error)
    return () => {}
  }
}

/**
 * Browser-face apply.
 * @param ctx - the client root context.
 */
export function apply(ctx: Context): void {
  const locale = localeOf(ctx)

  // Plugin-owned dictionaries. Consumer plugins must not depend on
  // better-sidebar's internal `t()` or its `betterSidebar` namespace (§10),
  // so we register our own namespace through the DSH locale service.
  // ONE two-arg call. The per-locale three-arg overload was the 0.1.2 field
  // failure: the host's register() THROWS on a locale that is already
  // present, so nine effects turned any re-activation (HMR, fiber teardown)
  // into partial `already has locale` explosions and the tab chips fell back
  // to raw keys. One call, one snapshot — same shape dsh-brief-sidebar ships
  // and that works across every rc line.
  if (locale !== undefined) {
    ctx.effect(
      () => locale.register(NS, dictionaries),
      'dsh-canvas-tsx-sidebar: dictionaries',
    )
  }

  /** Translate one of our keys; unknown namespaces/keys fall back to the key. */
  const t = (key: string): string => {
    if (locale === undefined) return key
    try {
      return locale.bind(NS)(key) || key
    } catch {
      return key
    }
  }

  // Sidebar surface, acquired DEFERRED. better-sidebar is a third-party
  // plugin with no ordering guarantee against us, and the host tab registry
  // can publish after this apply too — an immediate `ctx.get` misses either
  // one and leaves the plugin inert forever (the 0.1.2 field failure). Both
  // arms ride the deferred optional `ctx.inject`.
  //
  // better-sidebar is bound through its inject scope: each client activation
  // (HMR / plugin update) re-provides the service, disposing the old scope
  // (releasing tab + fileViewer) and re-running the callback with the new
  // service. Cleanup restores the native seat the bar displaced; a late
  // cleanup of an old scope is identity-guarded and cannot disturb the new
  // binding.
  let surface: 'none' | 'bar' | 'native' = 'none'
  let nativeDisposer: (() => void) | undefined
  let nativeRegistry: NativeTabRegistryLike | undefined
  let boundBar: BetterSidebarService | undefined
  let barDisposers: (() => void)[] = []
  let disposed = false

  const releaseNative = (): void => {
    const release = nativeDisposer
    nativeDisposer = undefined
    if (typeof release !== 'function') return
    try {
      release()
    } catch { /* a half-torn-down native seat must not block the handover */ }
  }

  const registerOnNative = (registry: NativeTabRegistryLike | undefined): void => {
    if (disposed || registry === undefined) return
    const previousRegistry = nativeRegistry
    nativeRegistry = registry
    // A bound bar owns the surface; remember the registry for cleanup re-seat.
    if (surface === 'bar' || boundBar !== undefined) return
    if (surface === 'native' && nativeDisposer !== undefined) {
      if (previousRegistry === registry) return
      surface = 'none'
      releaseNative()
    }
    if (surface !== 'none') return
    surface = 'native'
    console.info(`${LOG} surface=native`)
    // Native host, no better-sidebar: the report tab registers straight into
    // the official right sidebar; the file-viewer seat is not ported (see
    // native-sidebar.tsx scope notes) and `.tsx` opens keep their host viewer.
    nativeDisposer = guarded('native tab', () => registerNativeReportTab(ctx, registry, { id: TAB_ID, kind: TAB_KIND, order: 60, t }))
  }

  const releaseBar = (): void => {
    const disposers = barDisposers.splice(0).reverse()
    boundBar = undefined
    for (const dispose of disposers) {
      try {
        dispose()
      } catch (error) {
        console.error(`${LOG} bar disposer failed`, error)
      }
    }
  }

  /** Identity-guarded cleanup for one bar scope; restores the native seat. */
  const cleanupBarScope = (service: BetterSidebarService): void => {
    if (boundBar !== service) return
    releaseBar()
    surface = 'none'
    registerOnNative(nativeRegistry)
  }

  const bindBar = (service: BetterSidebarService): boolean => {
    if (typeof (service as unknown as { registerTab?: unknown }).registerTab !== 'function') return false
    if (boundBar === service) return true
    if (boundBar !== undefined) {
      releaseBar()
      surface = 'none'
    }
    // Dictionary self-check: a raw key here means the locale namespace never
    // landed (register threw or locale was absent at apply), which is the
    // `tab.title` chip failure this probe exists to attribute.
    console.info(`${LOG} title=${JSON.stringify(t('tab.title'))}`)
    let disposeTab: () => void
    try {
      disposeTab = service.registerTab({
        id: TAB_ID,
        title: () => t('tab.title'),
        description: () => t('tab.desc'),
        icon: (size: number) => CanvasIcon(size),
        order: 60, // built-ins: editor 10, git 20, subagent 30, sidechat 35, terminal 40, browser 50
        single: true, // ≡ dedupeKey: () => id — reopen focuses the existing tab
        component: props =>
          createElement(CanvasReportTab, {
            t,
            scope: props.scope,
            tab: props.tab,
            // `bar`, not `props.store` — updateTab lives on the service.
            service,
            visible: props.visible,
          }),
      })
    } catch (error) {
      console.error(`${LOG} registerTab failed`, error)
      // The bar rejected the board: do not claim the surface; keep/restore native.
      if (surface === 'none') registerOnNative(nativeRegistry)
      return false
    }
    // File viewer: claims every .tsx; a canvas file renders as a live document,
    // anything else shows the raw source. The Side card settings page gets an
    // enable/disable switch so the user can restore the built-in code viewer.
    let disposeViewer: () => void = () => {}
    try {
      const viewerDispose = service.registerFileViewer({
        id: VIEWER_ID,
        title: () => t('viewer.title'),
        icon: (size: number) => CanvasIcon(size),
        exts: ['tsx'],
        priority: 50, // above default 0; built-in `code` viewer sits at -100
        fetchStrategy: 'fsRead',
        component: props =>
          createElement(CanvasFileViewer, {
            scope: props.scope,
            path: props.path,
            title: props.title,
          }),
      })
      if (typeof viewerDispose === 'function') disposeViewer = viewerDispose
    } catch (error) {
      console.error(`${LOG} registerFileViewer failed`, error)
    }
    if (surface === 'native') {
      releaseNative()
      console.info(`${LOG} surface=bar (handed over from native)`)
    } else {
      console.info(`${LOG} surface=bar`)
    }
    surface = 'bar'
    boundBar = service
    barDisposers = [
      typeof disposeTab === 'function' ? disposeTab : () => {},
      disposeViewer,
    ]
    return true
  }

  // Arm 1: better-sidebar, always through the inject scope. It fires
  // immediately when the service already exists and again on every
  // replacement; scope disposal disposes tab + fileViewer and restores native.
  ;(ctx as unknown as {
    inject: (
      deps: string[],
      cb: (scope: {
        betterSidebar?: BetterSidebarService
        get?: (n: string) => unknown
        effect?: (fn: () => unknown, label?: string) => unknown
      }) => unknown,
    ) => void
  }).inject(['betterSidebar'], (scope) => {
    let svc: BetterSidebarService | undefined
    try { svc = scope.betterSidebar } catch { /* strict proxy */ }
    if (svc === undefined) {
      try { svc = scope.get?.('betterSidebar') as BetterSidebarService | undefined } catch { /* ignore */ }
    }
    if (svc === undefined) return
    if (!bindBar(svc)) return
    const cleanup = (): void => cleanupBarScope(svc)
    if (typeof scope.effect === 'function') {
      scope.effect(() => cleanup, 'dsh-canvas-tsx-sidebar: bar binding')
    }
    return cleanup
  })

  // Arm 2: the host's own tab registry (0.1.5+). Never fires on ≤0.1.2. The
  // registry is read from the INJECTED scope — a root ctx.get of this
  // undeclared service is denied by the strict proxy (the 0.1.7 silent no-op).
  ;(ctx as unknown as {
    inject: (deps: string[], cb: (scope: { sidebarRightTabs?: NativeTabRegistryLike }) => void) => void
  }).inject(['sidebarRightTabs'], (scope) => {
    registerOnNative(scope.sidebarRightTabs)
  })

  // Root unload cleanup: release whichever surface is live (bar or native).
  ctx.effect(
    () => () => {
      disposed = true
      releaseBar()
      surface = 'none'
      releaseNative()
    },
    'dsh-canvas-tsx-sidebar: surface cleanup',
  )
  // One-line environment snapshot: what this apply could see at mount time.
  // Cross-reference with the `surface=` line to tell "arm never fired" from
  // "arm fired and registration threw" (guarded logs that part).
  try {
    let nativeTabsAtApply = false
    try {
      nativeTabsAtApply =
        (ctx as unknown as { get?: (n: string) => unknown }).get?.('sidebarRightTabs') !== undefined
    } catch {
      nativeTabsAtApply = false /* strict proxy denies the undeclared read */
    }
    const env = {
      locale: locale !== undefined,
      barAtApply: boundBar !== undefined,
      nativeTabsAtApply: nativeTabsAtApply || nativeRegistry !== undefined,
    }
    console.info(`${LOG} env ${JSON.stringify(env)}`)
    // localStorage breadcrumb: the console listener is unreliable across
    // navigations in the farm probe harness, this key survives reloads.
    try {
      localStorage.setItem('dsh-canvas-env', JSON.stringify(env))
    } catch { /* private mode */ }
  } catch { /* console may be absent in a stripped host */ }
}
