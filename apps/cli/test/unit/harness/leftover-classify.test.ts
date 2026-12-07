// The classifier (change edit-aware-leftover-cleanup, design C1–C5; S18, S21, S22). Every class
// cospec scans is judged from its bytes and its path: unedited release output at a path a release
// wrote it is removable; a file whose bytes no release wrote is kept and listed (never removed);
// release bytes at a path no release wrote them are kept and listed; a user's own file stays
// silent. "Removable" is `removalProof`'s answer and nothing else, the question the deleter asks
// again on fresh bytes, and nothing today's scan lists goes unlisted.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

import { HARNESS_TABLE, type HarnessAdapter, SKILL_FILE } from '../../../src/harness/adapters.ts'
import {
  findGlobalPromptLeftovers,
  globalPromptReplacement,
} from '../../../src/harness/global-prompts.ts'
import { homeSkillsDir } from '../../../src/harness/home-root.ts'
import {
  type Classification,
  classifyLeftovers,
  homeSkillLeftovers,
  isLeftoverCandidate,
  isOpsxLeftover,
  isPreOpsxCommandPath,
  judge,
  type Leftover,
  leftoverScanFiles,
  linkLeadingHere,
  OPENSPEC_AGENTS_FILE,
  removalProof,
  SHARED_ROOT_MARKER,
  TARGET_MARKER_CONTENT,
  type UnreadablePath,
} from '../../../src/harness/leftover-classify.ts'
import {
  findLegacyConfigBlocks,
  LEGACY_CONFIG_FILES,
} from '../../../src/harness/legacy-config-blocks.ts'
import { legacyMoveFiles } from '../../../src/harness/legacy-move-files.ts'
import { PINNED_SUPPLEMENT_PATHS } from '../../../src/harness/released-fingerprints-pinned.ts'
import { RELEASED_GENERATED_PATHS } from '../../../src/harness/released-fingerprints.ts'
import {
  decodeGenerated,
  isReleasedContent,
  isReleasedPath,
  SHARED_ROOT_IDS,
} from '../../../src/harness/released-output.ts'
import { scanReads } from '../../../src/harness/scan-walk.ts'
import { replaceFirstNewline } from '../../fixtures/first-newline.ts'
import {
  OPENSPEC_AGENTS_0_16_0,
  OPENSPEC_AGENTS_0_23_0,
} from '../../fixtures/openspec-released-agents-md.ts'
import {
  corpusFile,
  corpusFiles,
  releasedBlock,
  releasedCodexPrompt,
  releasedOpsx,
  releasedOpsxFiles,
  stampedAs,
} from '../../fixtures/released-leftovers.ts'

const AS_ROOT = process.getuid?.() === 0
const POSIX = process.platform !== 'win32'

const TABLE: readonly HarnessAdapter[] = HARNESS_TABLE
const MINIMAX = TABLE.find((r) => r.globalSkillsDir !== undefined)!
const CODEX = TABLE.find((r) => r.legacyGlobalPrompts !== undefined)!
const HOME_ROWS = [MINIMAX.id, CODEX.id]

const SKILL = '.claude/skills/openspec-explore/SKILL.md'
const SKILL_BYTES = releasedOpsx(SKILL)
const CMD = '.claude/commands/opsx/explore.md'
const CMD_BYTES = releasedOpsx(CMD)
const PRE_OPSX = '.claude/commands/openspec/apply.md'
const PRE_OPSX_BYTES = corpusFile(PRE_OPSX)

const temps: string[] = []
function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  temps.push(dir)
  return dir
}

let cwd: string
let home: string
let codexHome: string
const savedEnv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }

beforeEach(() => {
  cwd = tempDir('cospec-classify-')
  home = tempDir('cospec-classify-home-')
  codexHome = join(home, 'codex-home')
  process.env.HOME = home
  process.env.USERPROFILE = home
})

afterEach(() => {
  process.env.HOME = savedEnv.HOME
  process.env.USERPROFILE = savedEnv.USERPROFILE
  for (const dir of temps.splice(0)) {
    spawnSync('chmod', ['-R', 'u+rwx', dir])
    rmSync(dir, { recursive: true, force: true })
  }
})

function plant(root: string, rel: string, content: string | Uint8Array): string {
  const abs = isAbsolute(rel) ? rel : join(root, rel)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content)
  return abs
}

const ENV = (): NodeJS.ProcessEnv => ({ CODEX_HOME: codexHome })

function classify(
  opts: { emitted?: Iterable<string>; homeRows?: string[]; unreadable?: UnreadablePath[] } = {},
): Classification {
  return classifyLeftovers(cwd, {
    homeRows: opts.homeRows ?? HOME_ROWS,
    emitted: new Set(opts.emitted ?? []),
    env: ENV(),
    unreadable: opts.unreadable,
  })
}

/** How `path` came out: removable, kept for a reason, or not a leftover. */
function verdictOf(c: Classification, path: string): string {
  if (c.removable.some((l) => l.path === path)) return 'removable'
  const kept = c.kept.find((l) => l.path === path)
  return kept === undefined ? 'none' : `kept:${kept.reason}`
}

const listed = (c: Classification): string[] => [
  ...c.removable.map((l) => l.path),
  ...c.kept.map((l) => l.path),
]

const released = (text: string | Uint8Array): boolean => {
  const decoded = typeof text === 'string' ? text : decodeGenerated(text)
  return decoded !== undefined && isReleasedContent(decoded)
}

const minimaxSkill = (name: string): string => join(homeSkillsDir(MINIMAX)!, name, SKILL_FILE)
const minimaxReplacement = (name: string): string =>
  join(homeSkillsDir(MINIMAX)!, name.replace(/^openspec-/, 'cospec-'), SKILL_FILE)
const prompt = (name: string): string => join(codexHome, 'prompts', name)

