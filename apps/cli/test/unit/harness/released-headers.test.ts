// The table of released frontmatter headers (change `keep-edited-headers`) is well formed, each
// of its fingerprints has the header text behind it, and `CANON_HEADERS` is what this tree
// renders. That last row is what keeps the table from going stale: a header cannot change without
// the task running, and the task then captures every release published since. The other groups
// read files built from those texts the way every write and removal does, each under the place
// cospec wrote it: a header counts nowhere else, since one tool's header is often another's with a
// line or two taken out.

import { describe, expect, test } from 'bun:test'

import {
  classifyManagedMarkdown,
  computeContentHash,
  headerFingerprint,
  headerSurface,
} from '../../../src/core/managed-files.ts'
import { TYPE_TABLE } from '../../../src/core/schema-compose.ts'
import { HARNESS_NAMES } from '../../../src/harness/adapters.ts'
import {
  COPILOT_CLOUD_FILES,
  copilotAgentContent,
  copilotSelected,
} from '../../../src/harness/copilot-cloud.ts'
import {
  CANON_HEADERS,
  RELEASED_HEADERS,
  type SurfaceHeaders,
} from '../../../src/harness/released-headers.ts'
import { renderHarnessFiles } from '../../../src/harness/render.ts'
import fixture from '../../fixtures/released-headers.json'

const released = RELEASED_HEADERS.flatMap((group) => group.releases)

/** Each surface of `sets` with the fingerprints listed for it. */
const listedBy = (sets: readonly SurfaceHeaders[]): Map<string, readonly string[]> =>
  new Map(sets.flatMap((set) => set.surfaces.map((surface) => [surface, set.headers] as const)))

const releaseSets = (release: string): Map<string, readonly string[]> =>
  listedBy(RELEASED_HEADERS.find((group) => group.releases.includes(release))!.surfaces)

const canon = listedBy(CANON_HEADERS)

/** Surface to its fingerprints, both in order, as a comparable object. */
const inOrder = (entries: Iterable<[string, Iterable<string>]>) =>
  Object.fromEntries([...entries].map(([surface, headers]) => [surface, [...headers].toSorted()]))

const fingerprintOf = (header: string): string => headerFingerprint(`---\n${header}\n---\n`)!

/** Fingerprint to the fixture's header text. */
const texts = new Map(fixture.map(({ header }) => [fingerprintOf(header), header]))

interface Written {
  surface: string
  header: string
}

/** Every header `release` wrote, once for each surface it wrote it to. */
const writtenBy = (release: string): Written[] =>
  [...releaseSets(release)].flatMap(([surface, headers]) =>
    headers.map((fingerprint) => ({ surface, header: texts.get(fingerprint)! })),
  )

/** A path on `surface`: the header rule reads nothing else of a path. */
const pathOn = (surface: string): string =>
  surface === 'skill' ? '.claude/skills/cospec-x/SKILL.md' : `${surface}/x.md`

