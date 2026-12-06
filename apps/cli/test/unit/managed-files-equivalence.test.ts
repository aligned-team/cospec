// CRLF and a BOM never turn an unedited generated file into an edited one (harness-write-safety,
// verification 4). The pinned binary decides what "the same file" means for line endings and a
// BOM (`normalizeCommandContent`, which its own command reconciliation uses on a Windows
// checkout), so every variant is judged against it: a variant the binary treats as equal to the
// original is unedited here, and one it does not is a real edit.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { generate } from '../../src/commands/update.ts'
import {
  classifyManagedMarkdown,
  classifyManifestFile,
  computeContentHash,
  manifestUpToDate,
  readManifest,
  renderManaged,
  writeManaged,
  writeManagedManifestFile,
} from '../../src/core/managed-files.ts'
import { openspecPackageDir } from '../../src/core/openspec.ts'

const { normalizeCommandContent } = (await import(
  join(openspecPackageDir(), 'dist/core/shared/tool-detection.js')
)) as { normalizeCommandContent: (content: string) => string }

const HARNESSES = ['claude', 'cline', 'gemini'] as const

/** One file of each way cospec tracks a generated file. */
const TARGETS = [
  { kind: 'a skill (frontmatter, body hash)', path: '.claude/skills/cospec-propose/SKILL.md' },
  {
    kind: 'a markdown command (frontmatter, body hash)',
    path: '.claude/commands/cospec/propose.md',
  },
  {
    kind: 'a frontmatter-less command (manifest hash)',
    path: '.clinerules/workflows/cospec-propose.md',
  },
  { kind: 'a TOML command (manifest hash)', path: '.gemini/commands/cospec/propose.toml' },
  { kind: 'a schema (manifest hash)', path: 'openspec/schemas/feat/schema.yaml' },
] as const

const BOM = '﻿'
const crlf = (text: string): string => text.replaceAll('\n', '\r\n')

interface Variant {
  name: string
  apply: (text: string) => string
}

/** Only the first line ending becomes CRLF: one CRLF line in an otherwise LF file. */
function firstLineCrlf(text: string): string {
  const i = text.indexOf('\n')
  return i === -1 ? text : `${text.slice(0, i)}\r\n${text.slice(i + 1)}`
}

const VARIANTS: Variant[] = [
  { name: 'CRLF line endings', apply: crlf },
  { name: 'a leading BOM', apply: (text) => `${BOM}${text}` },
  { name: 'a BOM and CRLF', apply: (text) => `${BOM}${crlf(text)}` },
  { name: 'one CRLF line in an LF file', apply: firstLineCrlf },
  { name: 'an extra trailing blank line', apply: (text) => `${text}\n` },
  { name: 'a BOM that is not leading', apply: (text) => `${text}${BOM}` },
  { name: 'trailing spaces on the last line', apply: (text) => `${text.trimEnd()}  \n` },
]

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cospec-equivalence-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function outcomeOf(
  results: readonly { path: string; outcome: string }[],
  path: string,
): string | undefined {
  return results.find((r) => r.path === path)?.outcome
}

