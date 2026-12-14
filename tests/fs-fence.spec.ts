/**
 * Workspace fence.
 *
 * These pure string decisions are what keep a canvas read inside the session
 * workspace. Each is a refusal in disguise, so every test pins both directions:
 * an inside path resolves, an outside one throws the `forbidden` carrier the
 * gateway maps onto its 403 envelope.
 */
import { describe, expect, it } from 'vitest'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  WorkspaceEscapeError,
  isWithin,
  looksBinary,
  requireAbsolute,
  resolveInsideWorkspace,
} from '../src/fs-fence'

const BASE = resolve('workspace')

describe('isWithin', () => {
  it('accepts the root itself and its children', () => {
    expect(isWithin(BASE, BASE)).toBe(true)
    expect(isWithin(BASE, join(BASE, 'reports', 'a.canvas.tsx'))).toBe(true)
  })

  it('refuses a sibling that merely shares the prefix', () => {
    expect(isWithin(BASE, `${BASE}-other/a.canvas.tsx`)).toBe(false)
    expect(isWithin(join(BASE, 'reports'), BASE)).toBe(false)
  })

  it('folds case and treats both separators the same', () => {
    expect(isWithin('C:/Users/ws', 'c:\\users\\WS\\a.ts')).toBe(true)
    expect(isWithin('/srv/ws', '/Srv/Ws/a.ts')).toBe(true)
  })
})

describe('resolveInsideWorkspace', () => {
  it('resolves a relative path under the workspace', () => {
    expect(resolveInsideWorkspace(BASE, 'reports/a.canvas.tsx')).toBe(join(BASE, 'reports', 'a.canvas.tsx'))
  })

  it('accepts an absolute path that already sits inside the workspace', () => {
    const inside = join(BASE, 'reports', 'a.canvas.tsx')
    expect(resolveInsideWorkspace(BASE, inside)).toBe(inside)
  })

  it('refuses relative traversal that leaves the workspace', () => {
    expect(() => resolveInsideWorkspace(BASE, '../secret.canvas.tsx')).toThrow(WorkspaceEscapeError)
    try {
      resolveInsideWorkspace(BASE, '../../etc/passwd')
      expect.unreachable('traversal must refuse')
    } catch (error) {
      expect(error).toBeInstanceOf(WorkspaceEscapeError)
      expect((error as WorkspaceEscapeError).code).toBe('forbidden')
      expect((error as Error).message).toContain('outside workspace')
      expect((error as Error).name).toBe('WorkspaceEscapeError')
    }
  })

  it('refuses an absolute path outside the workspace', () => {
    const outside = join(dirname(BASE), 'outside.canvas.tsx')
    expect(() => resolveInsideWorkspace(BASE, outside)).toThrow(WorkspaceEscapeError)
  })
})

describe('requireAbsolute', () => {
  const absolute = process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/etc/hosts'

  it('returns the resolved path for an absolute root', () => {
    const value = requireAbsolute(absolute)
    expect(value).toBe(resolve(absolute))
    expect(isAbsolute(value as string)).toBe(true)
  })

  it('returns undefined for a relative string', () => {
    expect(requireAbsolute('reports/a.canvas.tsx')).toBeUndefined()
    expect(requireAbsolute('')).toBeUndefined()
  })
})

describe('looksBinary', () => {
  it('treats a NUL byte as binary and plain text as text', () => {
    expect(looksBinary(Buffer.from([0x50, 0x4b, 0x00, 0x01]))).toBe(true)
    expect(looksBinary(Buffer.from('plain text\n', 'utf8'))).toBe(false)
    expect(looksBinary(Buffer.alloc(0))).toBe(false)
  })

  it('only sniffs the first 8 KiB', () => {
    const late = Buffer.alloc(16 * 1024, 0x61)
    late[9 * 1024] = 0
    expect(looksBinary(late)).toBe(false)
    const early = Buffer.alloc(16 * 1024, 0x61)
    early[100] = 0
    expect(looksBinary(early)).toBe(true)
  })
})