describe('A. skills and commands at a released path', () => {
  test('unedited release output is removable, whatever release stamped it', () => {
    plant(cwd, SKILL, SKILL_BYTES)
    plant(cwd, CMD, CMD_BYTES)
    plant(cwd, '.agents/skills/openspec-propose/SKILL.md', stampedAs(SKILL_BYTES, '1.2.0'))
    const c = classify()
    expect(verdictOf(c, SKILL)).toBe('removable')
    expect(verdictOf(c, CMD)).toBe('removable')
    expect(verdictOf(c, '.agents/skills/openspec-propose/SKILL.md')).toBe('removable')
    expect(c.removable.find((l) => l.path === SKILL)).toEqual({
      scope: 'project',
      path: SKILL,
      kind: 'file',
      rule: 'released-file',
    })
  })

  test('a CRLF checkout or a BOM is still unedited', () => {
    plant(cwd, SKILL, SKILL_BYTES.replaceAll('\n', '\r\n'))
    plant(cwd, CMD, `﻿${CMD_BYTES}`)
    const c = classify()
    expect(verdictOf(c, SKILL)).toBe('removable')
    expect(verdictOf(c, CMD)).toBe('removable')
  })

  test('an edit, a whitespace edit or invalid UTF-8 is kept as edited', () => {
    plant(cwd, SKILL, `${SKILL_BYTES}\nMy own note.\n`)
    plant(cwd, CMD, replaceFirstNewline(CMD_BYTES, ' \n'))
    const invalid = '.claude/skills/openspec-propose/SKILL.md'
    const base = Buffer.from(releasedOpsx(invalid))
    plant(cwd, invalid, Buffer.concat([base, Buffer.from([0xff])]))
    const c = classify()
    expect(verdictOf(c, SKILL)).toBe('kept:edited')
    expect(verdictOf(c, CMD)).toBe('kept:edited')
    expect(verdictOf(c, invalid)).toBe('kept:edited')
    expect(c.removable).toEqual([])
  })

  test('release bytes at a path no release wrote are kept as a copy', () => {
    const backup = '.claude/commands/opsx/explore-backup.md'
    const skillCopy = '.claude/skills/openspec-explore-copy/SKILL.md'
    plant(cwd, backup, CMD_BYTES)
    plant(cwd, skillCopy, SKILL_BYTES)
    expect(isReleasedPath(backup) || isReleasedPath(skillCopy)).toBe(false)
    const c = classify()
    expect(verdictOf(c, backup)).toBe('kept:unrecognized-path')
    expect(verdictOf(c, skillCopy)).toBe('kept:unrecognized-path')
  })

  test("a user's own file stays silent, at a released path or not", () => {
    plant(cwd, CMD, '# My explore notes\n')
    plant(cwd, '.claude/commands/opsx/notes.md', '# Notes\n')
    const c = classify()
    expect(listed(c)).toEqual([])
  })

  test("cospec's own file is not a leftover: by its frontmatter, or because this run wrote it", () => {
    const own = `---\nname: explore\nmetadata:\n  author: cospec\n  generatedBy: "1.17.0"\n---\n\n${'`openspec list --json`'}\n`
    plant(cwd, SKILL, own)
    plant(cwd, CMD, CMD_BYTES)
    const c = classify({ emitted: [CMD] })
    expect(listed(c)).toEqual([])
  })

  test('release output today’s provenance misses is found and removable (a 1.0.0 in-project Codex prompt)', () => {
    const path = '.codex/prompts/opsx-new.md'
    const bytes = releasedCodexPrompt()
    expect(isOpsxLeftover(path, bytes)).toBe(false)
    plant(cwd, path, bytes)
    expect(verdictOf(classify(), path)).toBe('removable')
    plant(cwd, path, `${bytes}x`)
    // Edited and provenance-blind: neither removable nor provably OpenSpec's, so not listed.
    expect(verdictOf(classify(), path)).toBe('none')
  })

  test('a pre-opsx command as a release wrote it is removable; edited, kept', () => {
    expect(isPreOpsxCommandPath(PRE_OPSX)).toBe(true)
    plant(cwd, PRE_OPSX, PRE_OPSX_BYTES)
    expect(verdictOf(classify(), PRE_OPSX)).toBe('removable')
    plant(cwd, PRE_OPSX, PRE_OPSX_BYTES.replace('OPENSPEC:END -->', 'OPENSPEC:END -->\nMine.'))
    expect(verdictOf(classify(), PRE_OPSX)).toBe('kept:edited')
  })

  // S22: the binary's forced cleanup removes a `files` match at these names by name alone.
  for (const path of ['.clinerules/openspec-proposal.md', '.qwen/commands/openspec-apply.md']) {
    test(`release bytes without the OpenSpec markers at ${path} are not removable`, () => {
      expect(isReleasedPath(path)).toBe(true)
      expect(isPreOpsxCommandPath(path)).toBe(true)
      expect(released(SKILL_BYTES)).toBe(true)
      expect(SKILL_BYTES.includes('<!-- OPENSPEC:START -->')).toBe(false)
      plant(cwd, path, SKILL_BYTES)
      expect(verdictOf(classify(), path)).toBe('kept:unrecognized-path')
      // Provenance-blind release bytes there: neither removable nor listed.
      plant(cwd, path, releasedCodexPrompt())
      expect(verdictOf(classify(), path)).toBe('none')
      // A real pre-opsx command, markers and all, at the same path: removable.
      plant(cwd, path, corpusFile('.clinerules/workflows/openspec-proposal.md'))
      expect(verdictOf(classify(), path)).toBe('removable')
    })
  }
})

describe('H. released paths no row reads now', () => {
  const moved: [string, string][] = [
    ['.kimi/skills/openspec-explore/SKILL.md', SKILL_BYTES],
    ['.windsurf/skills/openspec-explore/SKILL.md', SKILL_BYTES],
    ['.windsurf/workflows/opsx-explore.md', CMD_BYTES],
    ['.windsurf/commands/opsx/explore.md', CMD_BYTES],
  ]

  test('each is a scan candidate and, as a release wrote it, removable', () => {
    for (const [path, bytes] of moved) {
      expect(isReleasedPath(path)).toBe(true)
      expect(isLeftoverCandidate(path)).toBe(true)
      plant(cwd, path, bytes)
    }
    const c = classify()
    for (const [path] of moved) expect(verdictOf(c, path)).toBe('removable')
  })

  test('edited, each is kept', () => {
    for (const [path, bytes] of moved) plant(cwd, path, `${bytes}Mine.\n`)
    const c = classify()
    for (const [path] of moved) expect(verdictOf(c, path)).toBe('kept:edited')
  })

  test('another file under a newly walked root is not a candidate', () => {
    plant(cwd, '.kimi/notes.md', SKILL_BYTES)
    expect(isLeftoverCandidate('.kimi/notes.md')).toBe(false)
    expect(listed(classify())).toEqual([])
  })
})