describe('a variant of an unedited generated file, judged by the pinned binary', () => {
  for (const variant of VARIANTS) {
    test(`${variant.name}: the verdict is the binary's, for every kind of generated file`, () => {
      generate(dir, { harnesses: [...HARNESSES] })
      const written = new Map<string, string>()
      const sameAsOriginal = new Map<string, boolean>()
      for (const target of TARGETS) {
        const original = readFileSync(join(dir, target.path), 'utf8')
        const changed = variant.apply(original)
        writeFileSync(join(dir, target.path), changed)
        written.set(target.path, changed)
        // The oracle: does the binary count the variant as the same file?
        sameAsOriginal.set(
          target.path,
          normalizeCommandContent(changed) === normalizeCommandContent(original),
        )
      }

      const check = generate(dir, { harnesses: [...HARNESSES], dryRun: true })
      const real = generate(dir, { harnesses: [...HARNESSES] })

      for (const target of TARGETS) {
        const same = sameAsOriginal.get(target.path) === true
        for (const [mode, run] of [
          ['--check', check],
          ['update', real],
        ] as const) {
          const outcome = outcomeOf(run.results, target.path)
          const label = `${mode}: ${target.kind} with ${variant.name}`
          if (same) {
            // Unedited: left exactly as the user's checkout has it, nothing to reconcile.
            expect(outcome, label).toBe('unchanged')
          } else {
            expect(outcome, label).toBe('preserved-modified')
          }
        }
        if (same) {
          expect(existsSync(join(dir, `${target.path}.cospec-new`)), target.path).toBe(false)
          expect(readFileSync(join(dir, target.path), 'utf8'), target.path).toBe(
            written.get(target.path)!,
          )
        } else {
          expect(existsSync(join(dir, `${target.path}.cospec-new`)), target.path).toBe(true)
        }
      }
    })
  }

  test('the binary does treat CRLF, a BOM and both as the same file (the premise above)', () => {
    const text = '---\nname: x\n---\nbody\n'
    for (const variant of VARIANTS.slice(0, 4)) {
      expect(normalizeCommandContent(variant.apply(text))).toBe(normalizeCommandContent(text))
    }
    for (const variant of VARIANTS.slice(4)) {
      expect(normalizeCommandContent(variant.apply(text))).not.toBe(normalizeCommandContent(text))
    }
  })
})

describe('a CRLF or BOM file with an older stamp is updated, never preserved', () => {
  for (const path of [
    '.claude/skills/cospec-propose/SKILL.md',
    '.claude/commands/cospec/propose.md',
  ]) {
    for (const variant of [VARIANTS[0]!, VARIANTS[1]!, VARIANTS[2]!]) {
      test(`${path} with ${variant.name}`, () => {
        generate(dir, { harnesses: ['claude'] })
        const canon = readFileSync(join(dir, path), 'utf8')
        const stale = canon.replace(/generatedBy: cospec@\S+/, 'generatedBy: cospec@0.0.1')
        expect(stale).not.toBe(canon)
        writeFileSync(join(dir, path), variant.apply(stale))

        const { results } = generate(dir, { harnesses: ['claude'] })

        expect(outcomeOf(results, path)).toBe('updated')
        expect(readFileSync(join(dir, path), 'utf8')).toBe(canon)
        expect(existsSync(join(dir, `${path}.cospec-new`))).toBe(false)
      })
    }
  }
})

describe('a real edit is still an edit under CRLF', () => {
  for (const path of [
    '.claude/skills/cospec-propose/SKILL.md',
    '.claude/commands/cospec/propose.md',
    '.clinerules/workflows/cospec-propose.md',
    'openspec/schemas/feat/schema.yaml',
  ]) {
    test(`${path}: CRLF plus a line of the user's own text`, () => {
      generate(dir, { harnesses: ['claude', 'cline'] })
      const original = readFileSync(join(dir, path), 'utf8')
      writeFileSync(join(dir, path), `${BOM}${crlf(original)}Our team step.\r\n`)

      const { results } = generate(dir, { harnesses: ['claude', 'cline'] })

      expect(outcomeOf(results, path)).toBe('preserved-modified')
      expect(existsSync(join(dir, `${path}.cospec-new`))).toBe(true)
    })
  }

  test('--force still overwrites it', () => {
    generate(dir, { harnesses: ['claude'] })
    const path = '.claude/commands/cospec/propose.md'
    const original = readFileSync(join(dir, path), 'utf8')
    writeFileSync(join(dir, path), `${crlf(original)}Our team step.\r\n`)

    const { results } = generate(dir, { harnesses: ['claude'], force: true })

    expect(outcomeOf(results, path)).toBe('forced')
    expect(readFileSync(join(dir, path), 'utf8')).toBe(original)
  })
})

