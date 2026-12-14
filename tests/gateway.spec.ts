/**
 * Canvas gateway routes.
 *
 * `/canvas/api` + `/canvas/file` are the plugin's own replacement for
 * better-sidebar's file routes. The contract that matters is the envelope: a
 * refusal carries a status and an `error.code` that matches the decision, and
 * a read that leaves the workspace never answers 200.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { registerCanvasGateway } from '../src/gateway'

const API = '/canvas/api'
const MEDIA = '/canvas/file'

interface RouteOptions {
  kind: string
  path: string
  handler: (req: unknown, res: unknown) => void | Promise<void>
}

class FakeWebServer {
  readonly routes = new Map<string, RouteOptions>()
  disposed = 0

  register(options: RouteOptions): () => void {
    this.routes.set(options.path, options)
    return (): void => {
      this.disposed += 1
    }
  }
}

interface Captured {
  status?: number
  headers: Record<string, string>
  body: string
  bytes: Buffer
}

function capture(): { res: unknown; captured: Captured } {
  const captured: Captured = { headers: {}, body: '', bytes: Buffer.alloc(0) }
  const res = {
    writeHead(status: number, headers: Record<string, string>): unknown {
      captured.status = status
      Object.assign(captured.headers, headers)
      return res
    },
    end(body?: string | Uint8Array): void {
      if (typeof body === 'string') captured.body = body
      else if (body !== undefined) captured.bytes = Buffer.from(body)
    },
  }
  return { res, captured }
}

function request(
  method: string,
  url: string,
  payload?: unknown,
  headers: Record<string, unknown> = {},
): unknown {
  const body = payload === undefined ? undefined : Buffer.from(JSON.stringify(payload), 'utf8')
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      if (body !== undefined) yield body
    },
  }
}

function fakeContext(cwd: string): unknown {
  return {
    get(name: string): unknown {
      if (name === 'sessions') {
        return { get: (id: string) => (id === 's1' ? { header: { cwd } } : undefined) }
      }
      return undefined
    },
  }
}

function envelope(captured: Captured): { ok: boolean; value?: Record<string, unknown>; error?: { code?: string; message?: string } } {
  return JSON.parse(captured.body) as { ok: boolean; value?: Record<string, unknown>; error?: { code?: string } }
}

let workspace: string
let server: FakeWebServer
let api: (req: unknown, res: unknown) => void | Promise<void>
let media: (req: unknown, res: unknown) => void | Promise<void>
let dispose: () => void
let secret: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'canvas-gateway-'))
  await writeFile(join(workspace, 'note.txt'), 'hello canvas\n', 'utf8')
  await writeFile(join(workspace, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  await writeFile(join(workspace, 'blob.bin'), Buffer.from([0x50, 0x00, 0x4e, 0x47]))
  secret = `${basename(workspace)}-secret.txt`
  await writeFile(join(workspace, '..', secret), 'TOP SECRET\n', 'utf8')
  server = new FakeWebServer()
  dispose = registerCanvasGateway(fakeContext(workspace) as never, server as never) as () => void
  api = server.routes.get(API)!.handler
  media = server.routes.get(MEDIA)!.handler
})

afterEach(async () => {
  dispose()
  await rm(join(workspace, '..', secret), { force: true })
  await rm(workspace, { recursive: true, force: true })
})

describe('registerCanvasGateway', () => {
  it('registers both routes and unwinds them on dispose', () => {
    expect(server.routes.size).toBe(2)
    expect([...server.routes.keys()].sort()).toEqual([API, MEDIA])
    dispose()
    expect(server.disposed).toBe(2)
  })

  it('installs nothing when the host serves no web shell', () => {
    expect(registerCanvasGateway({ get: () => undefined } as never)).toBeUndefined()
  })
})

describe('POST /canvas/api', () => {
  it('answers session.info with the server-side workspace root', async () => {
    const { res, captured } = capture()
    await api(request('POST', `${API}/session.info`, { sessionId: 's1' }), res)
    expect(captured.status).toBe(200)
    expect(envelope(captured)).toEqual({ ok: true, value: { cwd: workspace } })
  })

  it('refuses anything but POST', async () => {
    const { res, captured } = capture()
    await api(request('GET', `${API}/session.info`), res)
    expect(captured.status).toBe(405)
    expect(envelope(captured).error?.code).toBe('method-not-allowed')
  })

  it('refuses a cross-origin Origin header', async () => {
    const { res, captured } = capture()
    await api(request('POST', `${API}/fs.read`, { sessionId: 's1' }, {
      origin: 'http://evil.example',
      host: '127.0.0.1:9584',
    }), res)
    expect(captured.status).toBe(403)
    expect(envelope(captured).error?.code).toBe('cross-origin')
  })

  it('rejects an unparseable Origin header', async () => {
    const { res, captured } = capture()
    await api(request('POST', `${API}/fs.read`, { sessionId: 's1' }, { origin: 'http://[bad' }), res)
    expect(captured.status).toBe(400)
    expect(envelope(captured).error?.code).toBe('invalid-origin')
  })

  it('answers an unknown method with not-found', async () => {
    const { res, captured } = capture()
    await api(request('POST', `${API}/fs.delete`, { sessionId: 's1' }), res)
    expect(captured.status).toBe(404)
    expect(envelope(captured).error?.code).toBe('not-found')
  })

  it('requires a sessionId and an unknown one is not-found', async () => {
    const missing = capture()
    await api(request('POST', `${API}/fs.read`, {}), missing.res)
    expect(missing.captured.status).toBe(400)
    expect(envelope(missing.captured).error?.code).toBe('bad-request')

    const unknown = capture()
    await api(request('POST', `${API}/fs.read`, { sessionId: 'nope' }), unknown.res)
    expect(unknown.captured.status).toBe(404)
    expect(envelope(unknown.captured).error?.code).toBe('unknown-session')
  })

  it('reads a workspace-relative text file', async () => {
    const { res, captured } = capture()
    await api(request('POST', `${API}/fs.read`, { sessionId: 's1', path: 'note.txt' }), res)
    expect(captured.status).toBe(200)
    expect(envelope(captured).value).toEqual({ kind: 'text', content: 'hello canvas\n', truncated: false })
  })

  it('answers binary and missing files without a 200 error', async () => {
    const binary = capture()
    await api(request('POST', `${API}/fs.read`, { sessionId: 's1', path: 'blob.bin' }), binary.res)
    expect(envelope(binary.captured).value).toEqual({ kind: 'binary' })

    const missing = capture()
    await api(request('POST', `${API}/fs.read`, { sessionId: 's1', path: 'nope.txt' }), missing.res)
    expect(envelope(missing.captured).value).toEqual({ kind: 'missing' })
  })

  it('refuses a path that escapes the workspace with a forbidden envelope', async () => {
    const { res, captured } = capture()
    await api(request('POST', `${API}/fs.read`, { sessionId: 's1', path: `../${secret}` }), res)
    expect(captured.status).toBe(403)
    expect(envelope(captured).error?.code).toBe('forbidden')
    expect(captured.body).not.toContain('TOP SECRET')
  })
})

describe('GET /canvas/file', () => {
  it('streams a workspace media file with its content type', async () => {
    const { res, captured } = capture()
    await media(request('GET', `${MEDIA}?sessionId=s1&path=shot.png`), res)
    expect(captured.status).toBe(200)
    expect(captured.headers['content-type']).toBe('image/png')
    expect(captured.headers['cache-control']).toBe('no-store')
    expect([...captured.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it('refuses POST and unknown files', async () => {
    const post = capture()
    await media(request('POST', `${MEDIA}?sessionId=s1&path=shot.png`), post.res)
    expect(post.captured.status).toBe(405)
    expect(envelope(post.captured).error?.code).toBe('method-not-allowed')

    const missing = capture()
    await media(request('GET', `${MEDIA}?sessionId=s1&path=nope.png`), missing.res)
    expect(missing.captured.status).toBe(404)
    expect(envelope(missing.captured).error?.code).toBe('not-found')
  })

  it('never serves a file outside the workspace', async () => {
    const { res, captured } = capture()
    await media(request('GET', `${MEDIA}?sessionId=s1&path=${encodeURIComponent(`../${secret}`)}`), res)
    expect(captured.status).not.toBe(200)
    expect(captured.body).not.toContain('TOP SECRET')
    expect([...captured.bytes]).not.toEqual([...Buffer.from('TOP SECRET\n')])
  })
})
