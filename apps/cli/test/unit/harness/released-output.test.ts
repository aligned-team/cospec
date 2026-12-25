// What the released-output normaliser may absorb, and nothing else (design S7). "Unedited" is the
// verdict that lets `--remove-opsx` delete a file, so the normaliser must never fold a real edit
// into a release's bytes. It absorbs exactly: one leading BOM, a CR before an LF, and, on the
// first frontmatter line that has the shape of a `generatedBy` version line and holds a SemVer
// value, that value, its quoting and the blanks after it.
//
// The property: take real release output, apply one single-character edit (insert, delete or
// replace) at a seeded position, and whenever the edited text normalises to the original's, the
// edit must be one of those classes. An edit anywhere else (body text, the key, the indent, the
// spacing after the colon, any other frontmatter line) must be seen, except where it happens to
// produce the bytes of a different release's file, which is release output by definition. Positions are not drawn uniformly: a skill is 15 KB
// and its version line 30 bytes, so the first byte, every newline and the version line are
// targeted on purpose, or the absorbed classes would almost never be exercised.

import { describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import {
  decodeGenerated,
  fingerprintGeneratedContent,
  isReleasedContent,
  normalizeGeneratedContent,
} from '../../../src/harness/released-output.ts'
import {
  readCorpus,
  readReleasedOutput,
  RELEASED_OUTPUT_DIR,
} from '../../contract/support/released-corpus-capture.ts'
import { replaceFirstNewline } from '../../fixtures/first-newline.ts'
import { openspecPackageDir } from '../../fixtures/openspec-package.ts'

interface SkillGeneration {
  getSkillTemplates(): { template: unknown; dirName: string }[]
  generateSkillContent(template: unknown, version: string): string
}

const generation = (await import(
  join(openspecPackageDir(), 'dist/core/shared/skill-generation.js')
)) as SkillGeneration

type Sample = { name: string; text: string }

/** Every file here is one an OpenSpec release wrote; the test asserts the table agrees. */
const samples: Sample[] = (() => {
  const corpus = readCorpus()
  const out: Sample[] = [
    ...Object.entries(corpus.files).map(([rel, id]) => ({
      name: `0.23.0 ${rel}`,
      text: corpus.blobs[id]!,
    })),
    ...Object.entries(corpus.home).map(([rel, id]) => ({
      name: `0.23.0 home ${rel}`,
      text: corpus.blobs[id]!,
    })),
    ...readdirSync(RELEASED_OUTPUT_DIR)
      .filter((name) => name.startsWith('v'))
      .toSorted()
      .map((name) => ({
        name: `upstream fixture ${name}`,
        text: readReleasedOutput(name).toString('utf8'),
      })),
  ]
  // The pinned release's skills are the files that carry a `generatedBy` line: the committed
  // corpus and fixtures predate it, so they come from the pinned dist's own generator.
  for (const entry of generation.getSkillTemplates()) {
    out.push({
      name: `1.17.0 ${entry.dirName}`,
      text: generation.generateSkillContent(entry.template, '1.17.0'),
    })
  }
  return out
})()

// ---------------------------------------------------------------------------------------------
// A seeded generator, so a failure reproduces

/** mulberry32: small, fast and the same on every runtime. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SEED = 0x5eed07
const MUTATIONS = 3000
/** Characters an edit may use: blanks, line endings, a BOM, quoting, SemVer glyphs, ordinary text. */
const POOL = [' ', '\t', '\r', '\n', '﻿', 'a', 'Z', '0', '9', '.', '-', '+', '"', "'", '#', ':', 'é']

/** What an edit to a version line is most likely made of: blanks and digits. */
const VERSION_POOL = [' ', '\t', '0', '1', '7', '9']

type Op = 'insert' | 'delete' | 'replace'
interface Mutation {
  op: Op
  index: number
  char: string
}

function apply(text: string, { op, index, char }: Mutation): string {
  if (op === 'insert') return text.slice(0, index) + char + text.slice(index)
  if (op === 'delete') return text.slice(0, index) + text.slice(index + 1)
  return text.slice(0, index) + char + text.slice(index + 1)
}

/** `[start, end)` of the first frontmatter line shaped like a `generatedBy` version line. */
function versionLine(text: string): { valueStart: number; end: number } | undefined {
  const frontmatter = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(text)
  if (frontmatter === null) return undefined
  const line = /^([ \t]*generatedBy:[ \t]*)(?:"[^"\n]+"|'[^'\n]+'|[^\s"'#]+)[ \t]*$/m.exec(
    frontmatter[0],
  )
  if (line === null) return undefined
  const start = line.index
  return { valueStart: start + line[1]!.length, end: start + line[0].length }
}