describe('a file cospec never wrote is never treated as its own, whatever its bytes', () => {
  test('a foreign skill with CRLF and a BOM keeps its sidecar', () => {
    generate(dir, { harnesses: ['claude'] })
    const path = '.claude/skills/cospec-propose/SKILL.md'
    writeFileSync(join(dir, path), `${BOM}---\r\nname: mine\r\n---\r\nMy own skill.\r\n`)

    const { results } = generate(dir, { harnesses: ['claude'] })

    expect(outcomeOf(results, path)).toBe('preserved-foreign')
    expect(existsSync(join(dir, `${path}.cospec-new`))).toBe(true)
  })

  test('an untracked file at a manifest-tracked path keeps its sidecar', () => {
    const path = '.clinerules/workflows/cospec-propose.md'
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), '# mine\r\n')

    const { results } = generate(dir, { harnesses: ['cline'] })

    expect(outcomeOf(results, path)).toBe('preserved-foreign')
    expect(existsSync(join(dir, `${path}.cospec-new`))).toBe(true)
  })
})

describe('the managed-file primitives agree', () => {
  const fm = { fields: { name: 'x', description: 'y' }, body: 'line one\nline two\n' }

  test('a CRLF or BOM copy of a managed markdown file classifies as managed', () => {
    const text = renderManaged(fm)
    expect(classifyManagedMarkdown(text)).toBe('managed')
    expect(classifyManagedMarkdown(crlf(text))).toBe('managed')
    expect(classifyManagedMarkdown(`${BOM}${text}`)).toBe('managed')
    expect(classifyManagedMarkdown(`${BOM}${crlf(text)}`)).toBe('managed')
    expect(classifyManagedMarkdown(`${crlf(text)}extra\r\n`)).toBe('modified')
  })

  test('a CRLF or BOM copy of a manifest-tracked file classifies as managed', () => {
    const text = 'name = "x"\nprompt = "y"\n'
    const hash = computeContentHash(text)
    expect(classifyManifestFile(crlf(text), hash)).toBe('managed')
    expect(classifyManifestFile(`${BOM}${text}`, hash)).toBe('managed')
    expect(classifyManifestFile(`${crlf(text)}extra\r\n`, hash)).toBe('modified')
  })

  test('writeManaged and writeManagedManifestFile keep a CRLF or BOM file out of preserved-modified', () => {
    const path = join(dir, 'managed.md')
    expect(writeManaged(path, fm).outcome).toBe('created')
    writeFileSync(path, `${BOM}${crlf(readFileSync(path, 'utf8'))}`)
    const markdown = writeManaged(path, fm)
    expect(markdown.outcome).not.toBe('preserved-modified')
    expect(existsSync(`${path}.cospec-new`)).toBe(false)

    const tracked = join(dir, 'tracked.toml')
    const content = 'name = "x"\n'
    expect(writeManagedManifestFile(tracked, content).outcome).toBe('created')
    writeFileSync(tracked, crlf(content))
    const manifest = writeManagedManifestFile(tracked, content, {
      priorHash: computeContentHash(content),
    })
    expect(manifest.outcome).not.toBe('preserved-modified')
    expect(existsSync(`${tracked}.cospec-new`)).toBe(false)
  })
})

describe('the manifest is compared the way every generated file is', () => {
  const MANIFEST = 'openspec/.cospec-manifest.json'

  test.each([
    ['CRLF line endings', crlf],
    ['a BOM and CRLF', (text: string) => `${BOM}${crlf(text)}`],
  ])('a manifest with %s reads the same and is up to date, so it is not rewritten', (_, apply) => {
    generate(dir, { harnesses: ['claude'] })
    const lf = readFileSync(join(dir, MANIFEST), 'utf8')
    const manifest = readManifest(dir)!
    writeFileSync(join(dir, MANIFEST), apply(lf))

    expect(readManifest(dir)).toEqual(manifest)
    expect(manifestUpToDate(dir, manifest)).toBe(true)
    generate(dir, { harnesses: ['claude'] })
    expect(readFileSync(join(dir, MANIFEST), 'utf8')).toBe(apply(lf))
  })

  test('a manifest that differs in more than its line endings is not up to date', () => {
    generate(dir, { harnesses: ['claude'] })
    const manifest = readManifest(dir)!
    writeFileSync(join(dir, MANIFEST), `${readFileSync(join(dir, MANIFEST), 'utf8')}\n`)
    expect(manifestUpToDate(dir, manifest)).toBe(false)
  })
})