// A legacy copy that a link at its legacy-move destination leads to is what the tool reads through
// that link: deleting it would leave the link dangling, so it is kept, whatever its bytes, with
// the link named. Every legacy root, one skill and one command each.
describe.skipIf(!POSIX)('a legacy copy a link on its new path leads to', () => {
  const COPIES = TABLE.flatMap((row) =>
    (row.legacyToolRoots ?? [])
      .filter((legacy) => legacy.root !== row.skillsDir)
      .flatMap((legacy) =>
        legacyMoveFiles(row, legacy.root).filter(
          (f, i, all) => all.findIndex((g) => g.kind === f.kind) === i,
        ),
      ),
  )
  const bytesFor = (from: string): string =>
    from.endsWith(SKILL_FILE) ? SKILL_BYTES : releasedOpsx('.claude/commands/opsx/apply.md')
  const linkBack = (from: string, to: string): void => {
    mkdirSync(dirname(join(cwd, to)), { recursive: true })
    symlinkSync(join(cwd, from), join(cwd, to))
  }

  test('the copies cover every legacy root, a skill and a command where the row has one', () => {
    expect([...new Set(COPIES.map((f) => f.from.split('/')[0]))].toSorted()).toEqual([
      '.agent',
      '.codex',
      '.kimi',
      '.windsurf',
    ])
    expect(COPIES.some((f) => f.kind === 'command')).toBe(true)
  })

  for (const file of COPIES) {
    test(`${file.from}: kept as link-target, edited or not; removable once the link leads elsewhere`, () => {
      const bytes = bytesFor(file.from)
      expect(isReleasedPath(file.from) && released(bytes)).toBe(true)
      plant(cwd, file.from, bytes)
      linkBack(file.from, file.to)
      const keptAs = (c: Classification) => c.kept.find((l) => l.path === file.from)
      expect(keptAs(classify())).toMatchObject({ reason: 'link-target', link: file.to })
      expect(linkLeadingHere(cwd, file.from)).toBe(file.to)
      plant(cwd, file.from, `${bytes}Mine.\n`)
      expect(keptAs(classify())).toMatchObject({ reason: 'link-target', link: file.to })
      // A link to another file, or one that leads nowhere, reads nothing here.
      plant(cwd, file.from, bytes)
      rmSync(join(cwd, file.to))
      plant(cwd, `elsewhere/${basename(file.to)}`, bytes)
      symlinkSync(join(cwd, 'elsewhere', basename(file.to)), join(cwd, file.to))
      expect(verdictOf(classify(), file.from)).toBe('removable')
      rmSync(join(cwd, file.to))
      symlinkSync(join(cwd, 'gone', basename(file.to)), join(cwd, file.to))
      expect(verdictOf(classify(), file.from)).toBe('removable')
      expect(linkLeadingHere(cwd, file.from)).toBeUndefined()
    })
  }

  test("a user's own file a link leads to stays silent", () => {
    const [file] = COPIES
    plant(cwd, file!.from, '# my own notes\n')
    linkBack(file!.from, file!.to)
    expect(verdictOf(classify(), file!.from)).toBe('none')
  })

  test('a hard link at the new path is no link that can dangle: the copy stays removable', () => {
    const file = COPIES.find((f) => f.from.startsWith('.kimi/'))!
    plant(cwd, file.from, SKILL_BYTES)
    mkdirSync(dirname(join(cwd, file.to)), { recursive: true })
    linkSync(join(cwd, file.from), join(cwd, file.to))
    expect(verdictOf(classify(), file.from)).toBe('removable')
  })

  // The link may stand anywhere on the destination's path below and at its tool root: the file
  // itself, its skill or workflows folder, `skills/`, or the tool root. Each prefix of the
  // destination is linked to the same prefix of the copy, so the destination resolves to the copy.
  // Under every such link the copy is kept, and the destination's own name, which the scan reads
  // when the link is a root it walks (the tool root, the shared `.agents/skills`), is kept too: it
  // is the same file.
  const prefixes = (path: string): string[] =>
    path.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'))
  const LINKED = COPIES.flatMap((file) =>
    prefixes(file.to).map((link, i) => ({ ...file, link, target: prefixes(file.from)[i]! })),
  )

  test('the linked prefixes cover the file, its folders and the tool root at every legacy root', () => {
    for (const root of ['.agent', '.codex', '.kimi', '.windsurf']) {
      const depths = LINKED.filter((l) => l.from.startsWith(`${root}/`)).map(
        (l) => l.link.split('/').length,
      )
      expect([root, Math.min(...depths), Math.max(...depths)]).toEqual([root, 1, 4])
    }
  })

  for (const { from, to, link, target } of LINKED) {
    test(`${from}: kept under a link at ${link}, and its new-path name with it`, () => {
      plant(cwd, from, bytesFor(from))
      mkdirSync(dirname(join(cwd, link)), { recursive: true })
      rmSync(join(cwd, link), { recursive: true, force: true })
      symlinkSync(join(cwd, target), join(cwd, link))
      expect(readFileSync(join(cwd, to), 'utf8')).toBe(bytesFor(from))
      const c = classify()
      expect(c.kept.find((l) => l.path === from)).toMatchObject({ reason: 'link-target', link })
      expect(['none', 'kept:link-target']).toContain(verdictOf(c, to))
      const asTo = c.kept.find((l) => l.path === to)
      if (asTo !== undefined) expect(asTo.link).toBe(link)
      expect(linkLeadingHere(cwd, from)).toBe(link)
      expect(linkLeadingHere(cwd, to)).toBe(link)
    })
  }

  test('a tool-root link back lists both names, both kept', () => {
    const file = COPIES.find((f) => f.from.startsWith('.kimi/') && f.kind === 'skill')!
    plant(cwd, file.from, SKILL_BYTES)
    symlinkSync(join(cwd, '.kimi'), join(cwd, '.kimi-code'))
    const c = classify()
    expect([verdictOf(c, file.from), verdictOf(c, file.to)]).toEqual([
      'kept:link-target',
      'kept:link-target',
    ])
    expect(c.removable.filter((l) => l.path.startsWith('.kimi'))).toEqual([])
  })

  test('a folder link that leads to another copy, or nowhere, leaves the copy removable', () => {
    const file = COPIES.find((f) => f.from.startsWith('.windsurf/') && f.kind === 'skill')!
    const folder = dirname(file.to)
    plant(cwd, file.from, SKILL_BYTES)
    plant(cwd, `elsewhere/${basename(file.to)}`, SKILL_BYTES)
    mkdirSync(dirname(join(cwd, folder)), { recursive: true })
    symlinkSync(join(cwd, 'elsewhere'), join(cwd, folder))
    expect(verdictOf(classify(), file.from)).toBe('removable')
    expect(linkLeadingHere(cwd, file.from)).toBeUndefined()
    rmSync(join(cwd, folder))
    symlinkSync(join(cwd, 'gone'), join(cwd, folder))
    expect(verdictOf(classify(), file.from)).toBe('removable')
    expect(linkLeadingHere(cwd, file.from)).toBeUndefined()
  })

  // Where a link on the destination's path leads cannot be told: a loop, at the file or at a
  // folder, or a folder on the way that cannot be searched. The copy is kept as unread, with the
  // refusal or errno naming the destination, never removed, and the run does not fail for it.
  const kimi = (): (typeof COPIES)[number] =>
    COPIES.find((f) => f.from.startsWith('.kimi/') && f.kind === 'skill')!
  for (const at of ['file', 'folder'] as const) {
    test(`a link loop at the destination's ${at}: kept as unread, never removable`, () => {
      const file = kimi()
      plant(cwd, file.from, SKILL_BYTES)
      const loop = at === 'file' ? file.to : dirname(file.to)
      mkdirSync(dirname(join(cwd, loop)), { recursive: true })
      symlinkSync(join(cwd, loop), join(cwd, loop))
      const unreadable: UnreadablePath[] = []
      const c = classify({ unreadable })
      expect(c.kept.find((l) => l.path === file.from)).toMatchObject({
        reason: 'unreadable',
        error: `refused: ${file.to} is, or runs through, a link loop`,
      })
      expect(unreadable).toEqual([])
      expect(c.stopped).toEqual({ project: false, home: false })
      expect(() => linkLeadingHere(cwd, file.from)).toThrow(
        expect.objectContaining({ code: 'ELOOP' }),
      )
    })
  }

  test.skipIf(AS_ROOT)(
    'a folder on the destination path that cannot be searched: kept as unread, never removable',
    () => {
      const file = kimi()
      plant(cwd, file.from, SKILL_BYTES)
      const folder = join(cwd, dirname(dirname(file.to)))
      mkdirSync(folder, { recursive: true })
      chmodSync(folder, 0o000)
      const unreadable: UnreadablePath[] = []
      const c = classify({ unreadable })
      const entry = c.kept.find((l) => l.path === file.from)
      expect(entry).toMatchObject({ reason: 'unreadable' })
      expect(entry?.error).toStartWith('EACCES')
      expect(c.removable.map((l) => l.path)).not.toContain(file.from)
      expect(() => linkLeadingHere(cwd, file.from)).toThrow(
        expect.objectContaining({ code: 'EACCES' }),
      )
    },
  )
})

