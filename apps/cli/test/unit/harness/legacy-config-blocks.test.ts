// The root-level legacy block port (workflow-profiles design D9), checked against the pinned
// binary's own `removeMarkerBlock`, `hasOpenSpecMarkers` and `LEGACY_CONFIG_FILES`.

import { afterEach, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { stripReleasedBlock } from '../../../src/harness/leftover-remove.ts'
import {
  findLegacyConfigBlocks,
  hasOpenSpecMarkers,
  LEGACY_CONFIG_FILES,
  type LegacyConfigBlock,
  removeMarkerBlock,
} from '../../../src/harness/legacy-config-blocks.ts'
import { scanReads } from '../../../src/harness/scan-walk.ts'
import { openspecPackageDir } from '../../fixtures/openspec-package.ts'
import { releasedBlock } from '../../fixtures/released-leftovers.ts'

const DIST = join(openspecPackageDir(), 'dist')
const cleanup = (await import(join(DIST, 'core/legacy-cleanup.js'))) as {
  LEGACY_CONFIG_FILES: string[]
  hasOpenSpecMarkers: (content: string) => boolean
  removeMarkerBlock: (content: string) => string
}

const S = '<!-- OPENSPEC:START -->'
const E = '<!-- OPENSPEC:END -->'

const CASES: Record<string, string> = {
  'block only': `${S}\nx\n${E}\n`,
  'block only, CRLF': `${S}\r\nx\r\n${E}\r\n`,
  'block only, no trailing newline': `${S}\nx\n${E}`,
  'block between text': `before\n\n${S}\nx\n${E}\n\nafter\n`,
  'block at the end': `before\n${S}\nx\n${E}\n`,
  'block at the start': `${S}\nx\n${E}\nafter\n`,
  'indented markers': `a\n  ${S}  \nx\n\t${E}\nb\n`,
  'carriage return before the marker': `a\n\r${S}\nx\n${E}\nb\n`,
  'collapsing blank lines': `a\n\n\n\n${S}\nx\n${E}\n\n\n\nb\n`,
  'CRLF with blank lines': `a\r\n\r\n\r\n\r\n${S}\r\nx\r\n${E}\r\nb\r\n`,
  'CRLF collapse between text': `a\r\n\r\n${S}\r\nx\r\n${E}\r\n\r\nb\r\n`,
  'mostly LF with one stray CRLF': `a\r\n\n\n${S}\nx\n${E}\n\n\nb\n`,
  'mostly CRLF with one stray LF': `a\r\n\r\n\n${S}\r\nx\r\n${E}\r\n\r\n\r\nb\r\n`,
  'inline start': `use ${S} here\nx\n${E}\n`,
  'inline end': `${S}\nx\nsee ${E}\n`,
  'both inline': `see ${S} and ${E} for more\n`,
  'inline mention before a real block': `see ${S} inline\n${S}\nx\n${E}\n`,
  'end before start': `${E}\nx\n${S}\n`,
  'start only': `${S}\nx\n`,
  'end only': `x\n${E}\n`,
  'two blocks': `${S}\na\n${E}\nmid\n${S}\nb\n${E}\n`,
  'empty block': `${S}\n${E}\n`,
  'whitespace around': `\n\n${S}\nx\n${E}\n\n\n`,
  'no markers': 'plain\n',
  empty: '',
}

describe('removeMarkerBlock and hasOpenSpecMarkers against the pinned binary', () => {
  for (const [label, text] of Object.entries(CASES)) {
    test(label, () => {
      expect(removeMarkerBlock(text)).toBe(cleanup.removeMarkerBlock(text))
      expect(hasOpenSpecMarkers(text)).toBe(cleanup.hasOpenSpecMarkers(text))
    })
  }
})

describe('removeMarkerBlock keeps the dominant line ending (1.13.2)', () => {
  test('a CRLF CLAUDE.md stays CRLF, collapse separator included', () => {
    const out = removeMarkerBlock(`# Notes\r\n\r\n${S}\r\nx\r\n${E}\r\n\r\nmore\r\n`)
    expect(out).toBe('# Notes\r\n\r\nmore\r\n')
    expect(out.replace(/\r\n/g, '')).not.toContain('\n')
  })

  test('a CRLF .bashrc-style block between commands leaves no bare LF', () => {
    const out = removeMarkerBlock(
      `export A=1\r\n\r\n\r\n${S}\r\nx\r\n${E}\r\n\r\n\r\nexport B=2\r\n`,
    )
    expect(out.replace(/\r\n/g, '')).not.toContain('\n')
  })
})

describe('LEGACY_CONFIG_FILES', () => {
  test("is the binary's list, in its order", () => {
    expect([...LEGACY_CONFIG_FILES]).toEqual(cleanup.LEGACY_CONFIG_FILES)
    expect(LEGACY_CONFIG_FILES).toHaveLength(8)
  })
})

/** What the one deleter strips from each found block: the files whose content it changed. */
function stripAll(dir: string, blocks: readonly LegacyConfigBlock[]): string[] {
  return blocks
    .filter((b) => stripReleasedBlock(dir, b.relpath).outcome === 'deleted')
    .map((b) => b.relpath)
}

describe('findLegacyConfigBlocks and the deleter stripping what it finds', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  // The block 0.23.0 wrote, byte for byte: a leftover, as opposed to the inline mentions below.
  const BLOCK = releasedBlock()
  const project = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'cospec-legacy-blocks-'))
    dirs.push(dir)
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
    return dir
  }

  test('lists the files holding both markers, in the binary order', () => {
    const dir = project({
      'AGENTS.md': `x\n${BLOCK}\n`,
      'CLAUDE.md': `${BLOCK}\n`,
      'QWEN.md': 'plain\n',
      'README.md': `${BLOCK}\n`,
    })
    expect(findLegacyConfigBlocks(dir).map((b) => b.relpath)).toEqual(['CLAUDE.md', 'AGENTS.md'])
  })

  test('strips a block to empty and never deletes the file', () => {
    const dir = project({ 'CLAUDE.md': `${BLOCK}\n`, 'AGENTS.md': `keep\n${BLOCK}\n` })
    expect(stripAll(dir, findLegacyConfigBlocks(dir))).toEqual(['CLAUDE.md', 'AGENTS.md'])
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('keep\n')
  })

  test('an inline-only file is found, left unwritten and not reported changed', () => {
    const text = `see ${S} and ${E}\n`
    const dir = project({ 'CLINE.md': text })
    const found = findLegacyConfigBlocks(dir)
    expect(found.map((b) => b.relpath)).toEqual(['CLINE.md'])
    expect(stripAll(dir, found)).toEqual([])
    expect(readFileSync(join(dir, 'CLINE.md'), 'utf8')).toBe(text)
  })

  test('a link that leaves the project, a directory and a dangling link are skipped', () => {
    const dir = project({})
    const outside = project({ 'real.md': `${BLOCK}\n` })
    symlinkSync(join(outside, 'real.md'), join(dir, 'CLAUDE.md'))
    mkdirSync(join(dir, 'AGENTS.md'))
    symlinkSync(join(dir, 'nowhere.md'), join(dir, 'QWEN.md'))
    expect(findLegacyConfigBlocks(dir)).toEqual([])
  })

  test('a link that stays inside the project is read', () => {
    const dir = project({ 'real.md': `${BLOCK}\n` })
    symlinkSync(join(dir, 'real.md'), join(dir, 'CLAUDE.md'))
    expect(findLegacyConfigBlocks(dir).map((b) => b.relpath)).toEqual(['CLAUDE.md'])
  })
})

