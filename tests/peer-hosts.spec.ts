/**
 * Host peer enumeration guards.
 *
 * `@deepseek-ai/dsh-client-locale` is declared as an explicit per-rc list
 * because npm/pnpm resolve peers without `includePrerelease`, so a caret or a
 * `<x-0` bound silently misses every rc of the next line. The list is
 * hand-maintained (there is no hosts.mjs in this repo), which is exactly how it
 * fell one tag behind before: 0.3.0-rc.2 shipped, the list still ended at
 * rc.1, and nothing failed until a user upgraded.
 *
 * These guards make that drift loud: the list must stay sorted, duplicate-free,
 * inside the declared ceiling, and at or past `MIN_DECLARED_HOST`. Bumping that
 * constant is the deliberate act a new host line requires — the diff then shows
 * the constant and the list together instead of only one of them.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** The newest host tag this plugin claims. Bump together with the peer list. */
const MIN_DECLARED_HOST = '0.3.0-rc.3'

/** The upper bound the engine gate uses; no enumerated host may sit above it. */
const CEILING = '0.4.0-0'

const HOST_TAG = /^(\d+)\.(\d+)\.(\d+)-(rc|alpha)\.(\d+)$/

interface Manifest {
  peerDependencies?: Record<string, string>
  engines?: Record<string, string>
}

function readManifest(): Manifest {
  return JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as Manifest
}

function locales(manifest: Manifest): string[] {
  const raw = manifest.peerDependencies?.['@deepseek-ai/dsh-client-locale']
  expect(typeof raw, 'client-locale peer must be an explicit enumeration').toBe('string')
  return String(raw).split('||').map((part) => part.trim()).filter((part) => part !== '')
}

/** Numeric prerelease compare; `alpha` sorts below `rc` on the same triple. */
function compare(a: string, b: string): number {
  const pa = HOST_TAG.exec(a)
  const pb = HOST_TAG.exec(b)
  expect(pa, `unparseable host tag: ${a}`).not.toBeNull()
  expect(pb, `unparseable host tag: ${b}`).not.toBeNull()
  const [maj, min, patch] = [1, 2, 3].map((i) => Number(pa![i]) - Number(pb![i]))
  if (maj !== 0) return maj
  if (min !== 0) return min
  if (patch !== 0) return patch
  const rank = (kind: string): number => (kind === 'alpha' ? 0 : 1)
  const kindDelta = rank(pa![4]) - rank(pb![4])
  return kindDelta !== 0 ? kindDelta : Number(pa![5]) - Number(pb![5])
}

describe('host peer enumeration', () => {
  it('lists only well-formed rc/alpha tags, sorted ascending and duplicate-free', () => {
    const list = locales(readManifest())
    const seen = new Set<string>()
    for (const [index, tag] of list.entries()) {
      expect(tag, `bad tag at #${index}`).toMatch(HOST_TAG)
      expect(seen.has(tag), `duplicate tag: ${tag}`).toBe(false)
      seen.add(tag)
      if (index > 0) {
        expect(compare(list[index - 1], tag), `${list[index - 1]} must sort before ${tag}`).toBeLessThan(0)
      }
    }
  })

  it('covers at least the newest declared host', () => {
    const list = locales(readManifest())
    const newest = list[list.length - 1]
    expect(compare(newest, MIN_DECLARED_HOST), `tail ${newest} is behind ${MIN_DECLARED_HOST}`).toBeGreaterThanOrEqual(0)
  })

  it('keeps every enumerated host under the engines ceiling', () => {
    const manifest = readManifest()
    expect(manifest.engines?.dsh, 'engines.dsh must stay a bounded range').toContain(`<${CEILING}`)
    const ceilingHead = CEILING.split('-')[0]
    for (const tag of locales(manifest)) {
      expect(compare(`${ceilingHead}-alpha.0`, tag), `${tag} sits at or above the ${CEILING} ceiling`).toBeGreaterThan(0)
    }
  })
})