describe('B. the shared-root marker', () => {
  const AGENTS_SKILLS = releasedOpsxFiles().filter(
    (p) => p.startsWith('.agents/skills/openspec-') && p.endsWith(SKILL_FILE),
  )

  test('every shared-root id and a newline, with no skill beside it, is removable', () => {
    for (const id of SHARED_ROOT_IDS) {
      for (const content of [`${id}\n`, `${id}\r\n`]) {
        plant(cwd, SHARED_ROOT_MARKER, content)
        const c = classify()
        expect(verdictOf(c, SHARED_ROOT_MARKER)).toBe('removable')
        expect(c.removable).toEqual([
          { scope: 'project', path: SHARED_ROOT_MARKER, kind: 'file', rule: 'shared-root-marker' },
        ])
      }
    }
  })

  test("today's one-token shape that is not exactly an id and a newline is kept as edited", () => {
    for (const content of ['notes\n', 'codex', 'codex  \n', 'codex\n\n']) {
      expect(TARGET_MARKER_CONTENT.test(content)).toBe(true)
      plant(cwd, SHARED_ROOT_MARKER, content)
      expect(verdictOf(classify(), SHARED_ROOT_MARKER)).toBe('kept:edited')
    }
  })

  test("anything else in it is the user's: not listed, as today", () => {
    for (const content of ['two words\n', '# notes\ncodex\n', '﻿codex\n']) {
      expect(TARGET_MARKER_CONTENT.test(content)).toBe(false)
      plant(cwd, SHARED_ROOT_MARKER, content)
      expect(verdictOf(classify(), SHARED_ROOT_MARKER)).toBe('none')
    }
  })

  test('it goes with its skills when every one of them is removable', () => {
    plant(cwd, SHARED_ROOT_MARKER, releasedOpsx(SHARED_ROOT_MARKER))
    for (const path of AGENTS_SKILLS) plant(cwd, path, releasedOpsx(path))
    const c = classify()
    expect(verdictOf(c, SHARED_ROOT_MARKER)).toBe('removable')
    for (const path of AGENTS_SKILLS) expect(verdictOf(c, path)).toBe('removable')
  })

  test('a kept leftover skill keeps it, listed as kept with its skills', () => {
    plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
    for (const path of AGENTS_SKILLS) plant(cwd, path, releasedOpsx(path))
    plant(cwd, AGENTS_SKILLS[0]!, `${releasedOpsx(AGENTS_SKILLS[0]!)}Mine.\n`)
    const c = classify()
    expect(verdictOf(c, AGENTS_SKILLS[0]!)).toBe('kept:edited')
    expect(verdictOf(c, SHARED_ROOT_MARKER)).toBe('kept:skills-kept')
  })

  test('a skill that is not a leftover keeps it unlisted, as today', () => {
    plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
    plant(cwd, '.agents/skills/openspec-mine/SKILL.md', '# My own skill\n')
    expect(verdictOf(classify(), SHARED_ROOT_MARKER)).toBe('none')
  })

  test.skipIf(!POSIX)('a skill the scan cannot judge (a link) keeps it, listed as kept', () => {
    plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
    const target = plant(cwd, 'elsewhere/SKILL.md', SKILL_BYTES)
    mkdirSync(join(cwd, '.agents/skills/openspec-explore'), { recursive: true })
    symlinkSync(target, join(cwd, '.agents/skills/openspec-explore', SKILL_FILE))
    expect(verdictOf(classify(), SHARED_ROOT_MARKER)).toBe('kept:skills-kept')
  })

  test.skipIf(!POSIX || AS_ROOT)(
    'a skill folder that cannot be looked into keeps it, listed as kept',
    () => {
      plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
      const folder = join(cwd, '.agents/skills/openspec-explore')
      plant(cwd, '.agents/skills/openspec-explore/SKILL.md', SKILL_BYTES)
      chmodSync(folder, 0o000)
      const c = classify({ unreadable: [] })
      expect(verdictOf(c, SHARED_ROOT_MARKER)).toBe('kept:skills-kept')
    },
  )
})