describe('the released-header table', () => {
  test('covers each release once, in order, from 0.1.1', () => {
    expect(released).toEqual([...new Set(released)].toSorted(Bun.semver.order))
    expect(released.length).toBeGreaterThanOrEqual(25)
    expect(released[0]).toBe('0.1.1')
    // 0.12.0 was published for the platform packages only.
    expect(released).toContain('0.12.0')
  })

  test('lists each surface once with sorted, unique, sixteen-hex fingerprints', () => {
    for (const sets of [...RELEASED_HEADERS.map((group) => group.surfaces), CANON_HEADERS]) {
      const surfaces = sets.flatMap((set) => set.surfaces)
      expect(surfaces).toHaveLength(new Set(surfaces).size)
      const lists = sets.map((set) => set.headers.join())
      expect(lists).toHaveLength(new Set(lists).size)
      for (const { headers } of sets) {
        expect(headers.filter((header) => !/^[0-9a-f]{16}$/.test(header))).toEqual([])
        expect(headers).toEqual([...new Set(headers)].toSorted())
      }
    }
  })

  test('has one group per run of releases that wrote the same', () => {
    const groups = RELEASED_HEADERS.map((group) => JSON.stringify(group.surfaces))
    expect(groups.filter((group, i) => group === groups[i - 1])).toEqual([])
  })

  test("pairs every fingerprint with the fixture's text, under the first release to write it", () => {
    const listed = new Set(
      RELEASED_HEADERS.flatMap((group) => group.surfaces.flatMap((set) => set.headers)),
    )
    expect([...texts.keys()].toSorted()).toEqual([...listed].toSorted())
    expect(fixture).toHaveLength(listed.size)
    for (const { header, release, path } of fixture) {
      const fingerprint = fingerprintOf(header)
      const first = RELEASED_HEADERS.find((group) =>
        group.surfaces.some((set) => set.headers.includes(fingerprint)),
      )!
      expect({ path, release }).toEqual({ path, release: first.releases[0]! })
      expect(releaseSets(release).get(headerSurface(path))).toContain(fingerprint)
    }
  })

  test('CANON_HEADERS is the headers this tree renders, surface by surface', () => {
    const files = [
      { path: COPILOT_CLOUD_FILES.agent, content: copilotAgentContent() },
      ...HARNESS_NAMES.flatMap((harness) =>
        renderHarnessFiles({ harnesses: [harness], typeTable: TYPE_TABLE, delivery: 'both' }),
      ).filter((file) => file.frontmatter !== null),
    ]
    const rendered = new Map<string, Set<string>>()
    for (const { path, content } of files) {
      const surface = headerSurface(path)
      rendered.set(surface, (rendered.get(surface) ?? new Set()).add(headerFingerprint(content)!))
    }
    expect(
      inOrder(rendered),
      'a generated header changed. Run `mise run generate`, then ' +
        '`mise run vendor:released-headers`, and commit both. Do both after every header edit, ' +
        'before the next one. If a header changed again first, `generate` reports its own files ' +
        'as `preserved-modified`: run `mise run generate -- --force`, delete the `.cospec-new` ' +
        'files, then run the vendor task',
    ).toEqual(inOrder(canon))
  })
})

const BODY = '\nA body.\n'

/** A whole file: a header of the fixture, stamped with `release`, over a body its hash matches. */
function stamped(header: string, release: string): string {
  const filled = header
    .replace(/^( {2}generatedBy: )$/m, `$1cospec@${release}`)
    .replace(/^( {2}contentHash: )$/m, `$1${computeContentHash(BODY)}`)
  return `---\n${filled}\n---\n${BODY}`
}

/** The header with the case of the first letter of its description changed. */
const oneCharacterChanged = (header: string): string =>
  header.replace(/^(description: )([A-Za-z])/m, (_, key: string, letter: string) =>
    letter === letter.toUpperCase()
      ? `${key}${letter.toLowerCase()}`
      : `${key}${letter.toUpperCase()}`,
  )

describe('a generated file is unedited only with a header cospec wrote there', () => {
  test('every released header is unedited under its own release, CRLF and a BOM included', () => {
    const wrong: string[] = []
    for (const release of released) {
      const written = writtenBy(release)
      expect(written.length).toBeGreaterThan(0)
      for (const { surface, header } of written) {
        const text = stamped(header, release)
        const checkout = `\uFEFF${text.replaceAll('\n', '\r\n')}`
        for (const copy of [text, checkout]) {
          if (classifyManagedMarkdown(copy, pathOn(surface)) !== 'managed') {
            wrong.push(`${release} ${surface}\n${copy}`)
          }
        }
      }
    }
    expect(wrong).toEqual([])
  })

  test('one changed character of a released header is an edit, under CRLF too', () => {
    const wrong: string[] = []
    for (const release of released) {
      for (const { surface, header } of writtenBy(release)) {
        const changed = oneCharacterChanged(header)
        expect(changed).not.toBe(header)
        const text = stamped(changed, release)
        for (const copy of [text, text.replaceAll('\n', '\r\n')]) {
          if (classifyManagedMarkdown(copy, pathOn(surface)) !== 'modified') {
            wrong.push(`${release} ${surface}\n${copy}`)
          }
        }
      }
    }
    expect(wrong).toEqual([])
  })

  test('a header of 0.7.1 alone is an edit under a 1.0.0 stamp', () => {
    const later = releaseSets('1.0.0')
    const old = writtenBy('0.7.1').filter(({ surface, header }) => {
      const fingerprint = fingerprintOf(header)
      return (
        !later.get(surface)!.includes(fingerprint) && !canon.get(surface)!.includes(fingerprint)
      )
    })
    expect(old.length).toBeGreaterThan(0)
    for (const { surface, header } of old) {
      expect(classifyManagedMarkdown(stamped(header, '0.7.1'), pathOn(surface))).toBe('managed')
      expect(classifyManagedMarkdown(stamped(header, '1.0.0'), pathOn(surface))).toBe('modified')
    }
  })

  test('a header this version writes is unedited under a stamp the table does not list', () => {
    const newer = copilotAgentContent().replace(/(generatedBy: )\S+/, '$1cospec@99.0.0')
    expect(classifyManagedMarkdown(newer, COPILOT_CLOUD_FILES.agent)).toBe('managed')
  })

  test('the header of the text to write is unedited, and only when that text is given', () => {
    const current = stamped(
      'name: not-in-any-release\nmetadata:\n  author: cospec\n  generatedBy: \n  contentHash: ',
      '99.0.0',
    )
    const path = pathOn('skill')
    expect(classifyManagedMarkdown(current, path, current)).toBe('managed')
    expect(classifyManagedMarkdown(current, path)).toBe('modified')
  })
})