function newlines(text: string): number[] {
  const out: number[] = []
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) out.push(i)
  return out
}

/** The class an edit belongs to, judged from the edit and the original alone; never the normaliser. */
function absorbedClass(original: string, { op, index, char }: Mutation): string | undefined {
  // One BOM in front.
  if (index === 0 && op === 'insert' && char === '﻿') return 'bom'
  // A CR right before an existing LF, or one removed from a CRLF.
  if (op === 'insert' && char === '\r' && original[index] === '\n') return 'cr-before-lf'
  if (op === 'delete' && original[index] === '\r' && original[index + 1] === '\n') {
    return 'cr-before-lf'
  }
  // Inside the version line, past the key and the spacing after its colon: the value, its quotes
  // and the blanks after it.
  const line = versionLine(original)
  if (line !== undefined) {
    const inside =
      op === 'insert'
        ? index > line.valueStart && index <= line.end
        : index >= line.valueStart && index < line.end
    if (inside) return 'version-line'
  }
  return undefined
}

function draw(random: () => number): { sample: Sample; mutation: Mutation } {
  const sample = samples[Math.floor(random() * samples.length)]!
  const { text } = sample
  const op: Op = (['insert', 'delete', 'replace'] as const)[Math.floor(random() * 3)]!
  const line = versionLine(text)
  const lineEnds = newlines(text)
  const strategy = random()
  let index: number
  // The character a targeted edit most likely is: a BOM in front, a CR at a newline.
  let likely: string | undefined
  if (strategy < 0.1) {
    index = 0
    likely = '\uFEFF'
  } else if (strategy < 0.35 && lineEnds.length > 0) {
    index = lineEnds[Math.floor(random() * lineEnds.length)]!
    likely = '\r'
  } else if (strategy < 0.65 && line !== undefined) {
    // From just before the key to just after the line: both edges and the value between.
    const from = Math.max(0, line.valueStart - 20)
    index = from + Math.floor(random() * (line.end + 2 - from))
    likely = VERSION_POOL[Math.floor(random() * VERSION_POOL.length)]
  } else index = Math.floor(random() * (text.length + 1))
  if (op !== 'insert') index = Math.min(index, text.length - 1)
  const char =
    likely !== undefined && random() < 0.6 ? likely : POOL[Math.floor(random() * POOL.length)]!
  return { sample, mutation: { op, index, char } }
}

describe('the samples are what the property needs', () => {
  test('every sample is a file a release wrote, and the pinned skills carry a version line', () => {
    expect(samples.length).toBeGreaterThan(80)
    for (const { name, text } of samples)
      expect([name, isReleasedContent(text)]).toEqual([name, true])
    const withLine = samples.filter(({ text }) => versionLine(text) !== undefined)
    expect(withLine).toHaveLength(12)
  })
})

describe('the normaliser absorbs a BOM, a CR before an LF and the version line, and nothing else', () => {
  const random = seeded(SEED)
  const absorbed = new Map<string, number>()
  let identities = 0
  let seen = 0
  const outside: string[] = []
  // An edit that lands on the bytes of a different release's file (a release that wrote one
  // newline fewer, say): the table recognises it because some release really wrote it, so it is
  // release output whatever the edit was. It must still be a different file, not the original.
  const otherRelease: string[] = []
  const sameFingerprint: string[] = []

  for (let n = 0; n < MUTATIONS; n++) {
    const { sample, mutation } = draw(random)
    const edited = apply(sample.text, mutation)
    if (edited === sample.text) {
      identities++
      continue
    }
    const label = `#${n} ${sample.name} ${mutation.op} ${JSON.stringify(mutation.char)} at ${mutation.index}`
    if (normalizeGeneratedContent(edited) === normalizeGeneratedContent(sample.text)) {
      const kind = absorbedClass(sample.text, mutation)
      if (kind === undefined) outside.push(label)
      else absorbed.set(kind, (absorbed.get(kind) ?? 0) + 1)
      continue
    }
    if (fingerprintGeneratedContent(edited) === fingerprintGeneratedContent(sample.text)) {
      sameFingerprint.push(label)
    }
    if (isReleasedContent(edited)) otherRelease.push(label)
    else seen++
  }

  test('no edit outside those classes normalises to its original', () => {
    expect(outside).toEqual([])
  })

  test('an edit that normalises differently never shares its original fingerprint', () => {
    expect(sameFingerprint).toEqual([])
  })

  test('the draw reaches every class, and the other edits are seen', () => {
    expect([...absorbed.keys()].toSorted()).toEqual(['bom', 'cr-before-lf', 'version-line'])
    for (const [kind, count] of absorbed) expect([kind, count > 5]).toEqual([kind, true])
    const total = identities + seen + otherRelease.length
    expect(total + [...absorbed.values()].reduce((a, b) => a + b, 0)).toBe(MUTATIONS)
    // A different release's bytes are the rare exception, never what edits mostly are.
    expect(otherRelease.length).toBeLessThan(MUTATIONS / 50)
    expect(seen).toBeGreaterThan(MUTATIONS / 3)
  })
})