describe('C. the OpenSpec block of a root config file', () => {
  test('a released block inside user text is removable; the file is a block, never a file', () => {
    plant(cwd, 'CLAUDE.md', `# Mine\n\n${releasedBlock()}\n\nMore of mine.\n`)
    const c = classify()
    expect(c.removable).toEqual([
      { scope: 'project', path: 'CLAUDE.md', kind: 'block', rule: 'config-block' },
    ])
  })

  test('every root config file as 0.23.0 wrote it, LF or CRLF, is removable', () => {
    for (const file of LEGACY_CONFIG_FILES) plant(cwd, file, corpusFile(file))
    expect(classify().removable.map((l) => l.path)).toEqual([...LEGACY_CONFIG_FILES])
    for (const file of LEGACY_CONFIG_FILES) {
      plant(cwd, file, corpusFile(file).replaceAll('\n', '\r\n'))
    }
    expect(classify().removable.map((l) => l.path)).toEqual([...LEGACY_CONFIG_FILES])
  })

  test('an edited block is kept as edited', () => {
    const block = releasedBlock()
    plant(cwd, 'AGENTS.md', block.replace('<!-- OPENSPEC:END -->', 'Mine.\n<!-- OPENSPEC:END -->'))
    expect(verdictOf(classify(), 'AGENTS.md')).toBe('kept:edited')
  })

  test('markers sharing a line with other text are kept, and a file without both is silent', () => {
    plant(cwd, 'CLAUDE.md', 'See <!-- OPENSPEC:START --> and <!-- OPENSPEC:END --> here.\n')
    plant(cwd, 'QWEN.md', '<!-- OPENSPEC:START -->\nonly the start\n')
    const c = classify()
    expect(verdictOf(c, 'CLAUDE.md')).toBe('kept:markers-share-line')
    expect(verdictOf(c, 'QWEN.md')).toBe('none')
  })

  // Stripped in place, a file changes under every hard link it has, and one may sit outside the
  // project, where the real path of the name in it cannot show it.
  test.skipIf(!POSIX)(
    'a released block in a file with a hard link elsewhere is kept as hard-linked',
    () => {
      const outside = plant(home, join(home, 'notes.md'), `# Mine\n\n${releasedBlock()}\n`)
      linkSync(outside, join(cwd, 'CLAUDE.md'))
      expect(verdictOf(classify(), 'CLAUDE.md')).toBe('kept:hard-linked')
    },
  )

  test.skipIf(!POSIX)(
    'names of one file all in the project, a link or a hard link, stay removable',
    () => {
      plant(cwd, 'AGENTS.md', `# Mine\n\n${releasedBlock()}\n`)
      linkSync(join(cwd, 'AGENTS.md'), join(cwd, 'CLAUDE.md'))
      symlinkSync('AGENTS.md', join(cwd, 'QWEN.md'))
      expect(classify().removable.map((l) => l.path)).toEqual(['CLAUDE.md', 'AGENTS.md', 'QWEN.md'])
    },
  )
})

describe('F. openspec/AGENTS.md', () => {
  test('as 0.16.0 or 0.23.0 wrote it, LF or CRLF, it is removable', () => {
    for (const bytes of [
      OPENSPEC_AGENTS_0_16_0,
      OPENSPEC_AGENTS_0_23_0,
      OPENSPEC_AGENTS_0_23_0.replaceAll('\n', '\r\n'),
    ]) {
      plant(cwd, OPENSPEC_AGENTS_FILE, bytes)
      const c = classify()
      expect(c.removable).toEqual([
        { scope: 'project', path: OPENSPEC_AGENTS_FILE, kind: 'file', rule: 'openspec-agents' },
      ])
    }
  })

  test('edited, it is kept; a user file there is silent', () => {
    plant(cwd, OPENSPEC_AGENTS_FILE, `${OPENSPEC_AGENTS_0_23_0}\nMine.\n`)
    expect(verdictOf(classify(), OPENSPEC_AGENTS_FILE)).toBe('kept:edited')
    plant(cwd, OPENSPEC_AGENTS_FILE, '# Agents\n\nOur own instructions.\n')
    expect(verdictOf(classify(), OPENSPEC_AGENTS_FILE)).toBe('none')
  })

  test('release bytes of another file there are not removable: the released opening is required', () => {
    plant(cwd, OPENSPEC_AGENTS_FILE, SKILL_BYTES)
    expect(released(SKILL_BYTES)).toBe(true)
    // Today's provenance accepts it by the skill's frontmatter, so it stays listed, as a copy.
    expect(isOpsxLeftover(OPENSPEC_AGENTS_FILE, SKILL_BYTES)).toBe(true)
    expect(verdictOf(classify(), OPENSPEC_AGENTS_FILE)).toBe('kept:unrecognized-path')
    const target: Leftover = {
      scope: 'project',
      path: OPENSPEC_AGENTS_FILE,
      kind: 'file',
      rule: 'openspec-agents',
    }
    expect(removalProof(target, Buffer.from(SKILL_BYTES), { emitted: new Set() })).toBe(false)
  })
})

describe('D. home skills', () => {
  const NAME = 'openspec-explore'

  test('release output whose cospec replacement this run wrote is removable', () => {
    const path = plant(cwd, minimaxSkill(NAME), SKILL_BYTES)
    const c = classify({ emitted: [minimaxReplacement(NAME)] })
    expect(c.removable).toEqual([
      {
        scope: 'home',
        path,
        kind: 'file',
        rule: 'home-skill',
        row: MINIMAX.id,
        replacement: minimaxReplacement(NAME),
      },
    ])
  })

  test('without the replacement it is kept as not replaced; edited, as edited', () => {
    const path = plant(cwd, minimaxSkill(NAME), SKILL_BYTES)
    expect(verdictOf(classify(), path)).toBe('kept:not-replaced')
    plant(cwd, path, `${SKILL_BYTES}Mine.\n`)
    expect(verdictOf(classify({ emitted: [minimaxReplacement(NAME)] }), path)).toBe('kept:edited')
  })

  test('release bytes under another name are a copy; a user skill is silent', () => {
    const copy = plant(cwd, minimaxSkill('my-explore'), SKILL_BYTES)
    const mine = plant(cwd, minimaxSkill('notes'), '# My skill\n')
    const c = classify({ emitted: [minimaxReplacement(NAME)] })
    expect(verdictOf(c, copy)).toBe('kept:unrecognized-path')
    expect(verdictOf(c, mine)).toBe('none')
  })

  test('a row not read contributes nothing', () => {
    plant(cwd, minimaxSkill(NAME), SKILL_BYTES)
    expect(listed(classify({ homeRows: [CODEX.id] }))).toEqual([])
  })
})