/**
 * `text` with part of its header taken out: each line on its own, then each key and each pair of
 * neighbouring keys, with the lines under them. `metadata` stays in the second list, since a file
 * without it is not cospec's at all.
 */
function cuts(text: string): { lines: string[]; keys: string[] } {
  const [, header, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)!
  const lines = header!.split('\n')
  const without = (from: number, to: number): string =>
    `---\n${[...lines.slice(0, from), ...lines.slice(to)].join('\n')}\n---\n${body}`
  const starts = lines.flatMap((line, i) => (/^[^ -]/.test(line) ? [i] : []))
  const keys = starts
    .map((from, i) => [from, starts[i + 1] ?? lines.length] as const)
    .filter(([from]) => lines[from] !== 'metadata:')
  const pairs = keys.slice(1).map(([, to], i) => [keys[i]![0], to] as const)
  return {
    lines: lines.map((_, i) => without(i, i + 1)),
    keys: [...keys, ...pairs].map(([from, to]) => without(from, to)),
  }
}

/** The cuts of `text` that a removal or a write at `path` would not call an edit. */
function unseenCuts(text: string, path: string): string[] {
  const { lines, keys } = cuts(text)
  // A removal has no text to write; a write has.
  const unseen: string[] = []
  for (const current of [undefined, text]) {
    unseen.push(...lines.filter((cut) => classifyManagedMarkdown(cut, path, current) === 'managed'))
    unseen.push(...keys.filter((cut) => classifyManagedMarkdown(cut, path, current) !== 'modified'))
  }
  return unseen
}

const proposeCommand = (harness: 'claude' | 'trae') =>
  renderHarnessFiles({ harnesses: [harness], typeTable: TYPE_TABLE, delivery: 'commands' }).find(
    (file) => file.workflow === 'propose' && file.kind === 'command',
  )!

describe('taking lines out of a header is an edit, whatever another tool writes', () => {
  test.each([...HARNESS_NAMES])('%s: no line, key or pair of keys can go', (harness) => {
    const files = [
      ...renderHarnessFiles({
        harnesses: [harness],
        typeTable: TYPE_TABLE,
        delivery: 'both',
      }).filter((file) => file.frontmatter !== null),
      ...(copilotSelected([harness])
        ? [{ path: COPILOT_CLOUD_FILES.agent, content: copilotAgentContent() }]
        : []),
    ]
    expect(files.length).toBeGreaterThan(0)
    expect(files.flatMap(({ path, content }) => unseenCuts(content, path))).toEqual([])
  })

  test('nor from a header any release wrote', () => {
    const wrong = RELEASED_HEADERS.flatMap(({ releases }) =>
      writtenBy(releases[0]!).flatMap(({ surface, header }) =>
        unseenCuts(stamped(header, releases[0]!), pathOn(surface)),
      ),
    )
    expect(wrong).toEqual([])
  })

  test("a header another tool writes is an edit in this tool's folder", () => {
    const claude = proposeCommand('claude')
    const trae = proposeCommand('trae')
    const cut = claude.content.replace(/category: Workflow\ntags:\n( {2}- .*\n)+/, '')
    expect(headerFingerprint(cut)).toBe(headerFingerprint(trae.content)!)
    expect(classifyManagedMarkdown(cut, claude.path, claude.content)).toBe('modified')
    expect(classifyManagedMarkdown(trae.content, trae.path)).toBe('managed')
  })
})
