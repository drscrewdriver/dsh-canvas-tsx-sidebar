/**
 * Sidebar HTTP client.
 *
 * The client is the plugin's only wire to better-sidebar (or to its own
 * `/canvas` gateway on native hosts), so the tests pin the URL it builds, the
 * payload it sends, the envelope it unwraps and the failure classification the
 * UI relies on to tell "sidebar absent" from "path refused".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SidebarApiError,
  fsReadText,
  isOutsideWorkspace,
  isUnavailable,
  mediaUrl,
  sessionInfo,
} from '../src/client/canvas/sidebar-api'

const SCOPE = { sessionId: 's1', cwd: 'E:\\ws' }

interface Wire {
  url: string
  body: Record<string, unknown>
}

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response
}

function ok(value: unknown): Response {
  return jsonResponse({ ok: true, value })
}

function stubFetch(reply: () => Response, calls: Wire[] = []): Wire[] {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { body?: string }) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown> })
      return reply()
    }),
  )
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fsReadText', () => {
  it('posts the scoped payload to the sidebar route and unwraps the text', async () => {
    const calls = stubFetch(() => ok({ kind: 'text', content: 'export default 1', truncated: true }))
    const result = await fsReadText(SCOPE, 'try/report.canvas.tsx')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('/sidebar/api/fs.read')
    expect(calls[0]!.body).toEqual({ sessionId: 's1', cwd: 'E:\\ws', path: 'try/report.canvas.tsx' })
    expect(result).toEqual({ content: 'export default 1', truncated: true })
  })

  it('uses apiBase for native hosts and omits an empty cwd', async () => {
    const calls = stubFetch(() => ok({ kind: 'text', content: 'x', truncated: false }))
    await fsReadText({ sessionId: 's9', apiBase: '/canvas' }, 'a.canvas.tsx')
    expect(calls[0]!.url).toBe('/canvas/api/fs.read')
    expect(calls[0]!.body).toEqual({ sessionId: 's9', path: 'a.canvas.tsx' })
  })

  it('refuses a binary answer with its own code', async () => {
    stubFetch(() => ok({ kind: 'binary', size: 12 }))
    await expect(fsReadText(SCOPE, 'assets/shot.png')).rejects.toThrow(SidebarApiError)
    try {
      await fsReadText(SCOPE, 'assets/shot.png')
    } catch (error) {
      expect((error as SidebarApiError).code).toBe('binary')
      expect((error as Error).message).toContain('assets/shot.png')
      expect(isUnavailable(error)).toBe(false)
    }
  })

  it('classifies a failed fetch as network trouble', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('ECONNREFUSED'))))
    try {
      await fsReadText(SCOPE, 'a.canvas.tsx')
      expect.unreachable('network failure must reject')
    } catch (error) {
      expect((error as SidebarApiError).code).toBe('network')
      expect(isUnavailable(error)).toBe(true)
    }
  })

  it('falls back to the http code when the reply carries no envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 503, json: async () => Promise.reject(new SyntaxError('no json')) }) as unknown as Response),
    )
    try {
      await fsReadText(SCOPE, 'a.canvas.tsx')
      expect.unreachable('http failure must reject')
    } catch (error) {
      expect((error as SidebarApiError).code).toBe('http')
      expect((error as Error).message).toBe('HTTP 503')
    }
  })
})

describe('failure classification', () => {
  it('treats the codes a missing surface answers with as unavailable', () => {
    expect(isUnavailable(new SidebarApiError('not-found', 'x'))).toBe(true)
    expect(isUnavailable(new SidebarApiError('http', 'x'))).toBe(true)
    expect(isUnavailable(new SidebarApiError('binary', 'x'))).toBe(false)
    expect(isUnavailable(new Error('plain'))).toBe(false)
  })

  it('detects the workspace-fence refusal by its message', () => {
    expect(isOutsideWorkspace(new SidebarApiError('forbidden', 'path "C:/Windows/win.ini" is outside workspace'))).toBe(true)
    expect(isOutsideWorkspace(new SidebarApiError('forbidden', 'path refused'))).toBe(false)
    expect(isOutsideWorkspace(new Error('is outside workspace'))).toBe(false)
  })
})

describe('mediaUrl', () => {
  it('builds an origin-absolute media URL carrying the scope', () => {
    const url = new URL(mediaUrl(SCOPE, 'assets/shot.png'))
    expect(url.origin).toBe(window.location.origin)
    expect(url.pathname).toBe('/sidebar/file')
    expect(url.searchParams.get('sessionId')).toBe('s1')
    expect(url.searchParams.get('path')).toBe('assets/shot.png')
    expect(url.searchParams.get('cwd')).toBe('E:\\ws')
  })

  it('honours apiBase and drops an empty cwd', () => {
    const url = new URL(mediaUrl({ sessionId: 's9', cwd: '', apiBase: '/canvas' }, 'shot.png'))
    expect(url.pathname).toBe('/canvas/file')
    expect(url.searchParams.has('cwd')).toBe(false)
  })
})

describe('sessionInfo', () => {
  it('asks the canvas gateway for the resolved workspace root', async () => {
    const calls = stubFetch(() => ok({ cwd: 'E:\\ws' }))
    const info = await sessionInfo({ sessionId: 's1', apiBase: '/canvas' })
    expect(info).toEqual({ cwd: 'E:\\ws' })
    expect(calls[0]!.url).toBe('/canvas/api/session.info')
    expect(calls[0]!.body).toEqual({ sessionId: 's1' })
  })
})