describe('E. Codex global prompts', () => {
  const NAME = 'opsx-new.md'
  const replacement = (): string => globalPromptReplacement(CODEX, NAME)!

  test('release output whose replacement this run wrote is removable', () => {
    const path = plant(cwd, prompt(NAME), releasedCodexPrompt())
    const c = classify({ emitted: [replacement()] })
    expect(c.removable).toEqual([
      {
        scope: 'home',
        path,
        kind: 'file',
        rule: 'codex-prompt',
        row: CODEX.id,
        replacement: replacement(),
      },
    ])
  })

  test('without the replacement it is kept as not replaced', () => {
    const path = plant(cwd, prompt(NAME), releasedCodexPrompt())
    expect(verdictOf(classify(), path)).toBe('kept:not-replaced')
  })

  test('a prompt at one of the twelve names whose bytes no release wrote is kept as edited', () => {
    const edited = plant(cwd, prompt(NAME), `${releasedCodexPrompt()}Mine.\n`)
    const mine = plant(cwd, prompt('opsx-apply.md'), '# My own prompt\n')
    const c = classify({
      emitted: [replacement(), globalPromptReplacement(CODEX, 'opsx-apply.md')!],
    })
    expect(verdictOf(c, edited)).toBe('kept:edited')
    expect(verdictOf(c, mine)).toBe('kept:edited')
    expect(c.removable).toEqual([])
  })

  test('another name, or a row not read, contributes nothing', () => {
    plant(cwd, prompt('my-prompt.md'), releasedCodexPrompt())
    expect(listed(classify())).toEqual([])
    plant(cwd, prompt(NAME), releasedCodexPrompt())
    expect(listed(classify({ homeRows: [MINIMAX.id] }))).toEqual([])
  })

  test.skipIf(!POSIX || AS_ROOT)(
    'one that cannot be read is still listed by its name, kept as unreadable and never judged',
    () => {
      const path = plant(cwd, prompt(NAME), releasedCodexPrompt())
      chmodSync(path, 0o000)
      for (const unreadable of [[], undefined] as (UnreadablePath[] | undefined)[]) {
        const c = classifyLeftovers(cwd, {
          homeRows: HOME_ROWS,
          emitted: new Set([replacement()]),
          env: ENV(),
          unreadable,
        })
        expect(c.removable).toEqual([])
        expect(c.kept).toEqual([
          {
            scope: 'home',
            path,
            kind: 'file',
            rule: 'codex-prompt',
            row: CODEX.id,
            replacement: replacement(),
            reason: 'unreadable',
            error: expect.stringMatching(/^EACCES: permission denied, open /),
          },
        ])
        expect(unreadable ?? []).toEqual([])
      }
    },
  )
})

/** Makes `abs` unreadable (mode 000) and returns it; `afterEach` restores it before removal. */
function lock(abs: string): string {
  chmodSync(abs, 0o000)
  return abs
}

