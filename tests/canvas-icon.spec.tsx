/**
 * Tab glyph.
 *
 * The icon is drawn by the plugin, so the skin contract applies: the mark must
 * scale to the host's tab-icon size, stay decorative (hidden from a11y trees)
 * and take every colour from a `--dsw-alias-*` token instead of a literal.
 */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CanvasIcon } from '../src/client/CanvasIcon'

function markup(size: number): string {
  return renderToStaticMarkup(createElement('div', null, CanvasIcon(size) as never))
}

describe('CanvasIcon', () => {
  it('draws the report glyph at the requested edge, decorative and frameless', () => {
    const html = markup(18)
    expect(html).toContain('<svg')
    expect(html).toContain('width="18"')
    expect(html).toContain('height="18"')
    expect(html).toContain('viewBox="0 0 16 16"')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('focusable="false"')
    expect(html).toContain('display:block')
    expect((html.match(/<path/g) ?? [])).toHaveLength(3)
  })

  it('follows the host size instead of hard-coding one', () => {
    expect(markup(24)).toContain('width="24"')
    expect(markup(12)).toContain('width="12"')
  })

  it('takes its ink from alias tokens, never a colour literal', () => {
    const html = markup(16)
    expect(html).toContain('var(--dsw-alias-label-tertiary)')
    expect(html).toContain('var(--dsw-alias-state-business-primary)')
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(html).not.toMatch(/stroke="(black|white|red|blue)"/i)
  })
})
