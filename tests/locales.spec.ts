/**
 * Plugin-owned dictionaries.
 *
 * The plugin registers its own namespace rather than borrowing the host's, so
 * every key the UI asks for must exist in ALL shipped languages — a missing key
 * silently falls back to the raw key in the tab, which is what these tests
 * prevent.
 */
import { describe, expect, it } from 'vitest'
import { NS, dictionaries } from '../src/client/locales'

const LANGS = ['zh', 'en', 'fr', 'de', 'it', 'ru', 'es', 'ja', 'ko']

const KEYS = [
  'tab.title',
  'tab.desc',
  'input.placeholder',
  'action.open',
  'mode.label',
  'mode.preview',
  'mode.code',
  'state.noPath',
  'state.noPathHint',
  'state.loading',
  'state.error',
  'state.parseFailed',
  'error.outsideWorkspace',
  'viewer.title',
]

describe('locale dictionaries', () => {
  it('registers under the plugin-owned namespace', () => {
    expect(NS).toBe('dsh-canvas-tsx-sidebar')
  })

  it('ships every shipped language', () => {
    expect(Object.keys(dictionaries).sort()).toEqual([...LANGS].sort())
  })

  it('keeps key parity with the zh source of truth', () => {
    expect(Object.keys(dictionaries.zh!).sort()).toEqual([...KEYS].sort())
    for (const lang of LANGS) {
      expect(Object.keys(dictionaries[lang]!).sort(), lang).toEqual([...KEYS].sort())
    }
  })

  it('has no empty or whitespace-only translation', () => {
    for (const [lang, dict] of Object.entries(dictionaries)) {
      for (const key of KEYS) {
        const value = dict[key]
        expect(typeof value, `${lang}/${key}`).toBe('string')
        expect(value!.trim().length, `${lang}/${key}`).toBeGreaterThan(0)
      }
    }
  })

  it('actually translates instead of copying English around', () => {
    expect(dictionaries.zh!['tab.title']).toBe('Canvas 报告')
    expect(dictionaries.en!['tab.title']).toBe('Canvas Report')
    expect(dictionaries.fr!['action.open']).toBe('Ouvrir')
    expect(dictionaries.ja!['mode.preview']).toBe('プレビュー')
    expect(dictionaries.en!['input.placeholder']).toContain('.canvas.tsx')
  })
})