// What the scan cannot read (design U), row = what and where, columns = what it comes out as: a
// read the scan before edit-aware cleanup made too is a listed failure (`failed`), and one it ended
// the run on also stops the removals (`stopped`); a candidate it never read, or found by name
// only, is kept as `unreadable`; anything else it never read is nothing. The scan before
// edit-aware cleanup took a mode 000 file or folder whose real path Bun cannot take (macOS) for
// outside the project, so a few rows differ by platform exactly as that scan did.
describe.skipIf(!POSIX || AS_ROOT)('what the scan cannot read', () => {
  const DARWIN = process.platform === 'darwin'
  const PROMPT = 'opsx-new.md'
  type Stop = 'none' | 'home' | 'both'
  interface Row {
    label: string
    /** Builds the tree; returns the path the outcome names. */
    plant: () => string
    /** A listed failure with this message; or kept as unreadable with it; or nothing. */
    outcome: { failed: RegExp; stops: Stop } | { kept: RegExp; rule: Leftover['rule'] } | 'none'
  }
  const project = (rel: string): string => {
    lock(join(cwd, rel))
    return rel
  }
  const EACCES_OPEN = /^EACCES: permission denied, open /
  const LOOP = /^refused: .* is, or runs through, a link loop$/
  const rows: Row[] = [
    {
      label: 'project · a candidate at a released path the earlier scan never read (.windsurf)',
      plant: () => {
        plant(cwd, '.windsurf/workflows/opsx-apply.md', 'my private notes\n')
        return project('.windsurf/workflows/opsx-apply.md')
      },
      outcome: { kept: EACCES_OPEN, rule: 'released-file' },
    },
    {
      label: 'project · a candidate under a root the earlier scan never walked (.kimi)',
      plant: () => {
        plant(cwd, '.kimi/skills/openspec-explore/SKILL.md', SKILL_BYTES)
        return project('.kimi/skills/openspec-explore/SKILL.md')
      },
      outcome: { kept: EACCES_OPEN, rule: 'released-file' },
    },
    {
      label: 'project · a folder under a root the earlier scan never walked (.kimi)',
      plant: () => {
        plant(cwd, '.kimi/skills/openspec-explore/SKILL.md', SKILL_BYTES)
        return project('.kimi/skills/openspec-explore')
      },
      outcome: 'none',
    },
    {
      label: 'project · a candidate the earlier scan read (.claude)',
      plant: () => {
        plant(cwd, CMD, CMD_BYTES)
        return project(CMD)
      },
      outcome: { failed: EACCES_OPEN, stops: 'both' },
    },
    {
      // A folder a walk cannot list is a listed failure on every platform (unreadable-managed-files
      // design D8); the syscall differs (Linux lists it, macOS cannot take its real path).
      label: 'project · a folder the earlier scan walked',
      plant: () => {
        plant(cwd, CMD, CMD_BYTES)
        return project(dirname(CMD))
      },
      outcome: { failed: /^EACCES: permission denied, [a-z]+ /, stops: 'none' },
    },
    {
      label: 'project · a root config file',
      plant: () => {
        plant(cwd, 'CLAUDE.md', `${releasedBlock()}\n`)
        return project('CLAUDE.md')
      },
      outcome: DARWIN
        ? { kept: EACCES_OPEN, rule: 'config-block' }
        : { failed: EACCES_OPEN, stops: 'none' },
    },
    {
      label: 'project · a root config file that is a link loop',
      plant: () => {
        symlinkSync('CLAUDE.md', join(cwd, 'CLAUDE.md'))
        return 'CLAUDE.md'
      },
      outcome: { failed: LOOP, stops: 'none' },
    },
    {
      label: 'project · a root config file that is a link through a file',
      plant: () => {
        plant(cwd, 'notes', 'a file\n')
        symlinkSync('notes/CLAUDE.md', join(cwd, 'CLAUDE.md'))
        return 'CLAUDE.md'
      },
      outcome: { failed: /^ENOTDIR: not a directory, stat /, stops: 'both' },
    },
    {
      label: 'project · openspec/AGENTS.md',
      plant: () => {
        plant(cwd, OPENSPEC_AGENTS_FILE, OPENSPEC_AGENTS_0_23_0)
        return project(OPENSPEC_AGENTS_FILE)
      },
      outcome: DARWIN
        ? { kept: EACCES_OPEN, rule: 'openspec-agents' }
        : { failed: EACCES_OPEN, stops: 'none' },
    },
    {
      label: 'home · a home skill file under one of upstream’s names',
      plant: () => lock(plant(home, minimaxSkill('openspec-explore'), SKILL_BYTES)),
      outcome: { failed: EACCES_OPEN, stops: 'home' },
    },
    {
      label: 'home · a home skill file under a name of the user’s own',
      plant: () => lock(plant(home, minimaxSkill('my-skill'), SKILL_BYTES)),
      outcome: { failed: EACCES_OPEN, stops: 'home' },
    },
    {
      label: 'home · a home skill folder under one of upstream’s names',
      plant: () => {
        const file = plant(home, minimaxSkill('openspec-explore'), SKILL_BYTES)
        lock(dirname(file))
        return file
      },
      outcome: { kept: /^EACCES: permission denied, lstat /, rule: 'home-skill' },
    },
    {
      label: 'home · a home skill folder under one of upstream’s names that is a link loop',
      plant: () => {
        const dir = dirname(minimaxSkill('openspec-explore'))
        mkdirSync(dirname(dir), { recursive: true })
        symlinkSync(basename(dir), dir)
        return minimaxSkill('openspec-explore')
      },
      outcome: { kept: LOOP, rule: 'home-skill' },
    },
    {
      label: 'home · a folder of cospec’s own skill',
      plant: () => {
        const file = plant(home, minimaxSkill('cospec-explore'), '---\nname: cospec-explore\n---\n')
        lock(dirname(file))
        return file
      },
      outcome: 'none',
    },
    {
      label: 'home · a folder of cospec’s own skill that is a link loop',
      plant: () => {
        const dir = dirname(minimaxSkill('cospec-explore'))
        mkdirSync(dirname(dir), { recursive: true })
        symlinkSync(basename(dir), dir)
        return minimaxSkill('cospec-explore')
      },
      outcome: 'none',
    },
    {
      label: 'home · the home skills dir',
      plant: () => {
        const file = plant(home, minimaxSkill('openspec-explore'), SKILL_BYTES)
        return lock(dirname(dirname(file)))
      },
      outcome: { failed: /^EACCES: permission denied, scandir /, stops: 'home' },
    },
    {
      label: 'home · the home skills dir is a file',
      plant: () => plant(home, homeSkillsDir(MINIMAX)!, 'not a folder\n'),
      outcome: { failed: /^ENOTDIR: not a directory, scandir /, stops: 'home' },
    },
    {
      label: 'home · the home skills dir is a link loop',
      plant: () => {
        const dir = homeSkillsDir(MINIMAX)!
        mkdirSync(dirname(dir), { recursive: true })
        symlinkSync(basename(dir), dir)
        return dir
      },
      outcome: 'none',
    },
    {
      label: 'home · a global prompt',
      plant: () => lock(plant(home, prompt(PROMPT), releasedCodexPrompt())),
      outcome: { kept: EACCES_OPEN, rule: 'codex-prompt' },
    },
    {
      label: 'home · the global prompts dir',
      plant: () => lock(dirname(plant(home, prompt(PROMPT), releasedCodexPrompt()))),
      outcome: 'none',
    },
    {
      label: 'home · the global prompts dir is a link loop',
      plant: () => {
        const dir = dirname(prompt(PROMPT))
        mkdirSync(dirname(dir), { recursive: true })
        symlinkSync(basename(dir), dir)
        return dir
      },
      outcome: 'none',
    },
    {
      label: 'home · the global prompts dir is a file',
      plant: () => plant(home, dirname(prompt(PROMPT)), 'not a folder\n'),
      outcome: 'none',
    },
  ]

  for (const row of rows) {
    test(`${row.label}`, () => {
      // A readable leftover beside it is still classified.
      plant(cwd, SKILL, SKILL_BYTES)
      const path = row.plant()
      const unreadable: UnreadablePath[] = []
      const c = classify({ unreadable })
      expect(verdictOf(c, SKILL)).toBe('removable')
      const others = (list: readonly Leftover[]): string[] =>
        list.map((l) => l.path).filter((p) => p !== SKILL)
      const outcome = row.outcome
      if (outcome === 'none') {
        expect({ unreadable, kept: others(c.kept), stopped: c.stopped }).toEqual({
          unreadable: [],
          kept: [],
          stopped: { project: false, home: false },
        })
        expect(() => classify()).not.toThrow()
      } else if ('failed' in outcome) {
        expect(unreadable).toEqual([{ path, error: expect.stringMatching(outcome.failed) }])
        expect(others([...c.removable, ...c.kept])).toEqual([])
        expect(c.stopped).toEqual({
          project: outcome.stops === 'both',
          home: outcome.stops !== 'none',
        })
        // Without a list it propagates, as the earlier scan's read did.
        expect(() => classify()).toThrow()
      } else {
        expect(unreadable).toEqual([])
        const kept = c.kept.filter((l) => l.path === path)
        expect(kept).toEqual([
          expect.objectContaining({
            path,
            rule: outcome.rule,
            reason: 'unreadable',
            error: expect.stringMatching(outcome.kept),
          }),
        ])
        expect(c.removable.map((l) => l.path)).toEqual([SKILL])
        expect(c.stopped).toEqual({ project: false, home: false })
        // A kept entry is an outcome, not a failure: the same without a list.
        expect(classify().kept.filter((l) => l.path === path)).toEqual(kept)
      }
    })
  }

  test('a removable home skill beside a home read the earlier scan ended on is still removable', () => {
    lock(plant(home, minimaxSkill('my-skill'), SKILL_BYTES))
    const propose = plant(
      home,
      minimaxSkill('openspec-propose'),
      releasedOpsx('.claude/skills/openspec-propose/SKILL.md'),
    )
    const c = classify({ unreadable: [], emitted: [minimaxReplacement('openspec-propose')] })
    // The verdict stands; `stopped` is what keeps `init` from acting on it.
    expect(verdictOf(c, propose)).toBe('removable')
    expect(c.stopped).toEqual({ project: false, home: true })
  })

  test('doctor-side: the home skill probe records, and propagates without a list', () => {
    const file = lock(plant(home, minimaxSkill('openspec-explore'), SKILL_BYTES))
    const reads = scanReads(false)
    expect(homeSkillLeftovers([MINIMAX.id], TABLE, reads)).toEqual([])
    expect(reads.failed.map((u) => u.path)).toEqual([file])
    expect(() => homeSkillLeftovers([MINIMAX.id])).toThrow(/EACCES/)
  })
})

describe('the candidate universe (S18)', () => {
  test('every released path is a scan candidate', () => {
    const paths = [...RELEASED_GENERATED_PATHS, ...PINNED_SUPPLEMENT_PATHS]
    expect(paths.filter((p) => !isLeftoverCandidate(p))).toEqual([])
  })

  test('the scan reaches every released path on disk', () => {
    for (const path of RELEASED_GENERATED_PATHS) plant(cwd, path, 'x\n')
    const scanned = new Set(leftoverScanFiles(cwd).map((f) => f.relpath))
    expect(RELEASED_GENERATED_PATHS.filter((p) => !scanned.has(p))).toEqual([])
  })
})

