// cospec's released-output fingerprint port against the pinned binary's own (design S6), cell for
// cell: `normalizeGeneratedContent`, `fingerprintGeneratedContent`, `extractOpenSpecBlock`,
// `hasReleasedOpenSpecBlock`, `removeMarkerBlock`, and the verdict "these bytes are a file some
// OpenSpec release wrote" (`isReleasedContent(decodeGenerated(bytes))` against the binary's
// `isReleasedGeneratedContent` over the same bytes, plus strict UTF-8, the one deliberate
// divergence).
//
// The inputs are real release output (the committed 0.23.0 corpus, upstream's own six released
// fixtures, and what the pinned binary's `init` writes now) under a matrix of the edits the
// normaliser must and must not absorb, plus synthetic frontmatter and block shapes.
//
// The port lives in `src/harness/released-output.ts`, which does not exist yet: every row that
// reaches it fails on the missing module, and the rows that need no port (the preconditions that
// make the matrix meaningful, and cospec's already-ported `removeMarkerBlock`) pass. The module
// is loaded lazily through a non-literal specifier so the file type-checks before it exists.

import { afterAll, describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { removeMarkerBlock as cospecRemoveMarkerBlock } from '../../src/harness/legacy-config-blocks.ts'
import { replaceFirstNewline } from '../fixtures/first-newline.ts'
import { openspecPackageDir } from '../fixtures/openspec-package.ts'
import { cleanupAll } from '../fixtures/support.ts'
import {
  readCorpus,
  readReleasedOutput,
  RELEASED_OUTPUT_DIR,
} from './support/released-corpus-capture.ts'
import {
  isValidUtf8,
  lenientText,
  newSandbox,
  pinnedInit,
  readTree,
} from './support/released-projects.ts'

afterAll(cleanupAll)

/** The surface of `src/harness/released-output.ts` this file exercises (design F1). */
interface ReleasedOutputPort {
  normalizeGeneratedContent(content: string): string
  fingerprintGeneratedContent(content: string): string
  decodeGenerated(bytes: Uint8Array): string | undefined
  isReleasedContent(content: string): boolean
  extractOpenSpecBlock(content: string): string | undefined
  hasReleasedOpenSpecBlock(content: string): boolean
}

interface UpstreamFingerprint {
  normalizeGeneratedContent(content: string): string
  fingerprintGeneratedContent(content: string): string
  extractOpenSpecBlock(content: string): string | undefined
  isReleasedGeneratedContent(content: string): boolean
  hasReleasedOpenSpecBlock(content: string): boolean
}

interface UpstreamFileSystem {
  findMarkerBlock(content: string, start: string, end: string): string | undefined
  removeMarkerBlock(content: string, start: string, end: string): string
}

const PORT_MODULE = '../../src/harness/released-output.ts'
let loaded: Promise<ReleasedOutputPort> | undefined
/** The port under test; rejects with the loader's own error while the module is missing. */
function port(): Promise<ReleasedOutputPort> {
  loaded ??= import(PORT_MODULE) as Promise<ReleasedOutputPort>
  return loaded
}

const dist = (file: string): string => join(openspecPackageDir(), 'dist', file)
const upstream = (await import(dist('core/shared/generated-fingerprint.js'))) as UpstreamFingerprint
const upstreamFs = (await import(dist('utils/file-system.js'))) as UpstreamFileSystem
const upstreamTable = (await import(dist('core/shared/released-generated-fingerprints.js'))) as {
  RELEASED_GENERATED_PATHS: string[]
}

const START = '<!-- OPENSPEC:START -->'
const END = '<!-- OPENSPEC:END -->'

// ---------------------------------------------------------------------------------------------
// The corpus: real release output

/** A named text that is, or derives from, a file an OpenSpec release wrote. */
type Sample = [name: string, text: string]

const corpus = readCorpus()
const corpusSamples: Sample[] = [
  ...Object.entries(corpus.files).map(([rel, id]): Sample => [`0.23.0 ${rel}`, corpus.blobs[id]!]),
  ...Object.entries(corpus.home).map(([rel, id]): Sample => [
    `0.23.0 home ${rel}`,
    corpus.blobs[id]!,
  ]),
]
const upstreamFixtureNames = readdirSync(RELEASED_OUTPUT_DIR)
  .filter((name) => name.startsWith('v'))
  .toSorted()
const fixtureSamples: Sample[] = upstreamFixtureNames.map((name) => [
  `upstream fixture ${name}`,
  readReleasedOutput(name).toString('utf8'),
])

/** What the pinned binary writes today for Claude and Kimi: skills (they carry `generatedBy`). */
const pinned = newSandbox()
await pinnedInit(pinned, 'claude,kimi')
const pinnedTree = readTree(pinned.project)
const pinnedSamples: Sample[] = [...pinnedTree]
  .filter(([rel]) => /\/skills\/openspec-[^/]+\/SKILL\.md$|\.claude\/commands\/opsx\//.test(rel))
  .map(([rel, bytes]): Sample => [`1.17.0 ${rel}`, bytes.toString('utf8')])

const realSamples: Sample[] = [...corpusSamples, ...fixtureSamples, ...pinnedSamples]
const skillSample = pinnedSamples.find(([name]) => name.endsWith('openspec-explore/SKILL.md'))!

// ---------------------------------------------------------------------------------------------
// Edits applied to every sample

const endings = (text: string, to: string): string => text.replace(/\r\n|\r|\n/g, to)

/** Edits the normaliser absorbs (line endings and one BOM) and ones it must not. */
const TRANSFORMS: [name: string, apply: (text: string) => string][] = [
  ['unchanged', (t) => t],
  ['CRLF', (t) => endings(t, '\r\n')],
  ['one BOM', (t) => `﻿${t}`],
  ['two BOMs', (t) => `﻿﻿${t}`],
  ['BOM and CRLF', (t) => `﻿${endings(t, '\r\n')}`],
  ['two BOMs and CRLF', (t) => `﻿﻿${endings(t, '\r\n')}`],
  [
    'mixed endings',
    (t) =>
      t
        .split('\n')
        .map((line, i) => (i % 2 === 0 ? line : `${line}\r`))
        .join('\n'),
  ],
  ['first newline a lone CR', (t) => replaceFirstNewline(t, '\r')],
  ['every newline a lone CR', (t) => endings(t, '\r')],
  ['a lone CR at the end', (t) => `${t}\r`],
  ['an extra final newline', (t) => `${t}\n`],
  ['final newline removed', (t) => t.replace(/\n$/, '')],
  ['a trailing space', (t) => `${t} `],
  ['a trailing space on the first line', (t) => replaceFirstNewline(t, ' \n')],
  ['a leading space', (t) => ` ${t}`],
  ['a leading newline', (t) => `\n${t}`],
  ['an appended line', (t) => `${t}\nmy own note\n`],
  ['a tab for the first space', (t) => t.replace(' ', '\t')],
  ['a zero-width space', (t) => t.replace(/^(.)/, '$1​')],
]

// ---------------------------------------------------------------------------------------------
// Synthetic frontmatter: the `generatedBy` line and the frame around it

const VERSION_LINES: [name: string, lines: string][] = [
  ['double-quoted semver', '  generatedBy: "1.2.3"'],
  ['single-quoted semver', "  generatedBy: '1.2.3'"],
  ['bare semver', '  generatedBy: 1.2.3'],
  ['prerelease', '  generatedBy: "1.2.3-rc.1"'],
  ['build metadata', '  generatedBy: "1.2.3+build.5"'],
  ['prerelease and build', '  generatedBy: "1.2.3-alpha.1+exp.sha.5114f85"'],
  ['two numbers', '  generatedBy: "1.2"'],
  ['v prefix', '  generatedBy: "v1.2.3"'],
  ['leading zero', '  generatedBy: "01.2.3"'],
  ['empty prerelease', '  generatedBy: "1.2.3-"'],
  ['cospec stamp', '  generatedBy: cospec@1.2.3'],
  ['quoted cospec stamp', '  generatedBy: "cospec@1.2.3"'],
  ['free text', '  generatedBy: "free text here"'],
  ['no indent', 'generatedBy: "1.2.3"'],
  ['deep indent', '      generatedBy: "1.2.3"'],
  ['tab indent', '\tgeneratedBy: "1.2.3"'],
  ['tab after the colon', '  generatedBy:\t"1.2.3"'],
  ['no space after the colon', '  generatedBy:"1.2.3"'],
  ['two spaces after the colon', '  generatedBy:  "1.2.3"'],
  ['trailing spaces', '  generatedBy: "1.2.3"   '],
  ['trailing tab', '  generatedBy: "1.2.3"\t'],
  ['trailing comment', '  generatedBy: "1.2.3" # stamped'],
  ['bare with trailing comment', '  generatedBy: 1.2.3 # stamped'],
  ['empty quotes', '  generatedBy: ""'],
  ['no value', '  generatedBy:'],
  ['unterminated quote', '  generatedBy: "1.2.3'],
  ['mismatched quotes', '  generatedBy: "1.2.3\''],
  ['capitalised key', '  GeneratedBy: "1.2.3"'],
  ['list item', '  - generatedBy: "1.2.3"'],
  ['two semver lines', '  generatedBy: "1.2.3"\n  generatedBy: "4.5.6"'],
  ['non-semver line first', '  generatedBy: foo\n  generatedBy: "1.2.3"'],
  ['commented line first', '  generatedBy: "1.2.3" # c\n  generatedBy: "4.5.6"'],
  ['empty line first', '  generatedBy:\n  generatedBy: "1.2.3"'],
  ['semver then free text', '  generatedBy: "1.2.3"\n  generatedBy: free text'],
]

const FRAMES: [name: string, build: (lines: string) => string][] = [
  [
    'frontmatter at the start',
    (l) => `---\nname: x\nmetadata:\n  author: openspec\n${l}\n---\nBody\n`,
  ],
  [
    'CRLF frontmatter',
    (l) => `---\r\nname: x\r\nmetadata:\r\n  author: openspec\r\n${l}\r\n---\r\nBody\r\n`,
  ],
  ['BOM before the frontmatter', (l) => `﻿---\nname: x\n${l}\n---\nBody\n`],
  ['frontmatter not at offset 0', (l) => `\n---\nname: x\n${l}\n---\nBody\n`],
  ['space before the opening fence', (l) => ` ---\nname: x\n${l}\n---\nBody\n`],
  ['unterminated frontmatter', (l) => `---\nname: x\n${l}\nBody\n`],
  ['closing fence at the end of the file', (l) => `---\nname: x\n${l}\n---`],
  ['closing fence with trailing text', (l) => `---\nname: x\n${l}\n--- trailing\nBody\n`],
  ['empty frontmatter', () => '---\n---\nBody\n'],
  ['generatedBy only in the body', (l) => `---\nname: x\n---\n${l}\nBody\n`],
  ['a second frontmatter block', (l) => `---\nname: x\n---\n---\n${l}\n---\nBody\n`],
  ['four-dash fence', (l) => `----\nname: x\n${l}\n----\nBody\n`],
]

const frontmatterSamples: Sample[] = FRAMES.flatMap(([frame, build]) =>
  VERSION_LINES.map(([line, lines]): Sample => [`${frame} / ${line}`, build(lines)]),
)

/** The real skill with its stamp line replaced by each shape (a released file under each edit). */
const stampedSkillSamples: Sample[] = VERSION_LINES.map(([name, lines]) => {
  const replaced = skillSample[1].replace(/^[ \t]*generatedBy:.*$/m, lines)
  return [`1.17.0 explore skill / ${name}`, replaced]
})

// ---------------------------------------------------------------------------------------------
// Synthetic marker blocks

const BLOCKS: Sample[] = [
  ['block alone', `${START}\nbody\n${END}\n`],
  ['block with text around', `# Mine\n\nnotes\n\n${START}\nbody\n${END}\n\nmore notes\n`],
  ['block at the end, no newline', `top\n${START}\nbody\n${END}`],
  ['block, CRLF file', `# Mine\r\n\r\n${START}\r\nbody\r\n${END}\r\n\r\ntail\r\n`],
  ['block, mixed endings', `# Mine\r\n${START}\nbody\r\n${END}\n\ntail\n`],
  ['two blocks', `${START}\na\n${END}\ntext\n${START}\nb\n${END}\n`],
  ['inline markers', `see ${START} and ${END} inline\n`],
  ['inline start, own-line end', `see ${START}\nbody\n${END}\n`],
  ['own-line start, inline end', `${START}\nbody ${END}\n`],
  ['inline mention then a real block', `mention ${START} ${END}\n\n${START}\nbody\n${END}\n`],
  ['start only', `${START}\nbody\n`],
  ['end only', `body\n${END}\n`],
  ['end before start', `${END}\nbody\n${START}\n`],
  ['nested start', `${START}\none\n${START}\ntwo\n${END}\n`],
  ['nested end', `${START}\none\n${END}\ntwo\n${END}\n`],
  ['indented markers', `  ${START}\nbody\n\t${END}\n`],
  ['trailing blanks after markers', `${START}  \nbody\n${END}\t\n`],
  ['stray CR after markers', `${START}\r\nbody\r\n${END}\r\n`],
  ['text after the start marker', `${START} note\nbody\n${END}\n`],
  ['text before the end marker', `${START}\nbody\nnote ${END}\n`],
  ['empty block', `${START}\n${END}\n`],
  ['same line', `${START}${END}\n`],
  ['three blank lines around', `a\n\n\n${START}\nbody\n${END}\n\n\n\nb\n`],
  ['only blank lines around', `\n\n${START}\nbody\n${END}\n\n`],
  ['BOM, then the block', `﻿${START}\nbody\n${END}\n`],
  ['empty file', ''],
  ['whitespace only', '  \n\t\n'],
]

const fixtureBlockText = (name: string): string => readReleasedOutput(name).toString('utf8')

/** A released block inside a user's file, with the edits a user might make to it. */
function releasedBlockSamples(): Sample[] {
  const released = fixtureBlockText('v0.23.0-CLAUDE.md')
  const lines = released.split('\n')
  const inside = (edit: (l: string[]) => string[]): string => edit([...lines]).join('\n')
  return [
    ['released block alone', released],
    ['released block after user text', `# My project\n\nNotes.\n\n${released}\nAfter.\n`],
    ['released block, CRLF file', endings(`# My project\n\n${released}\nAfter.\n`, '\r\n')],
    ['released block, BOM file', `﻿# My project\n\n${released}\n`],
    [
      'released block, a line inserted inside',
      inside((l) => [...l.slice(0, 3), 'my own rule', ...l.slice(3)]),
    ],
    ['released block, a line removed inside', inside((l) => [...l.slice(0, 3), ...l.slice(4)])],
    [
      'released block, a trailing space inside',
      inside((l) => l.map((x, i) => (i === 3 ? `${x} ` : x))),
    ],
    ['released block, markers re-indented', released.replace(START, `  ${START}`)],
    ['released block twice', `${released}\n\n${released}`],
    ['released block, user text before the first marker on its line', `note ${released}`],
    [
      'released block, user text after the end marker on its line',
      released.replace(END, `${END} note`),
    ],
  ]
}

// ---------------------------------------------------------------------------------------------
// Comparison

function lazy<T>(value: () => T): () => T {
  let cached: { v: T } | undefined
  return () => (cached ??= { v: value() }).v
}

type Cell = { name: string; ours: unknown; theirs: unknown }

function mismatches(cells: Cell[]): Cell[] {
  return cells.filter((c) => JSON.stringify(c.ours) !== JSON.stringify(c.theirs))
}

/** Every sample under every transform, compared through `pick`. */
async function compareAll(
  samples: Sample[],
  pick: (p: ReleasedOutputPort, text: string) => unknown,
  reference: (text: string) => unknown,
  transforms = TRANSFORMS,
): Promise<Cell[]> {
  const p = await port()
  const cells: Cell[] = []
  for (const [sample, text] of samples)
    for (const [edit, apply] of transforms) {
      const edited = apply(text)
      cells.push({
        name: `${sample} / ${edit}`,
        ours: pick(p, edited),
        theirs: reference(edited),
      })
    }
  return cells
}

const bytesOf = (text: string): Buffer => Buffer.from(text, 'utf8')

/** cospec's verdict on bytes: strictly decoded, then looked up. */
const ourVerdict = (p: ReleasedOutputPort, bytes: Uint8Array): boolean => {
  const decoded = p.decodeGenerated(bytes)
  return decoded !== undefined && p.isReleasedContent(decoded)
}
/** The binary's verdict on the same bytes, plus the strict-UTF-8 divergence. */
const theirVerdict = (bytes: Uint8Array): boolean =>
  isValidUtf8(bytes) && upstream.isReleasedGeneratedContent(lenientText(bytes))

// ---------------------------------------------------------------------------------------------

describe('the corpus is what the matrix needs it to be', () => {
  test('upstream recognises every upstream fixture and the pinned output as released', () => {
    expect(upstreamFixtureNames).toHaveLength(6)
    for (const [name, text] of [...fixtureSamples, ...pinnedSamples]) {
      if (name.includes('CLAUDE.md')) continue
      expect([name, upstream.isReleasedGeneratedContent(text)]).toEqual([name, true])
    }
  })

  test('upstream recognises every 0.23.0 file the path list names as released', () => {
    const paths = new Set(upstreamTable.RELEASED_GENERATED_PATHS)
    const named = Object.entries(corpus.files).filter(([rel]) => paths.has(rel))
    expect(named.length).toBeGreaterThan(50)
    for (const [rel, id] of named) {
      expect([rel, upstream.isReleasedGeneratedContent(corpus.blobs[id]!)]).toEqual([rel, true])
    }
  })

  test('upstream recognises the released block of every 0.23.0 root config file', () => {
    const roots = Object.entries(corpus.files).filter(([rel]) => /^[A-Z]+\.md$/.test(rel))
    expect(roots.length).toBeGreaterThanOrEqual(8)
    for (const [rel, id] of roots) {
      expect([rel, upstream.hasReleasedOpenSpecBlock(corpus.blobs[id]!)]).toEqual([rel, true])
    }
  })

  test('the skill sample carries a generatedBy line to replace', () => {
    expect(skillSample[1]).toMatch(/^[ \t]*generatedBy:/m)
  })

  test('the version-line matrix reaches both outcomes of upstream normalisation', () => {
    const outcomes = new Set(
      frontmatterSamples.map(([, text]) =>
        /"<generated-version>"/.test(upstream.normalizeGeneratedContent(text)),
      ),
    )
    expect([...outcomes].toSorted()).toEqual([false, true])
  })
})

describe('normalizeGeneratedContent equals the pinned binary on real release output', () => {
  test('every corpus file under every edit', async () => {
    const cells = await compareAll(
      realSamples,
      (p, t) => p.normalizeGeneratedContent(t),
      (t) => upstream.normalizeGeneratedContent(t),
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })

  test('the real skill under every generatedBy shape and every edit', async () => {
    const cells = await compareAll(
      stampedSkillSamples,
      (p, t) => p.normalizeGeneratedContent(t),
      (t) => upstream.normalizeGeneratedContent(t),
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })
})

describe('normalizeGeneratedContent equals the pinned binary on synthetic frontmatter', () => {
  for (const [frame] of FRAMES) {
    test(frame, async () => {
      const samples = frontmatterSamples.filter(([name]) => name.startsWith(`${frame} / `))
      const cells = await compareAll(
        samples,
        (p, t) => p.normalizeGeneratedContent(t),
        (t) => upstream.normalizeGeneratedContent(t),
        TRANSFORMS.slice(0, 6),
      )
      expect(mismatches(cells).map((c) => c.name)).toEqual([])
    })
  }
})

describe('fingerprintGeneratedContent equals the pinned binary', () => {
  test('every corpus file under every edit', async () => {
    const cells = await compareAll(
      realSamples,
      (p, t) => p.fingerprintGeneratedContent(t),
      (t) => upstream.fingerprintGeneratedContent(t),
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })

  test('the real skill under every generatedBy shape', async () => {
    const cells = await compareAll(
      stampedSkillSamples,
      (p, t) => p.fingerprintGeneratedContent(t),
      (t) => upstream.fingerprintGeneratedContent(t),
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })

  test('synthetic frontmatter', async () => {
    const cells = await compareAll(
      frontmatterSamples,
      (p, t) => p.fingerprintGeneratedContent(t),
      (t) => upstream.fingerprintGeneratedContent(t),
      TRANSFORMS.slice(0, 6),
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })

  test('is sixteen lowercase hex digits, and the empty string has one', async () => {
    const p = await port()
    expect(p.fingerprintGeneratedContent('')).toMatch(/^[0-9a-f]{16}$/)
    expect(p.fingerprintGeneratedContent('')).toBe(upstream.fingerprintGeneratedContent(''))
  })
})

describe('the released verdict equals the pinned binary on the same bytes', () => {
  test('every corpus file under every edit', async () => {
    const p = await port()
    const bad: string[] = []
    for (const [name, text] of realSamples)
      for (const [edit, apply] of TRANSFORMS) {
        const bytes = bytesOf(apply(text))
        if (ourVerdict(p, bytes) !== theirVerdict(bytes)) bad.push(`${name} / ${edit}`)
      }
    expect(bad).toEqual([])
  })

  test('the real skill under every generatedBy shape and every edit', async () => {
    const p = await port()
    const bad: string[] = []
    for (const [name, text] of stampedSkillSamples)
      for (const [edit, apply] of TRANSFORMS) {
        const bytes = bytesOf(apply(text))
        if (ourVerdict(p, bytes) !== theirVerdict(bytes)) bad.push(`${name} / ${edit}`)
      }
    expect(bad).toEqual([])
  })

  test('the matrix reaches both verdicts', async () => {
    const verdicts = new Set<boolean>()
    for (const [, text] of [...realSamples, ...stampedSkillSamples])
      for (const [, apply] of TRANSFORMS) verdicts.add(theirVerdict(bytesOf(apply(text))))
    expect([...verdicts].toSorted()).toEqual([false, true])
    // And the port agrees on a known release and a known edit.
    const p = await port()
    expect(ourVerdict(p, readReleasedOutput('v1.0.0-claude-command-opsx-explore.md'))).toBe(true)
    expect(
      ourVerdict(
        p,
        Buffer.concat([
          readReleasedOutput('v1.0.0-claude-command-opsx-explore.md'),
          Buffer.from(' '),
        ]),
      ),
    ).toBe(false)
  })

  test('upstream fixtures as raw bytes, with CRLF, BOM and an edit', async () => {
    const p = await port()
    for (const name of upstreamFixtureNames) {
      const raw = readReleasedOutput(name)
      for (const bytes of [
        raw,
        Buffer.from(endings(raw.toString('utf8'), '\r\n')),
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), raw]),
        Buffer.concat([raw, Buffer.from('\nedited\n')]),
      ]) {
        expect([name, ourVerdict(p, bytes)]).toEqual([name, theirVerdict(bytes)])
      }
    }
  })

  test('is never released for bytes that are not UTF-8, whatever the binary decodes', async () => {
    const p = await port()
    const released = readReleasedOutput('v1.0.0-claude-command-opsx-explore.md')
    const invalid: [string, Buffer][] = [
      ['a lone 0xFF appended', Buffer.concat([released, Buffer.from([0xff])])],
      ['a lone 0xFF prepended', Buffer.concat([Buffer.from([0xff]), released])],
      [
        'a truncated multi-byte sequence at the end',
        Buffer.concat([released, Buffer.from([0xe2, 0x82])]),
      ],
      ['an overlong encoding', Buffer.concat([released, Buffer.from([0xc0, 0xaf])])],
      ['a surrogate half', Buffer.concat([released, Buffer.from([0xed, 0xa0, 0x80])])],
      ['a continuation byte alone', Buffer.concat([released, Buffer.from([0x80])])],
    ]
    for (const [name, bytes] of invalid) {
      expect([name, p.decodeGenerated(bytes)]).toEqual([name, undefined])
      expect([name, ourVerdict(p, bytes)]).toEqual([name, false])
      expect([name, ourVerdict(p, bytes)]).toEqual([name, theirVerdict(bytes)])
    }
  })
})

describe('decodeGenerated keeps what the normaliser must see', () => {
  test('a leading BOM is kept, and exactly one is stripped by the normaliser', async () => {
    const p = await port()
    expect(p.decodeGenerated(Buffer.from('﻿abc'))).toBe('﻿abc')
    expect(p.decodeGenerated(Buffer.from('﻿﻿abc'))).toBe('﻿﻿abc')
    expect(p.normalizeGeneratedContent('﻿abc')).toBe('abc')
    expect(p.normalizeGeneratedContent('﻿﻿abc')).toBe('﻿abc')
  })

  test('valid text decodes unchanged and invalid bytes do not decode', async () => {
    const p = await port()
    expect(p.decodeGenerated(Buffer.from('plain\r\ntext é 漢字 😀'))).toBe(
      'plain\r\ntext é 漢字 😀',
    )
    expect(p.decodeGenerated(Buffer.from([0x61, 0xff, 0x62]))).toBeUndefined()
    expect(p.decodeGenerated(new Uint8Array())).toBe('')
  })

  test('a doubled BOM is not released although one is', async () => {
    const p = await port()
    const text = readReleasedOutput('v1.0.0-claude-command-opsx-explore.md').toString('utf8')
    expect(ourVerdict(p, bytesOf(`﻿${text}`))).toBe(true)
    expect(ourVerdict(p, bytesOf(`﻿﻿${text}`))).toBe(false)
  })
})

describe('the marker block functions equal the pinned binary', () => {
  const blockSamples = lazy((): Sample[] => [...BLOCKS, ...releasedBlockSamples()])
  const blockTransforms = TRANSFORMS.slice(0, 8)

  test('extractOpenSpecBlock', async () => {
    const cells = await compareAll(
      blockSamples(),
      (p, t) => p.extractOpenSpecBlock(t) ?? null,
      (t) => upstream.extractOpenSpecBlock(t) ?? null,
      blockTransforms,
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })

  test('hasReleasedOpenSpecBlock', async () => {
    const cells = await compareAll(
      blockSamples(),
      (p, t) => p.hasReleasedOpenSpecBlock(t),
      (t) => upstream.hasReleasedOpenSpecBlock(t),
      blockTransforms,
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })

  test('hasReleasedOpenSpecBlock over every 0.23.0 root file, edited or not', async () => {
    const roots = Object.entries(corpus.files)
      .filter(([rel]) => /^[A-Z]+\.md$/.test(rel))
      .map(([rel, id]): Sample => [`0.23.0 ${rel}`, corpus.blobs[id]!])
    const cells = await compareAll(
      roots,
      (p, t) => p.hasReleasedOpenSpecBlock(t),
      (t) => upstream.hasReleasedOpenSpecBlock(t),
    )
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
    expect(cells.filter((c) => c.theirs === true).length).toBeGreaterThan(roots.length)
    expect(cells.filter((c) => c.theirs === false).length).toBeGreaterThan(0)
  })

  test('the matrix has released and unreleased blocks, found and not found', () => {
    const found = blockSamples().map(([, t]) => upstream.extractOpenSpecBlock(t) !== undefined)
    const released = blockSamples().map(([, t]) => upstream.hasReleasedOpenSpecBlock(t))
    expect(new Set(found).size).toBe(2)
    expect(new Set(released).size).toBe(2)
  })

  test('cospec strips what the binary strips (removeMarkerBlock)', () => {
    const cells: Cell[] = []
    for (const [name, text] of blockSamples())
      for (const [edit, apply] of blockTransforms) {
        const input = apply(text)
        cells.push({
          name: `${name} / ${edit}`,
          ours: cospecRemoveMarkerBlock(input),
          theirs: upstreamFs.removeMarkerBlock(input, START, END),
        })
      }
    expect(mismatches(cells).map((c) => c.name)).toEqual([])
  })

  test('extractOpenSpecBlock is findMarkerBlock over LF-normalised text', async () => {
    const p = await port()
    for (const [name, text] of blockSamples()) {
      expect([name, p.extractOpenSpecBlock(text) ?? null]).toEqual([
        name,
        upstreamFs.findMarkerBlock(text.replace(/\r\n/g, '\n'), START, END) ?? null,
      ])
    }
  })
})