describe('the edits the normaliser must not absorb are seen', () => {
  const skill = samples.find(({ name }) => name === '1.17.0 openspec-explore')!.text

  test('the unedited skill and its absorbed forms are released', () => {
    expect(isReleasedContent(skill)).toBe(true)
    expect(isReleasedContent(`﻿${skill}`)).toBe(true)
    expect(isReleasedContent(skill.replaceAll('\n', '\r\n'))).toBe(true)
    expect(
      isReleasedContent(skill.replace('generatedBy: "1.17.0"', "generatedBy: '9.9.9'  ")),
    ).toBe(true)
    expect(
      isReleasedContent(skill.replace('generatedBy: "1.17.0"', 'generatedBy: 1.17.0-rc.1+b5')),
    ).toBe(true)
  })

  const edits: [string, (text: string) => string][] = [
    ['a second BOM', (t) => `﻿﻿${t}`],
    ['a lone CR for a newline', (t) => replaceFirstNewline(t, '\r')],
    ['a CR that is not before an LF', (t) => replaceFirstNewline(t, '\r\r\n')],
    ['a trailing space on a body line', (t) => t.replace('\n\n', ' \n\n')],
    ['a trailing space at the end', (t) => `${t} `],
    ['a final newline removed', (t) => t.replace(/\n$/, '')],
    ['an extra final newline', (t) => `${t}\n`],
    ['an extra space after the colon', (t) => t.replace('generatedBy: ', 'generatedBy:  ')],
    ['no space after the colon', (t) => t.replace('generatedBy: ', 'generatedBy:')],
    ['a changed indent', (t) => t.replace('  generatedBy:', ' generatedBy:')],
    ['a free-text value', (t) => t.replace('generatedBy: "1.17.0"', 'generatedBy: "by hand"')],
    ['a v-prefixed value', (t) => t.replace('generatedBy: "1.17.0"', 'generatedBy: "v1.17.0"')],
    ['a comment after the value', (t) => t.replace('"1.17.0"', '"1.17.0" # mine')],
    ['another frontmatter line changed', (t) => t.replace('author: openspec', 'author: me')],
    ['a body word changed', (t) => t.replace('Enter explore mode', 'Enter my mode')],
    ['an appended line', (t) => `${t}my note\n`],
  ]
  for (const [name, edit] of edits) {
    test(`${name}`, () => {
      const edited = edit(skill)
      expect(edited).not.toBe(skill)
      expect(isReleasedContent(edited)).toBe(false)
    })
  }

  test('only the first shape-matching version line is normalised', () => {
    const second = skill.replace(
      'generatedBy: "1.17.0"',
      'generatedBy: "1.17.0"\n  generatedBy: "4.5.6"',
    )
    expect(isReleasedContent(second)).toBe(false)
    const freeFirst = skill.replace(
      'generatedBy: "1.17.0"',
      'generatedBy: foo\n  generatedBy: "1.17.0"',
    )
    expect(isReleasedContent(freeFirst)).toBe(false)
  })
})

describe('strict decoding', () => {
  test('invalid UTF-8 never decodes, so it is never released', () => {
    const skill = samples.find(({ name }) => name === '1.17.0 openspec-explore')!.text
    const bytes = Buffer.concat([Buffer.from(skill), Buffer.from([0xff])])
    expect(decodeGenerated(bytes)).toBeUndefined()
    expect(fingerprintGeneratedContent(skill)).toMatch(/^[0-9a-f]{16}$/)
  })
})