// A root config file the scan cannot read is listed, not skipped as "outside the project" on one
// platform and fatal on the other: a mode-000 file fails `realpath` on macOS and `open` on Linux
// (unreadable-managed-files design D8).
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'findLegacyConfigBlocks with a file it cannot read',
  () => {
    const dirs: string[] = []
    const restore: (() => void)[] = []
    afterEach(() => {
      for (const undo of restore.splice(0).toReversed()) undo()
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
    })
    const project = (): string => {
      const dir = mkdtempSync(join(tmpdir(), 'cospec-config-blocks-'))
      dirs.push(dir)
      return dir
    }

    test('a mode-000 CLAUDE.md is listed, with the code, and the others are still read', () => {
      const dir = project()
      writeFileSync(join(dir, 'CLAUDE.md'), `${S}\nx\n${E}\n`)
      writeFileSync(join(dir, 'AGENTS.md'), `${S}\nx\n${E}\n`)
      chmodSync(join(dir, 'CLAUDE.md'), 0)
      restore.push(() => chmodSync(join(dir, 'CLAUDE.md'), 0o644))
      const reads = scanReads(false)
      const found = findLegacyConfigBlocks(dir, reads)
      expect(found.map((b) => b.relpath)).toEqual(['AGENTS.md'])
      // Listed either way: a failure where its real path can be taken (Linux), else kept as unread
      // (macOS), as the scan before edit-aware cleanup did (edit-aware-leftover-cleanup design U).
      expect(
        [...reads.failed, ...reads.unread].map((u) => [u.path, u.error.split(':')[0]]),
      ).toEqual([['CLAUDE.md', 'EACCES']])
    })

    // A read the scan before edit-aware cleanup made still propagates without a list (Linux, where
    // the real path can be taken and the read fails); a file it took for outside (macOS, mode 000)
    // was never read, so it is kept as unread and nothing is thrown.
    test('without a list to record in, a read the earlier scan made propagates, as it always did', () => {
      const dir = project()
      writeFileSync(join(dir, 'CLAUDE.md'), `${S}\nx\n${E}\n`)
      chmodSync(join(dir, 'CLAUDE.md'), 0)
      restore.push(() => chmodSync(join(dir, 'CLAUDE.md'), 0o644))
      if (process.platform === 'darwin') expect(findLegacyConfigBlocks(dir)).toEqual([])
      else expect(() => findLegacyConfigBlocks(dir)).toThrow(/EACCES/)
    })

    test('a file outside the project (a link) is still skipped, not listed', () => {
      const dir = project()
      const outside = project()
      writeFileSync(join(outside, 'elsewhere.md'), `${S}\nx\n${E}\n`)
      symlinkSync(join(outside, 'elsewhere.md'), join(dir, 'CLAUDE.md'))
      const reads = scanReads(false)
      expect(findLegacyConfigBlocks(dir, reads)).toEqual([])
      expect([...reads.failed, ...reads.unread]).toEqual([])
    })
  },
)