// --- S21: the floor, over real release trees and their mutations -------------------------------

/** Today's listing at this change's base (680e706), as today's code decides it. */
function todaysListing(): string[] {
  const files = leftoverScanFiles(cwd)
  const hits = files
    .filter((f) => f.relpath !== SHARED_ROOT_MARKER && isOpsxLeftover(f.relpath, f.text))
    .map((f) => f.relpath)
  const marker = files.find((f) => f.relpath === SHARED_ROOT_MARKER)
  if (marker !== undefined && TARGET_MARKER_CONTENT.test(marker.text)) {
    const removed = new Set(hits)
    const skillsLeft = files.some(
      (f) =>
        f.relpath.startsWith('.agents/skills/openspec-') &&
        basename(f.relpath) === SKILL_FILE &&
        !removed.has(f.relpath),
    )
    if (!skillsLeft) hits.push(marker.relpath)
  }
  return [
    ...hits,
    ...findLegacyConfigBlocks(cwd).map((b) => b.relpath),
    ...findGlobalPromptLeftovers(HOME_ROWS, { env: ENV() }).map((p) => p.path),
    ...homeSkillLeftovers(HOME_ROWS).map((p) => p.path),
  ]
}

type Tree = [string, string][]

const corpusTree = (): Tree => corpusFiles().map((p): [string, string] => [p, corpusFile(p)])
const pinnedTree = (): Tree =>
  releasedOpsxFiles().map((p): [string, string] => [p, releasedOpsx(p)])
/** The pinned output copied onto paths earlier releases wrote it at (design §8 tier 2). */
const formerPathsTree = (): Tree => {
  const out: Tree = []
  for (const p of releasedOpsxFiles()) {
    const skill = /^\.claude\/skills\/(openspec-[a-z-]+)\/SKILL\.md$/.exec(p)?.[1]
    const command = /^\.claude\/commands\/opsx\/([a-z-]+)\.md$/.exec(p)?.[1]
    if (skill !== undefined) {
      for (const root of ['.kimi', '.windsurf', '.codex', '.agent']) {
        out.push([`${root}/skills/${skill}/SKILL.md`, releasedOpsx(p)])
      }
    }
    if (command !== undefined) {
      out.push([`.windsurf/workflows/opsx-${command}.md`, releasedOpsx(p)])
      out.push([`.windsurf/commands/opsx/${command}.md`, releasedOpsx(p)])
      out.push([`.opencode/command/opsx-${command}.md`, releasedOpsx(p)])
    }
  }
  out.push(['.codex/prompts/opsx-new.md', releasedCodexPrompt()])
  return out
}
/** Release output at home: Minimax skills and Codex prompts. */
const homeTree = (): Tree => [
  ...releasedOpsxFiles()
    .filter((p) => p.startsWith('.claude/skills/'))
    .map((p): [string, string] => [minimaxSkill(basename(dirname(p))), releasedOpsx(p)]),
  [prompt('opsx-new.md'), releasedCodexPrompt()],
  [prompt('opsx-apply.md'), releasedCodexPrompt()],
]

type Mutation = (text: string) => string | Uint8Array
const MUTATIONS: Record<string, Mutation> = {
  pristine: (t) => t,
  crlf: (t) => t.replaceAll('\n', '\r\n'),
  bom: (t) => `﻿${t}`,
  appended: (t) => `${t}Mine.\n`,
  'trailing blank': (t) => replaceFirstNewline(t, ' \n'),
  truncated: (t) => t.slice(0, -2),
  'invalid utf-8': (t) => Buffer.concat([Buffer.from(t), Buffer.from([0xc3])]),
}
/** Mutations that keep every file unedited release output once normalised. */
const UNEDITED = new Set(['pristine', 'crlf', 'bom'])

describe('the floor and the keys over real release trees (S21)', () => {
  const trees: Record<string, () => Tree> = {
    'the 0.23.0 corpus': corpusTree,
    "the pinned binary's output": pinnedTree,
    'release output at former paths': formerPathsTree,
  }
  for (const [treeName, tree] of Object.entries(trees)) {
    for (const [mutationName, mutate] of Object.entries(MUTATIONS)) {
      test(`${treeName}, ${mutationName}`, () => {
        for (const [path, text] of [...tree(), ...homeTree()]) plant(cwd, path, mutate(text))
        // Half the home replacements were written this run.
        const emitted = [
          minimaxReplacement('openspec-explore'),
          minimaxReplacement('openspec-propose'),
          globalPromptReplacement(CODEX, 'opsx-new.md')!,
        ]
        const c = classify({ emitted })
        const all = listed(c)
        // Partition: nothing is both removable and kept, nothing twice.
        expect(new Set(all).size).toBe(all.length)
        // Floor: everything today's code lists is still listed.
        expect(todaysListing().filter((p) => !all.includes(p))).toEqual([])
        // Removable is the proof, on the bytes on disk, and the proof's keys hold.
        for (const target of c.removable) {
          const abs = target.scope === 'home' ? target.path : join(cwd, target.path)
          const bytes = readFileSync(abs)
          // The marker's proof also needs its skills gone, which classification foresaw.
          const sharedSkillsLeft = target.rule === 'shared-root-marker' ? false : undefined
          expect(removalProof(target, bytes, { emitted: new Set(emitted), sharedSkillsLeft })).toBe(
            true,
          )
          if (target.kind === 'file') expect(released(bytes)).toBe(true)
          if (target.rule === 'released-file') expect(isReleasedPath(target.path)).toBe(true)
        }
        // `judge` and the proof agree on every whole file the scan read.
        for (const f of leftoverScanFiles(cwd)) {
          if (f.relpath === SHARED_ROOT_MARKER) continue
          const target: Leftover = {
            scope: 'project',
            path: f.relpath,
            kind: 'file',
            rule: f.relpath === OPENSPEC_AGENTS_FILE ? 'openspec-agents' : 'released-file',
          }
          const verdict = judge(target, f.bytes, { emitted: new Set(emitted) })
          expect(verdict.leftover && verdict.removable).toBe(
            removalProof(target, f.bytes, { emitted: new Set(emitted) }),
          )
        }
        if (UNEDITED.has(mutationName)) {
          // Unedited release output today's provenance accepts is never called edited.
          const edited = c.kept.filter((l) => l.kind === 'file' && l.reason === 'edited')
          expect(edited.map((l) => l.path)).toEqual([])
        } else {
          // An edit of every file leaves no whole file removable.
          expect(c.removable.filter((l) => l.kind === 'file')).toEqual([])
        }
      })
    }
  }
})
