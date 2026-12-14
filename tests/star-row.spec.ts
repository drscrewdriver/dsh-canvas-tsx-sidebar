/**
 * Star quick-lane row.
 *
 * `star-row-copy.ts` is generated from the star-row real source, so the tests
 * pin the CONTRACT rather than the bytes: a two-line footer at the S variant,
 * one injected style block per document, copy picked from
 * `documentElement.lang`, and the v4 support key as the only thing that
 * collapses the footer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mountStarRow } from '../src/client/star-row-copy'

const VERSION = (JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }).version
const REPO_URL = 'https://github.com/drscrewdriver/dsh-canvas-tsx-sidebar'
const SUPPORT_KEY = 'dsh.star.canvas-tsx.v4.supported'

beforeEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.documentElement.lang = 'en'
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.documentElement.lang = ''
  localStorage.clear()
})

describe('mountStarRow', () => {
  it('injects its styles once and builds the footer as two action lines', () => {
    const row = mountStarRow()
    document.body.appendChild(row)
    expect(row.className).toBe('dsh-star-foot')
    expect([...row.querySelectorAll('.dsh-star-foot-line')]).toHaveLength(2)
    expect(document.querySelectorAll('style')).toHaveLength(2)
    mountStarRow()
    expect(document.querySelectorAll('style')).toHaveLength(2)

    const star = row.querySelector('a.dsh-star-btn') as HTMLAnchorElement
    expect(star.href).toBe(REPO_URL)
    expect(star.target).toBe('_blank')
    expect(star.textContent).toContain('⭐')
  })

  it('shows the baked version and picks copy from the document language', () => {
    const row = mountStarRow()
    expect(row.textContent).toContain(`v${VERSION}`)
    expect(row.textContent).toContain('Finding it useful?')

    document.documentElement.lang = 'de'
    expect(mountStarRow().textContent).toContain('Hilfreich?')

    document.documentElement.lang = 'ja-JP'
    expect(mountStarRow().textContent).toContain('お役に立っていますか？')

    document.documentElement.lang = 'xx-unknown'
    expect(mountStarRow().textContent).toContain('Finding it useful?')
  })

  it('links the issue capsule to a new issue on the repository', () => {
    const row = mountStarRow()
    const capsules = [...row.querySelectorAll('a.dsh-star-btn')] as HTMLAnchorElement[]
    expect(capsules).toHaveLength(2)
    expect(capsules[1]!.href).toBe(`${REPO_URL}/issues/new`)
    expect(capsules[1]!.textContent).toContain('💬')
  })

  it('collapses only after the explicit "supported" click', () => {
    const row = mountStarRow()
    document.body.appendChild(row)
    const support = row.querySelector('button.dsh-star-support') as HTMLButtonElement
    expect(support).not.toBeNull()
    support.click()

    expect(localStorage.getItem(SUPPORT_KEY)).toBe('1')
    expect(document.querySelector('.dsh-star-foot')).toBeNull()
    const collapsed = document.querySelector('.dsh-star-foot-collapsed') as HTMLElement
    expect(collapsed).not.toBeNull()
    expect(collapsed.textContent).not.toContain('Finding it useful?')

    const neutral = collapsed.querySelector('a.dsh-star-row') as HTMLAnchorElement
    expect(neutral.href).toBe(REPO_URL)
    expect(neutral.target).toBe('_blank')
    expect(neutral.rel).toBe('noreferrer')
    expect(neutral.dataset.starNs).toBe('canvas-tsx')
    expect(neutral.querySelector('svg path')?.getAttribute('fill')).toBe('currentColor')
    expect(neutral.textContent).toContain('drscrewdriver/dsh-canvas-tsx-sidebar')
    expect((collapsed.querySelector('a.dsh-star-btn') as HTMLAnchorElement).href).toBe(`${REPO_URL}/issues/new`)
  })

  it('starts collapsed when the v4 key is set and clears the legacy keys', () => {
    localStorage.setItem(SUPPORT_KEY, '1')
    localStorage.setItem('dsh.star.canvas-tsx.v3.supported', '1')
    localStorage.setItem('dsh.star.canvas-tsx.v2.dismissed', '1')
    localStorage.setItem('dsh.star.canvas-tsx.dismissed', '1')

    const row = mountStarRow()
    expect(row.className).toBe('dsh-star-foot-collapsed')
    expect(localStorage.getItem('dsh.star.canvas-tsx.v3.supported')).toBeNull()
    expect(localStorage.getItem('dsh.star.canvas-tsx.v2.dismissed')).toBeNull()
    expect(localStorage.getItem('dsh.star.canvas-tsx.dismissed')).toBeNull()
    expect(localStorage.getItem(SUPPORT_KEY)).toBe('1')
  })

  it('degrades quietly when localStorage is blocked (privacy mode)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const row = mountStarRow()
    expect(row.className).toBe('dsh-star-foot')

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    document.body.appendChild(row)
    const support = row.querySelector('button.dsh-star-support') as HTMLButtonElement
    expect(() => support.click()).not.toThrow()
    expect(document.querySelector('.dsh-star-foot-collapsed')).not.toBeNull()
  })
})
