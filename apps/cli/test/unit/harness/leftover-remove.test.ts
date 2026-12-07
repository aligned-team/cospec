// The one deleter of another tool's files (change edit-aware-leftover-cleanup, design R; S1, S3,
// S4, S5, S16). Each case calls it directly with a target and its rule, never a verdict, and
// checks what it decides from the bytes it reads itself: a key of the rule violated alone keeps
// the file byte-identical; a change between the scan and the delete keeps it; a containment
// refusal is a `failed` entry; a vanished file is `gone`. The errno table is pinned cell by cell
// (`removalErrorOutcome`), and each cell a file system can produce here is also produced for real.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { OPSX_AGENTS_FILE, OPSX_TARGET_MARKER } from '../../../src/commands/init.ts'
import { HARNESS_TABLE, type HarnessAdapter } from '../../../src/harness/adapters.ts'
import {
  type Leftover,
  OPENSPEC_AGENTS_FILE,
  SHARED_ROOT_MARKER,
} from '../../../src/harness/leftover-classify.ts'
import {
  dropLegacyCopy,
  pruneLeftoverDirs,
  removalErrorOutcome,
  type RemovalOutcome,
  type RemovalStage,
  removeLeftover,
  stripReleasedBlock,
  stripReleasedBlocks,
} from '../../../src/harness/leftover-remove.ts'
import { removeMarkerBlock } from '../../../src/harness/legacy-config-blocks.ts'
import { legacyMoveFiles } from '../../../src/harness/legacy-move-files.ts'
import { LinkLoopError, OutsideProjectError } from '../../../src/harness/scan-walk.ts'
import { errnoShape } from '../../fixtures/errno.ts'
import { OPENSPEC_AGENTS_0_23_0 } from '../../fixtures/openspec-released-agents-md.ts'
import {
  corpusFile,
  releasedBlock,
  releasedCodexPrompt,
  releasedOpsx,
  stampedAs,
} from '../../fixtures/released-leftovers.ts'

const AS_ROOT = process.getuid?.() === 0
const POSIX = process.platform !== 'win32'

const CMD = '.claude/commands/opsx/explore.md'
const CMD_BYTES = releasedOpsx(CMD)
const SKILL = '.claude/skills/openspec-explore/SKILL.md'
const SKILL_BYTES = releasedOpsx(SKILL)
const CLINE = '.clinerules/openspec-proposal.md'
const CLINE_BYTES = corpusFile('.clinerules/workflows/openspec-proposal.md')
const AGENTS_BYTES = OPENSPEC_AGENTS_0_23_0
const KIMI_FROM = '.kimi/skills/openspec-explore/SKILL.md'
const KIMI_TO = '.kimi-code/skills/openspec-explore/SKILL.md'

const TABLE: readonly HarnessAdapter[] = HARNESS_TABLE
const MINIMAX = TABLE.find((r) => r.globalSkillsDir !== undefined)!
const CODEX = TABLE.find((r) => r.legacyGlobalPrompts !== undefined)!
const NO_EMITTED: ReadonlySet<string> = new Set()

const temps: string[] = []
function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  temps.push(dir)
  return dir
}

let cwd: string
let home: string
const savedEnv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }

beforeEach(() => {
  cwd = tempDir('cospec-remove-')
  home = tempDir('cospec-remove-home-')
  process.env.HOME = home
  process.env.USERPROFILE = home
})

afterEach(() => {
  process.env.HOME = savedEnv.HOME
  process.env.USERPROFILE = savedEnv.USERPROFILE
  for (const dir of temps.splice(0)) {
    if (process.platform === 'darwin') spawnSync('chflags', ['-R', 'nouchg', dir])
    spawnSync('chmod', ['-R', 'u+rwx', dir])
    rmSync(dir, { recursive: true, force: true })
  }
})

function plant(root: string, rel: string, content: string | Uint8Array): string {
  const abs = join(root, rel)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content)
  return abs
}

const sha = (abs: string): string => createHash('sha256').update(readFileSync(abs)).digest('hex')

const project = (rule: Leftover['rule'], path: string): Leftover => ({
  scope: 'project',
  path,
  kind: rule === 'config-block' ? 'block' : 'file',
  rule,
})

const remove = (
  target: Leftover,
  extra: Partial<Parameters<typeof removeLeftover>[2]> = {},
): RemovalOutcome => removeLeftover(cwd, target, { emitted: NO_EMITTED, ...extra })

const CHANGED: RemovalOutcome = { outcome: 'kept', reason: 'changed-during-run' }
const refused = (rel: string): RemovalOutcome => ({
  outcome: 'failed',
  error: `refused: ${rel} resolves outside the project`,
})

function mkfifo(abs: string): void {
  mkdirSync(dirname(abs), { recursive: true })
  expect(spawnSync('mkfifo', [abs]).status).toBe(0)
}

describe('the literal paths the rules name', () => {
  test('are the ones the scan lists', () => {
    expect(OPENSPEC_AGENTS_FILE).toBe(OPSX_AGENTS_FILE)
    expect(SHARED_ROOT_MARKER).toBe(OPSX_TARGET_MARKER)
  })
})

describe('S1: a project file is deleted only when its fresh bytes prove it unedited release output', () => {
  test('control: a release command at its released path is deleted', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    expect(remove(project('released-file', CMD))).toEqual({ outcome: 'deleted' })
    expect(existsSync(abs)).toBe(false)
  })

  test('a version stamp, CRLF or a BOM is not an edit', () => {
    for (const bytes of [
      stampedAs(SKILL_BYTES, '0.9.9'),
      SKILL_BYTES.replaceAll('\n', '\r\n'),
      `﻿${SKILL_BYTES}`,
    ]) {
      const abs = plant(cwd, SKILL, bytes)
      expect(remove(project('released-file', SKILL))).toEqual({ outcome: 'deleted' })
      expect(existsSync(abs)).toBe(false)
    }
  })

  const keptCases: [string, string, string | Uint8Array][] = [
    ['edited bytes', CMD, `${CMD_BYTES}\nMy own note.\n`],
    ['a trailing blank added', CMD, `${CMD_BYTES} `],
    [
      'release bytes at a path no release wrote',
      '.claude/commands/opsx/explore-backup.md',
      CMD_BYTES,
    ],
    ['arbitrary bytes at a released path', CMD, '# my explore command\n'],
    ['invalid UTF-8', CMD, Buffer.concat([Buffer.from(CMD_BYTES), Buffer.from([0xff, 0xfe])])],
    ['cospec authorship', CMD, CMD_BYTES.replace(/^---\n/, '---\nmetadata:\n  author: cospec\n')],
    ['a markerless release file at a pre-opsx command path', CLINE, SKILL_BYTES],
  ]
  for (const [name, rel, bytes] of keptCases) {
    test(`kept: ${name}`, () => {
      const abs = plant(cwd, rel, bytes)
      const before = sha(abs)
      expect(remove(project('released-file', rel))).toEqual(CHANGED)
      expect(sha(abs)).toBe(before)
    })
  }

  test('control: the same pre-opsx path with its OpenSpec markers is deleted', () => {
    expect(CLINE_BYTES).toContain('<!-- OPENSPEC:START -->')
    const abs = plant(cwd, CLINE, CLINE_BYTES)
    expect(remove(project('released-file', CLINE))).toEqual({ outcome: 'deleted' })
    expect(existsSync(abs)).toBe(false)
  })

  test('kept: a file this run wrote, whatever its bytes', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    expect(remove(project('released-file', CMD), { emitted: new Set([CMD]) })).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
  })

  test.skipIf(!POSIX)('kept: a symlinked leaf, wherever it points, and both ends stay', () => {
    const real = plant(cwd, '.claude/commands/opsx/real.md', CMD_BYTES)
    const outside = plant(tempDir('cospec-remove-out-'), 'explore.md', CMD_BYTES)
    for (const target of [real, outside, join(cwd, CMD), join(cwd, 'missing.md')]) {
      rmSync(join(cwd, CMD), { force: true })
      mkdirSync(dirname(join(cwd, CMD)), { recursive: true })
      symlinkSync(target, join(cwd, CMD))
      expect(remove(project('released-file', CMD))).toEqual(CHANGED)
      expect(lstatSync(join(cwd, CMD)).isSymbolicLink()).toBe(true)
    }
    expect(readFileSync(real, 'utf8')).toBe(CMD_BYTES)
    expect(readFileSync(outside, 'utf8')).toBe(CMD_BYTES)
  })

  test.skipIf(!POSIX)('kept: a FIFO or a directory at the released path', () => {
    mkfifo(join(cwd, CMD))
    expect(remove(project('released-file', CMD))).toEqual(CHANGED)
    expect(lstatSync(join(cwd, CMD)).isFIFO()).toBe(true)
    unlinkSync(join(cwd, CMD))
    mkdirSync(join(cwd, CMD))
    expect(remove(project('released-file', CMD))).toEqual(CHANGED)
    expect(lstatSync(join(cwd, CMD)).isDirectory()).toBe(true)
  })

  test.skipIf(!POSIX)('failed: the file resolves outside the project, which keeps it', () => {
    const outside = tempDir('cospec-remove-out-')
    const abs = plant(outside, 'opsx/explore.md', CMD_BYTES)
    mkdirSync(join(cwd, '.claude/commands'), { recursive: true })
    symlinkSync(join(outside, 'opsx'), join(cwd, '.claude/commands/opsx'))
    expect(remove(project('released-file', CMD))).toEqual(refused(CMD))
    expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
  })

  test('kept: the file sits in a nested checkout', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    writeFileSync(join(cwd, '.claude/.git'), 'gitdir: elsewhere\n')
    expect(remove(project('released-file', CMD))).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
  })

  test('failed: a path that leaves the project by its spelling, or the wrong scope', () => {
    for (const path of [
      '../explore.md',
      '.claude/../../explore.md',
      '/etc/explore.md',
      '',
      './x',
    ]) {
      expect(remove(project('released-file', path))).toEqual(refused(path))
    }
    const abs = plant(cwd, CMD, CMD_BYTES)
    expect(remove({ ...project('released-file', CMD), scope: 'home' })).toEqual(refused(CMD))
    expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
  })
})

describe('S1: openspec/AGENTS.md and the shared-root marker', () => {
  test('openspec/AGENTS.md as a release wrote it is deleted; edited, it is kept', () => {
    const abs = plant(cwd, OPENSPEC_AGENTS_FILE, AGENTS_BYTES)
    expect(remove(project('openspec-agents', OPENSPEC_AGENTS_FILE))).toEqual({ outcome: 'deleted' })
    expect(existsSync(abs)).toBe(false)
    plant(cwd, OPENSPEC_AGENTS_FILE, `${AGENTS_BYTES}\n`)
    expect(remove(project('openspec-agents', OPENSPEC_AGENTS_FILE))).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(`${AGENTS_BYTES}\n`)
  })

  test.skipIf(!POSIX)(
    'openspec/AGENTS.md is kept when openspec/ is a link, even one back inside',
    () => {
      const abs = plant(cwd, 'real-openspec/AGENTS.md', AGENTS_BYTES)
      symlinkSync(join(cwd, 'real-openspec'), join(cwd, 'openspec'))
      expect(remove(project('openspec-agents', OPENSPEC_AGENTS_FILE))).toEqual(CHANGED)
      expect(readFileSync(abs, 'utf8')).toBe(AGENTS_BYTES)
    },
  )

  test('the marker goes once it holds a shared-root id and no openspec skill is left', () => {
    const abs = plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
    expect(remove(project('shared-root-marker', SHARED_ROOT_MARKER))).toEqual({
      outcome: 'deleted',
    })
    expect(existsSync(abs)).toBe(false)
  })

  test.skipIf(!POSIX)(
    'the marker is kept beside an openspec skill folder that is a link loop',
    () => {
      const abs = plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
      const loop = join(cwd, '.agents/skills/openspec-explore')
      symlinkSync(loop, loop)
      expect(remove(project('shared-root-marker', SHARED_ROOT_MARKER))).toEqual(CHANGED)
      expect(readFileSync(abs, 'utf8')).toBe('codex\n')
    },
  )

  test.skipIf(!POSIX || AS_ROOT)(
    'failed: the skills folder beside the marker cannot be listed',
    () => {
      const abs = plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
      chmodSync(dirname(abs), 0o300)
      const result = remove(project('shared-root-marker', SHARED_ROOT_MARKER))
      chmodSync(dirname(abs), 0o755)
      expect(failureShape(result)).toMatchObject({ code: 'EACCES', syscall: 'scandir' })
      expect(readFileSync(abs, 'utf8')).toBe('codex\n')
    },
  )

  test('the marker is kept with any other content', () => {
    for (const content of ['notes\n', 'codex', 'codex \n', 'codex\nzed\n', 'cospec\n']) {
      const abs = plant(cwd, SHARED_ROOT_MARKER, content)
      expect(remove(project('shared-root-marker', SHARED_ROOT_MARKER))).toEqual(CHANGED)
      expect(readFileSync(abs, 'utf8')).toBe(content)
    }
  })

  test('the marker is kept while anything stands at an openspec skill beside it', () => {
    const abs = plant(cwd, SHARED_ROOT_MARKER, 'codex\n')
    plant(cwd, '.agents/skills/openspec-explore/SKILL.md', 'my own skill\n')
    expect(remove(project('shared-root-marker', SHARED_ROOT_MARKER))).toEqual(CHANGED)
    rmSync(join(cwd, '.agents/skills/openspec-explore'), { recursive: true })
    mkdirSync(join(cwd, '.agents/skills/openspec-explore/SKILL.md'), { recursive: true })
    expect(remove(project('shared-root-marker', SHARED_ROOT_MARKER))).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe('codex\n')
    // cospec's own skills never keep it.
    rmSync(join(cwd, '.agents/skills/openspec-explore'), { recursive: true })
    plant(cwd, '.agents/skills/cospec-explore/SKILL.md', 'cospec skill\n')
    expect(remove(project('shared-root-marker', SHARED_ROOT_MARKER))).toEqual({
      outcome: 'deleted',
    })
  })
})

describe('S1: files outside the project', () => {
  const skillsDir = (): string => join(home, MINIMAX.globalSkillsDir!, 'skills')
  const homeSkill = (name = 'openspec-explore'): Leftover => ({
    scope: 'home',
    path: join(skillsDir(), name, 'SKILL.md'),
    kind: 'file',
    rule: 'home-skill',
    row: MINIMAX.id,
  })
  const replacementOf = (name = 'openspec-explore'): string =>
    join(skillsDir(), name.replace(/^openspec-/, 'cospec-'), 'SKILL.md')

  test('a home skill goes once this run emitted its replacement', () => {
    const target = homeSkill()
    plant('/', target.path, SKILL_BYTES)
    expect(remove(target)).toEqual(CHANGED)
    expect(remove(target, { emitted: new Set([replacementOf()]) })).toEqual({ outcome: 'deleted' })
    expect(existsSync(target.path)).toBe(false)
  })

  test('a home skill is kept when edited, or named as no OpenSpec skill is', () => {
    const edited = homeSkill()
    plant('/', edited.path, `${SKILL_BYTES}more\n`)
    expect(remove(edited, { emitted: new Set([replacementOf()]) })).toEqual(CHANGED)
    const odd = homeSkill('openspec-mine')
    plant('/', odd.path, SKILL_BYTES)
    expect(remove(odd, { emitted: new Set([replacementOf('openspec-mine')]) })).toEqual(CHANGED)
    expect(readFileSync(edited.path, 'utf8')).toBe(`${SKILL_BYTES}more\n`)
    expect(readFileSync(odd.path, 'utf8')).toBe(SKILL_BYTES)
  })

  test('failed: a home path that is not where the row keeps its skills', () => {
    for (const path of [
      join(home, 'elsewhere/openspec-explore/SKILL.md'),
      join(skillsDir(), 'cospec-explore/SKILL.md'),
      join(skillsDir(), 'openspec-explore/README.md'),
    ]) {
      plant('/', path, SKILL_BYTES)
      const target = { ...homeSkill(), path }
      expect(remove(target, { emitted: new Set([replacementOf()]) })).toEqual({
        outcome: 'failed',
        error: `refused: ${path} is not an OpenSpec file cospec removes outside this project`,
      })
      expect(readFileSync(path, 'utf8')).toBe(SKILL_BYTES)
    }
    const relative = { ...homeSkill(), path: 'openspec-explore/SKILL.md' }
    expect(remove(relative).outcome).toBe('failed')
    const unknownRow = { ...homeSkill(), row: 'no-such-row' }
    expect(remove(unknownRow).outcome).toBe('failed')
  })

  test.skipIf(!POSIX)('failed: a home skill under a link loop', () => {
    mkdirSync(skillsDir(), { recursive: true })
    symlinkSync(join(skillsDir(), 'openspec-explore'), join(skillsDir(), 'openspec-explore'))
    const target = homeSkill()
    expect(remove(target, { emitted: new Set([replacementOf()]) })).toEqual({
      outcome: 'failed',
      error: new LinkLoopError(target.path).message,
    })
  })

  describe('a Codex global prompt', () => {
    const codexHome = (): string => join(home, 'codex-home')
    const prompt = (name = 'opsx-new.md'): Leftover => ({
      scope: 'home',
      path: join(codexHome(), 'prompts', name),
      kind: 'file',
      rule: 'codex-prompt',
      row: CODEX.id,
    })
    const env = (): NodeJS.ProcessEnv => ({ CODEX_HOME: codexHome() })
    const REPLACEMENT = `${CODEX.skillsDir}/skills/cospec-new-change/SKILL.md`

    test('goes once this run emitted its replacement, and only as a release wrote it', () => {
      const target = prompt()
      plant('/', target.path, releasedCodexPrompt())
      expect(remove(target, { env: env() })).toEqual(CHANGED)
      writeFileSync(target.path, `${releasedCodexPrompt()}\nmine\n`)
      expect(remove(target, { env: env(), emitted: new Set([REPLACEMENT]) })).toEqual(CHANGED)
      writeFileSync(target.path, releasedCodexPrompt())
      expect(remove(target, { env: env(), emitted: new Set([REPLACEMENT]) })).toEqual({
        outcome: 'deleted',
      })
      expect(existsSync(target.path)).toBe(false)
    })

    test('kept: an opsx prompt name that is not one of the twelve', () => {
      const target = prompt('opsx-mine.md')
      plant('/', target.path, releasedCodexPrompt())
      expect(remove(target, { env: env(), emitted: new Set([REPLACEMENT]) })).toEqual(CHANGED)
      expect(readFileSync(target.path, 'utf8')).toBe(releasedCodexPrompt())
    })

    test('failed: a file that is not an opsx prompt, or in another directory', () => {
      for (const target of [
        prompt('notes.md'),
        { ...prompt(), path: join(home, '.codex/prompts/opsx-new.md') },
      ]) {
        plant('/', target.path, releasedCodexPrompt())
        expect(remove(target, { env: env(), emitted: new Set([REPLACEMENT]) }).outcome).toBe(
          'failed',
        )
        expect(readFileSync(target.path, 'utf8')).toBe(releasedCodexPrompt())
      }
    })
  })
})

describe('S3: a hand-built removable record never deletes a file that is not release output', () => {
  const records: [Leftover, string][] = [
    [project('released-file', '.claude/commands/opsx/notes.md'), 'my notes\n'],
    [project('released-file', OPENSPEC_AGENTS_FILE), AGENTS_BYTES],
    [project('openspec-agents', OPENSPEC_AGENTS_FILE), '# My agents file\n'],
    [project('openspec-agents', CMD), CMD_BYTES],
    [project('shared-root-marker', CMD), CMD_BYTES],
    [project('released-file', SHARED_ROOT_MARKER), 'codex\n'],
    [project('config-block', 'CLAUDE.md'), '# My project\n\nNo OpenSpec here.\n'],
    [project('config-block', 'README.md'), corpusFile('CLAUDE.md')],
  ]
  for (const [target, content] of records) {
    test(`${target.rule} at ${target.path}`, () => {
      const abs = plant(cwd, target.path, content)
      const before = sha(abs)
      expect(remove(target).outcome).toBe('kept')
      expect(sha(abs)).toBe(before)
    })
  }
})

describe('S4: a file that changed between the scan and the delete is kept', () => {
  const run = (seams: Parameters<typeof removeLeftover>[2]['seams']) =>
    remove(project('released-file', CMD), { seams })

  test('a byte appended before the read', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    expect(run({ beforeRead: (p) => appendFileSync(p, 'x') })).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(`${CMD_BYTES}x`)
  })

  test('a byte appended in place after the read', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    expect(run({ beforeUnlink: (p) => appendFileSync(p, 'x') })).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(`${CMD_BYTES}x`)
  })

  test('a file with the same bytes renamed over it (an atomic save)', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    const replacement = plant(cwd, 'saved.tmp', CMD_BYTES)
    const ino = lstatSync(replacement).ino
    expect(run({ beforeUnlink: (p) => renameSync(replacement, p) })).toEqual(CHANGED)
    expect(lstatSync(abs).ino).toBe(ino)
    expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
  })

  test.skipIf(!POSIX)('swapped for a link, before the read or before the delete', () => {
    const real = plant(cwd, 'kept.md', CMD_BYTES)
    for (const seam of ['beforeRead', 'beforeUnlink'] as const) {
      const abs = plant(cwd, CMD, CMD_BYTES)
      const swap = (p: string): void => {
        unlinkSync(p)
        symlinkSync(real, p)
      }
      expect(run({ [seam]: swap })).toEqual(CHANGED)
      expect(lstatSync(abs).isSymbolicLink()).toBe(true)
      unlinkSync(abs)
    }
    expect(readFileSync(real, 'utf8')).toBe(CMD_BYTES)
  })

  test.skipIf(!POSIX)('swapped for a FIFO before the read', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    expect(
      run({
        beforeRead: (p) => {
          unlinkSync(p)
          mkfifo(p)
        },
      }),
    ).toEqual(CHANGED)
    expect(lstatSync(abs).isFIFO()).toBe(true)
  })

  test('deleted before the read, or before the delete: gone', () => {
    for (const seam of ['beforeRead', 'beforeUnlink'] as const) {
      plant(cwd, CMD, CMD_BYTES)
      expect(run({ [seam]: (p: string) => unlinkSync(p) })).toEqual({ outcome: 'gone' })
    }
  })

  test('a folder on the path turned into a file before the read: failed, as ENOTDIR', () => {
    plant(cwd, CMD, CMD_BYTES)
    const dir = join(cwd, '.claude/commands/opsx')
    const result = run({
      beforeRead: () => {
        rmSync(dir, { recursive: true })
        writeFileSync(dir, 'a file now\n')
      },
    })
    expect(failureShape(result)).toMatchObject({ code: 'ENOTDIR', syscall: 'open' })
    expect(readFileSync(dir, 'utf8')).toBe('a file now\n')
  })
})

describe('S5: containment is re-checked right before each delete and strip', () => {
  /** Moves the command's folder out of the project and leaves a link to it in its place. */
  const linkFolderOut = (outside: string) => (): void => {
    const dir = join(cwd, '.claude/commands/opsx')
    renameSync(dir, join(outside, 'opsx'))
    symlinkSync(join(outside, 'opsx'), dir)
  }

  for (const seam of ['beforeRead', 'beforeUnlink'] as const) {
    test.skipIf(!POSIX)(`the folder moved out of the project behind a link (${seam})`, () => {
      plant(cwd, CMD, CMD_BYTES)
      const outside = tempDir('cospec-remove-out-')
      const seams = { [seam]: linkFolderOut(outside) }
      expect(remove(project('released-file', CMD), { seams })).toEqual(refused(CMD))
      expect(readFileSync(join(outside, 'opsx/explore.md'), 'utf8')).toBe(CMD_BYTES)
    })
  }

  test.skipIf(!POSIX)('the folder replaced by a link loop before the delete', () => {
    plant(cwd, CMD, CMD_BYTES)
    const dir = join(cwd, '.claude/commands/opsx')
    const parked = join(cwd, 'parked')
    const seams = {
      beforeUnlink: () => {
        renameSync(dir, parked)
        symlinkSync(dir, dir)
      },
    }
    expect(remove(project('released-file', CMD), { seams })).toEqual({
      outcome: 'failed',
      error: new LinkLoopError(CMD).message,
    })
    expect(readFileSync(join(parked, 'explore.md'), 'utf8')).toBe(CMD_BYTES)
  })

  test('the file moved into a nested checkout before the delete', () => {
    const abs = plant(cwd, CMD, CMD_BYTES)
    const seams = { beforeUnlink: () => mkdirSync(join(cwd, '.claude/commands/opsx/.git')) }
    expect(remove(project('released-file', CMD), { seams })).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
  })

  test.skipIf(!POSIX)('a folder link back inside the project is followed, as today', () => {
    const real = plant(cwd, 'real-opsx/explore.md', CMD_BYTES)
    mkdirSync(join(cwd, '.claude/commands'), { recursive: true })
    symlinkSync(join(cwd, 'real-opsx'), join(cwd, '.claude/commands/opsx'))
    expect(remove(project('released-file', CMD))).toEqual({ outcome: 'deleted' })
    expect(existsSync(real)).toBe(false)
    expect(lstatSync(join(cwd, '.claude/commands/opsx')).isSymbolicLink()).toBe(true)
  })

  test.skipIf(!POSIX)('a dangling folder link: gone', () => {
    mkdirSync(join(cwd, '.claude/commands'), { recursive: true })
    symlinkSync(join(cwd, 'nowhere'), join(cwd, '.claude/commands/opsx'))
    expect(remove(project('released-file', CMD))).toEqual({ outcome: 'gone' })
  })

  test.skipIf(!POSIX)(
    'a strip follows a root file linked inside, and refuses one linked out',
    () => {
      const block = `# Mine\n\n${releasedBlock()}\n\nMore of mine.\n`
      const agents = plant(cwd, 'AGENTS.md', block)
      symlinkSync(agents, join(cwd, 'CLAUDE.md'))
      expect(stripReleasedBlock(cwd, 'CLAUDE.md')).toEqual({ outcome: 'deleted' })
      expect(readFileSync(agents, 'utf8')).toBe(removeMarkerBlock(block))
      expect(lstatSync(join(cwd, 'CLAUDE.md')).isSymbolicLink()).toBe(true)

      const outside = plant(tempDir('cospec-remove-out-'), 'QWEN.md', block)
      symlinkSync(outside, join(cwd, 'QWEN.md'))
      expect(stripReleasedBlock(cwd, 'QWEN.md')).toEqual(refused('QWEN.md'))
      expect(readFileSync(outside, 'utf8')).toBe(block)

      symlinkSync(join(cwd, 'CLINE.md'), join(cwd, 'CLINE.md'))
      expect(stripReleasedBlock(cwd, 'CLINE.md')).toEqual({
        outcome: 'failed',
        error: new LinkLoopError('CLINE.md').message,
      })
    },
  )

  test.skipIf(!POSIX)(
    'a strip is refused when the root file is linked out before the write',
    () => {
      const block = `${releasedBlock()}\n`
      plant(cwd, 'CLAUDE.md', block)
      const outside = tempDir('cospec-remove-out-')
      const seams = {
        beforeUnlink: (p: string) => {
          renameSync(p, join(outside, 'CLAUDE.md'))
          symlinkSync(join(outside, 'CLAUDE.md'), p)
        },
      }
      expect(stripReleasedBlock(cwd, 'CLAUDE.md', seams)).toEqual(refused('CLAUDE.md'))
      expect(readFileSync(join(outside, 'CLAUDE.md'), 'utf8')).toBe(block)
    },
  )
})

describe('stripReleasedBlock', () => {
  const USER = '# My project\n\nKeep this.\n'

  test('a released block in user text, LF and CRLF, is stripped as upstream strips it', () => {
    for (const eol of ['\n', '\r\n']) {
      const text = `${USER}\n${releasedBlock()}\n\nAnd this.\n`.replaceAll('\n', eol)
      const abs = plant(cwd, 'AGENTS.md', text)
      const ino = lstatSync(abs).ino
      expect(stripReleasedBlock(cwd, 'AGENTS.md')).toEqual({ outcome: 'deleted' })
      expect(readFileSync(abs, 'utf8')).toBe(removeMarkerBlock(text))
      expect(readFileSync(abs, 'utf8')).toContain('And this.')
      expect(lstatSync(abs).ino).toBe(ino)
    }
  })

  test('a BOM survives the strip', () => {
    const text = `﻿${USER}\n${releasedBlock()}\n`
    const abs = plant(cwd, 'CLAUDE.md', text)
    expect(stripReleasedBlock(cwd, 'CLAUDE.md')).toEqual({ outcome: 'deleted' })
    expect([...readFileSync(abs).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(readFileSync(abs, 'utf8')).toBe(removeMarkerBlock(text))
  })

  test('the whole 0.23.0 CLAUDE.md becomes empty and is not deleted', () => {
    const abs = plant(cwd, 'CLAUDE.md', corpusFile('CLAUDE.md'))
    expect(stripReleasedBlock(cwd, 'CLAUDE.md')).toEqual({ outcome: 'deleted' })
    expect(readFileSync(abs, 'utf8')).toBe(removeMarkerBlock(corpusFile('CLAUDE.md')))
  })

  const keptCases: [string, string, string | Uint8Array][] = [
    [
      'an edited block',
      'CLAUDE.md',
      `${USER}\n${releasedBlock().replace('OpenSpec', 'OpenSpecX')}\n`,
    ],
    [
      'markers sharing a line with text',
      'CLAUDE.md',
      `${USER}See <!-- OPENSPEC:START --> and <!-- OPENSPEC:END --> here.\n`,
    ],
    [
      'invalid UTF-8 outside a released block',
      'CLAUDE.md',
      Buffer.concat([Buffer.from(`${releasedBlock()}\n`), Buffer.from([0xff])]),
    ],
    ['a file that is not a root config file', 'README.md', `${releasedBlock()}\n`],
  ]
  for (const [name, rel, content] of keptCases) {
    test(`kept, byte-identical: ${name}`, () => {
      const abs = plant(cwd, rel, content)
      const before = sha(abs)
      expect(stripReleasedBlock(cwd, rel)).toEqual(CHANGED)
      expect(sha(abs)).toBe(before)
    })
  }

  test('a root file edited in place, or replaced, after the read is left as it now is', () => {
    const text = `${releasedBlock()}\n\n${USER}`
    const abs = plant(cwd, 'CLAUDE.md', text)
    const edit = { beforeUnlink: (p: string) => appendFileSync(p, 'late edit\n') }
    expect(stripReleasedBlock(cwd, 'CLAUDE.md', edit)).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(`${text}late edit\n`)
    writeFileSync(abs, text)
    const replace = {
      beforeUnlink: (p: string) => {
        writeFileSync(`${p}.tmp`, text)
        renameSync(`${p}.tmp`, p)
      },
    }
    expect(stripReleasedBlock(cwd, 'CLAUDE.md', replace)).toEqual(CHANGED)
    expect(readFileSync(abs, 'utf8')).toBe(text)
  })

  test('a root file deleted before the write is gone and not recreated', () => {
    const abs = plant(cwd, 'CLAUDE.md', `${releasedBlock()}\n`)
    expect(stripReleasedBlock(cwd, 'CLAUDE.md', { beforeUnlink: (p) => unlinkSync(p) })).toEqual({
      outcome: 'gone',
    })
    expect(existsSync(abs)).toBe(false)
  })

  test('removeLeftover hands a config-block target to the strip', () => {
    const abs = plant(cwd, 'CLAUDE.md', `${USER}\n${releasedBlock()}\n`)
    expect(remove(project('config-block', 'CLAUDE.md'))).toEqual({ outcome: 'deleted' })
    expect(readFileSync(abs, 'utf8')).toBe(removeMarkerBlock(`${USER}\n${releasedBlock()}\n`))
  })

  // Written in place, a root file changes under every hard link it has; one may sit outside the
  // project, where containment of this name cannot see it.
  test.skipIf(!POSIX)(
    'a root file with a hard link it was not handed is refused, untouched',
    () => {
      const text = `${USER}\n${releasedBlock()}\n`
      const outside = plant(tempDir('cospec-remove-out-'), 'notes.md', text)
      linkSync(outside, join(cwd, 'CLAUDE.md'))
      expect(stripReleasedBlock(cwd, 'CLAUDE.md')).toEqual({
        outcome: 'failed',
        error: 'refused: CLAUDE.md has another hard link, which may be outside the project',
      })
      expect(readFileSync(outside, 'utf8')).toBe(text)
      expect(stripReleasedBlocks(cwd, ['CLAUDE.md']).get('CLAUDE.md')?.outcome).toBe('failed')
      expect(readFileSync(outside, 'utf8')).toBe(text)
    },
  )
})

describe('stripReleasedBlocks: the names of one file share one strip', () => {
  const USER = '# My project\n\nKeep this.\n'
  const TEXT = `${USER}\n${releasedBlock()}\n\nAnd this.\n`
  const DELETED: RemovalOutcome = { outcome: 'deleted' }

  for (const [from, to] of [
    ['CLAUDE.md', 'AGENTS.md'],
    ['AGENTS.md', 'CLAUDE.md'],
  ] as const) {
    test.skipIf(!POSIX)(`${from} -> ${to}: one strip, both names stripped`, () => {
      const abs = plant(cwd, to, TEXT)
      symlinkSync(to, join(cwd, from))
      const out = stripReleasedBlocks(cwd, ['CLAUDE.md', 'AGENTS.md'])
      expect([...out]).toEqual([
        ['CLAUDE.md', DELETED],
        ['AGENTS.md', DELETED],
      ])
      expect(readFileSync(abs, 'utf8')).toBe(removeMarkerBlock(TEXT))
      expect(lstatSync(join(cwd, from)).isSymbolicLink()).toBe(true)
    })
  }

  test.skipIf(!POSIX)(
    'two hard links in the project, both handed: one strip, both stripped',
    () => {
      const abs = plant(cwd, 'AGENTS.md', TEXT)
      linkSync(abs, join(cwd, 'CLAUDE.md'))
      const out = stripReleasedBlocks(cwd, ['CLAUDE.md', 'AGENTS.md'])
      expect([...out.values()]).toEqual([DELETED, DELETED])
      expect(readFileSync(abs, 'utf8')).toBe(removeMarkerBlock(TEXT))
    },
  )

  test.skipIf(!POSIX)('a link to a hard-linked file counts one hard link, not two', () => {
    const outside = plant(tempDir('cospec-remove-out-'), 'notes.md', TEXT)
    const agents = join(cwd, 'AGENTS.md')
    linkSync(outside, agents)
    symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'))
    const out = stripReleasedBlocks(cwd, ['CLAUDE.md', 'AGENTS.md'])
    expect([...out.values()].map((o) => o.outcome)).toEqual(['failed', 'failed'])
    expect(readFileSync(outside, 'utf8')).toBe(TEXT)
  })

  test('distinct files are stripped apart', () => {
    const claude = plant(cwd, 'CLAUDE.md', TEXT)
    const agents = plant(cwd, 'AGENTS.md', `${releasedBlock()}\n`)
    const out = stripReleasedBlocks(cwd, ['CLAUDE.md', 'AGENTS.md', 'QWEN.md'])
    expect([...out]).toEqual([
      ['CLAUDE.md', DELETED],
      ['AGENTS.md', DELETED],
      ['QWEN.md', { outcome: 'gone' }],
    ])
    expect(readFileSync(claude, 'utf8')).toBe(removeMarkerBlock(TEXT))
    expect(readFileSync(agents, 'utf8')).toBe('')
  })
})

describe.skipIf(!POSIX)('a legacy copy a link on its new path leads to', () => {
  const linkBack = (): void => {
    mkdirSync(dirname(join(cwd, KIMI_TO)), { recursive: true })
    symlinkSync(join(cwd, KIMI_FROM), join(cwd, KIMI_TO))
  }

  test('is kept, and the link still leads to it', () => {
    const from = plant(cwd, KIMI_FROM, SKILL_BYTES)
    linkBack()
    expect(remove(project('released-file', KIMI_FROM))).toEqual(CHANGED)
    expect(readFileSync(from, 'utf8')).toBe(SKILL_BYTES)
    expect(readFileSync(join(cwd, KIMI_TO), 'utf8')).toBe(SKILL_BYTES)
  })

  test('is kept when the link appears between the scan and the delete', () => {
    const from = plant(cwd, KIMI_FROM, SKILL_BYTES)
    expect(
      remove(project('released-file', KIMI_FROM), { seams: { beforeUnlink: linkBack } }),
    ).toEqual(CHANGED)
    expect(readFileSync(from, 'utf8')).toBe(SKILL_BYTES)
  })

  test('without the link it is deleted as release output', () => {
    const from = plant(cwd, KIMI_FROM, SKILL_BYTES)
    expect(remove(project('released-file', KIMI_FROM))).toEqual({ outcome: 'deleted' })
    expect(existsSync(from)).toBe(false)
  })

  // A link at a folder on the destination's path, or at its tool root, under every legacy root:
  // the deleter re-proves the classifier's answer right before the unlink, under either name of
  // the file, and keeps it. One skill per legacy root.
  const SKILLS = TABLE.flatMap((row) =>
    (row.legacyToolRoots ?? [])
      .filter((legacy) => legacy.root !== row.skillsDir)
      .flatMap((legacy) => legacyMoveFiles(row, legacy.root).slice(0, 1)),
  )
  const prefixes = (path: string): string[] =>
    path.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'))

  test('one skill under each of the four legacy roots', () => {
    expect(SKILLS.map((f) => f.from.split('/')[0]).toSorted()).toEqual([
      '.agent',
      '.codex',
      '.kimi',
      '.windsurf',
    ])
  })

  for (const file of SKILLS) {
    for (const [i, link] of prefixes(file.to).entries()) {
      const target = prefixes(file.from)[i]!
      test(`${file.from}: kept under a link at ${link}, under both names; the link still resolves`, () => {
        const from = plant(cwd, file.from, SKILL_BYTES)
        mkdirSync(dirname(join(cwd, link)), { recursive: true })
        symlinkSync(join(cwd, target), join(cwd, link))
        expect(remove(project('released-file', file.from))).toEqual(CHANGED)
        // The new-path name is a regular file only when the link is a folder above it.
        if (link !== file.to) expect(remove(project('released-file', file.to))).toEqual(CHANGED)
        expect(readFileSync(from, 'utf8')).toBe(SKILL_BYTES)
        expect(readFileSync(join(cwd, file.to), 'utf8')).toBe(SKILL_BYTES)
      })
    }
  }

  test('a link loop on the destination path keeps the copy; a folder that cannot be searched fails it', () => {
    const from = plant(cwd, KIMI_FROM, SKILL_BYTES)
    const folder = dirname(KIMI_TO)
    mkdirSync(dirname(join(cwd, folder)), { recursive: true })
    symlinkSync(join(cwd, folder), join(cwd, folder))
    expect(remove(project('released-file', KIMI_FROM))).toEqual(CHANGED)
    expect(readFileSync(from, 'utf8')).toBe(SKILL_BYTES)
    if (AS_ROOT) return
    rmSync(join(cwd, folder))
    const skills = join(cwd, dirname(folder))
    chmodSync(skills, 0o000)
    const result = remove(project('released-file', KIMI_FROM))
    chmodSync(skills, 0o755)
    expect(result).toMatchObject({ outcome: 'failed' })
    expect((result as { error: string }).error).toStartWith('EACCES')
    expect(readFileSync(from, 'utf8')).toBe(SKILL_BYTES)
  })
})

describe('dropLegacyCopy', () => {
  test('a byte-equal legacy copy, or the same skill stamped by another release, is deleted', () => {
    for (const legacy of [SKILL_BYTES, stampedAs(SKILL_BYTES, '1.0.0')]) {
      const from = plant(cwd, KIMI_FROM, legacy)
      const to = plant(cwd, KIMI_TO, SKILL_BYTES)
      expect(dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO)).toEqual({ outcome: 'deleted' })
      expect(existsSync(from)).toBe(false)
      expect(readFileSync(to, 'utf8')).toBe(SKILL_BYTES)
    }
  })

  test('a copy that differs, or sits at a path no release wrote, is kept', () => {
    const from = plant(cwd, KIMI_FROM, `${SKILL_BYTES}mine\n`)
    plant(cwd, KIMI_TO, SKILL_BYTES)
    expect(dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO)).toEqual(CHANGED)
    expect(readFileSync(from, 'utf8')).toBe(`${SKILL_BYTES}mine\n`)
    const odd = plant(cwd, '.kimi/skills/mine/SKILL.md', SKILL_BYTES)
    expect(dropLegacyCopy(cwd, '.kimi/skills/mine/SKILL.md', KIMI_TO)).toEqual(CHANGED)
    expect(readFileSync(odd, 'utf8')).toBe(SKILL_BYTES)
  })

  test('kept when the copy that stays is missing, a link, or goes before the delete', () => {
    const from = plant(cwd, KIMI_FROM, SKILL_BYTES)
    expect(dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO)).toEqual(CHANGED)
    if (POSIX) {
      const real = plant(cwd, 'elsewhere/SKILL.md', SKILL_BYTES)
      mkdirSync(dirname(join(cwd, KIMI_TO)), { recursive: true })
      symlinkSync(real, join(cwd, KIMI_TO))
      expect(dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO)).toEqual(CHANGED)
      unlinkSync(join(cwd, KIMI_TO))
    }
    plant(cwd, KIMI_TO, SKILL_BYTES)
    expect(
      dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO, {
        beforeUnlink: () => unlinkSync(join(cwd, KIMI_TO)),
      }),
    ).toEqual(CHANGED)
    plant(cwd, KIMI_TO, SKILL_BYTES)
    const edit = { beforeUnlink: () => appendFileSync(join(cwd, KIMI_TO), 'mine\n') }
    expect(dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO, edit)).toEqual(CHANGED)
    expect(readFileSync(from, 'utf8')).toBe(SKILL_BYTES)
  })

  test.skipIf(!POSIX)('kept when both names reach one file through a folder link', () => {
    const only = plant(cwd, '.kimi-code/skills/openspec-explore/SKILL.md', SKILL_BYTES)
    symlinkSync(join(cwd, '.kimi-code'), join(cwd, '.kimi'))
    expect(dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO)).toEqual(CHANGED)
    expect(readFileSync(only, 'utf8')).toBe(SKILL_BYTES)
  })

  test.skipIf(!POSIX)('failed when either copy resolves outside the project', () => {
    const outside = tempDir('cospec-remove-out-')
    plant(outside, 'skills/openspec-explore/SKILL.md', SKILL_BYTES)
    symlinkSync(outside, join(cwd, '.kimi'))
    plant(cwd, KIMI_TO, SKILL_BYTES)
    expect(dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO)).toEqual(refused(KIMI_FROM))
    expect(readFileSync(join(outside, 'skills/openspec-explore/SKILL.md'), 'utf8')).toBe(
      SKILL_BYTES,
    )
  })

  test.skipIf(!POSIX || AS_ROOT)('failed when the copy that stays cannot be read', () => {
    const from = plant(cwd, KIMI_FROM, SKILL_BYTES)
    const to = plant(cwd, KIMI_TO, SKILL_BYTES)
    chmodSync(to, 0)
    const result = dropLegacyCopy(cwd, KIMI_FROM, KIMI_TO)
    expect(result.outcome).toBe('failed')
    if (result.outcome === 'failed') {
      expect(errnoShape(result.error)).toMatchObject({ code: 'EACCES', syscall: 'open', path: to })
    }
    expect(readFileSync(from, 'utf8')).toBe(SKILL_BYTES)
  })
})

const errno = (code: string, syscall = 'open'): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: test, ${syscall} '/p/x'`), { code, syscall, path: '/p/x' })
const failedWith = (code: string, syscall = 'open'): RemovalOutcome => ({
  outcome: 'failed',
  error: `${code}: test, ${syscall} '/p/x'`,
})

/** The errno shape of a `failed` outcome's message. */
function failureShape(result: RemovalOutcome) {
  expect(result.outcome).toBe('failed')
  return result.outcome === 'failed' ? errnoShape(result.error) : undefined
}

const deleted = (...paths: string[]) => paths.map((path) => ({ scope: 'project' as const, path }))

describe('the errno table', () => {
  const STAGES: RemovalStage[] = ['locate', 'open', 'read', 'recheck', 'unlink', 'write']
  const LOOP: RemovalOutcome = { outcome: 'failed', error: new LinkLoopError('x').message }
  const GONE: RemovalOutcome = { outcome: 'gone' }

  // Expected outcome per errno, stage by stage in the order of STAGES.
  const ERRNO_TABLE: [string, (RemovalOutcome | 'throws')[]][] = [
    ['ENOENT', [GONE, GONE, GONE, GONE, GONE, GONE]],
    ['ENOTDIR', Array(6).fill(failedWith('ENOTDIR'))],
    ['ELOOP', [LOOP, CHANGED, CHANGED, CHANGED, CHANGED, CHANGED]],
    ['ENXIO', ['throws', CHANGED, 'throws', 'throws', 'throws', 'throws']],
    ['EOPNOTSUPP', ['throws', CHANGED, 'throws', 'throws', 'throws', 'throws']],
    ['EACCES', Array(6).fill(failedWith('EACCES'))],
    ['EPERM', Array(6).fill(failedWith('EPERM'))],
    ['EROFS', Array(6).fill(failedWith('EROFS'))],
    ['EISDIR', Array(6).fill(failedWith('EISDIR'))],
    ['EEXIST', Array(6).fill('throws')],
    ['EIO', Array(6).fill('throws')],
    ['EBUSY', Array(6).fill('throws')],
    ['EMFILE', Array(6).fill('throws')],
  ]
  for (const [code, row] of ERRNO_TABLE) {
    for (const [i, stage] of STAGES.entries()) {
      const expected = row[i]!
      test(`${code} at ${stage}: ${expected === 'throws' ? 'propagates' : expected.outcome}`, () => {
        const error = errno(code)
        if (expected === 'throws') {
          expect(() => removalErrorOutcome(stage, error, 'x')).toThrow(error)
        } else {
          expect(removalErrorOutcome(stage, error, 'x')).toEqual(expected)
        }
      })
    }
  }

  test('a containment refusal is failed at every stage; a non-errno error propagates', () => {
    for (const stage of STAGES) {
      expect(removalErrorOutcome(stage, new OutsideProjectError('a/b'), 'x')).toEqual(
        refused('a/b'),
      )
      expect(removalErrorOutcome(stage, new LinkLoopError('a/b'), 'x')).toEqual({
        outcome: 'failed',
        error: new LinkLoopError('a/b').message,
      })
      const plain = new Error('boom')
      expect(() => removalErrorOutcome(stage, plain, 'x')).toThrow(plain)
      const syscallLess = Object.assign(new Error('EACCES'), { code: 'EACCES' })
      expect(() => removalErrorOutcome(stage, syscallLess, 'x')).toThrow(syscallLess)
    }
  })

  describe.skipIf(!POSIX || AS_ROOT)('cells the file system produces', () => {
    const run = (): RemovalOutcome => remove(project('released-file', CMD))
    const shape = failureShape

    test('EACCES locating: a folder on the path cannot be searched', () => {
      plant(cwd, CMD, CMD_BYTES)
      chmodSync(join(cwd, '.claude/commands'), 0o600)
      expect(shape(run())).toMatchObject({ code: 'EACCES', syscall: 'lstat' })
      chmodSync(join(cwd, '.claude/commands'), 0o755)
      expect(readFileSync(join(cwd, CMD), 'utf8')).toBe(CMD_BYTES)
    })

    test('EACCES opening: the file cannot be read', () => {
      const abs = plant(cwd, CMD, CMD_BYTES)
      chmodSync(abs, 0)
      expect(shape(run())).toMatchObject({ code: 'EACCES', syscall: 'open', path: abs })
      chmodSync(abs, 0o644)
      expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
    })

    test('EACCES unlinking: the folder is read-only', () => {
      const abs = plant(cwd, CMD, CMD_BYTES)
      chmodSync(dirname(abs), 0o555)
      expect(shape(run())).toMatchObject({ code: 'EACCES', syscall: 'unlink', path: abs })
      chmodSync(dirname(abs), 0o755)
      expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
    })

    test.skipIf(process.platform !== 'darwin')('EPERM unlinking: the file is immutable', () => {
      const abs = plant(cwd, CMD, CMD_BYTES)
      expect(spawnSync('chflags', ['uchg', abs]).status).toBe(0)
      expect(shape(run())).toMatchObject({ code: 'EPERM', syscall: 'unlink', path: abs })
      spawnSync('chflags', ['nouchg', abs])
      expect(readFileSync(abs, 'utf8')).toBe(CMD_BYTES)
    })

    test('ENOTDIR locating: a folder on the path is a file', () => {
      plant(cwd, '.claude/commands/opsx', 'a file\n')
      expect(shape(run())).toMatchObject({ code: 'ENOTDIR', syscall: 'lstat' })
      expect(readFileSync(join(cwd, '.claude/commands/opsx'), 'utf8')).toBe('a file\n')
    })

    test('ELOOP locating: a folder on the path is a link loop', () => {
      mkdirSync(join(cwd, '.claude/commands'), { recursive: true })
      symlinkSync(join(cwd, '.claude/commands/opsx'), join(cwd, '.claude/commands/opsx'))
      expect(run()).toEqual({ outcome: 'failed', error: new LinkLoopError(CMD).message })
    })

    test('EACCES writing a strip: the root file is read-only, and stays as it was', () => {
      const text = `${releasedBlock()}\n\n# Mine\n`
      const abs = plant(cwd, 'CLAUDE.md', text)
      chmodSync(abs, 0o444)
      const result = stripReleasedBlock(cwd, 'CLAUDE.md')
      expect(shape(result)).toMatchObject({ code: 'EACCES', syscall: 'open', path: abs })
      expect(readFileSync(abs, 'utf8')).toBe(text)
    })
  })
})

describe('S16: pruning removes empty folders only, never their contents', () => {
  test('the emptied folder of a deleted file goes; a folder still holding something stays', () => {
    plant(cwd, CMD, CMD_BYTES)
    plant(cwd, '.claude/commands/cospec/explore.md', 'cospec\n')
    expect(remove(project('released-file', CMD))).toEqual({ outcome: 'deleted' })
    expect(pruneLeftoverDirs(cwd, deleted(CMD))).toEqual([])
    expect(existsSync(join(cwd, '.claude/commands/opsx'))).toBe(false)
    expect(existsSync(join(cwd, '.claude/commands/cospec/explore.md'))).toBe(true)
  })

  test('a file created after the last delete survives, and so does its folder', () => {
    plant(cwd, CMD, CMD_BYTES)
    expect(remove(project('released-file', CMD))).toEqual({ outcome: 'deleted' })
    plant(cwd, '.claude/commands/opsx/new.md', 'mine\n')
    expect(pruneLeftoverDirs(cwd, deleted(CMD))).toEqual([])
    expect(readFileSync(join(cwd, '.claude/commands/opsx/new.md'), 'utf8')).toBe('mine\n')
  })

  test('a file created right before the folder is removed survives', () => {
    mkdirSync(join(cwd, '.claude/commands/opsx'), { recursive: true })
    const seams = { beforeRmdir: (dir: string) => writeFileSync(join(dir, 'late.md'), 'late\n') }
    expect(pruneLeftoverDirs(cwd, deleted(CMD), { seams })).toEqual([])
    expect(readFileSync(join(cwd, '.claude/commands/opsx/late.md'), 'utf8')).toBe('late\n')
  })

  test('never openspec/, the project root, a folder link or a nested checkout', () => {
    mkdirSync(join(cwd, 'openspec'))
    mkdirSync(join(cwd, 'empty-real'))
    mkdirSync(join(cwd, '.claude/commands'), { recursive: true })
    if (POSIX) symlinkSync(join(cwd, 'empty-real'), join(cwd, '.claude/commands/opsx'))
    mkdirSync(join(cwd, '.cursor/commands/nested/.git'), { recursive: true })
    const removed = deleted(
      OPENSPEC_AGENTS_FILE,
      'CLAUDE.md',
      CMD,
      '.cursor/commands/nested/.git/x.md',
      '.cursor/commands/nested/x.md',
    )
    expect(pruneLeftoverDirs(cwd, removed)).toEqual([])
    expect(existsSync(join(cwd, 'openspec'))).toBe(true)
    expect(existsSync(cwd)).toBe(true)
    expect(existsSync(join(cwd, 'empty-real'))).toBe(true)
    if (POSIX) expect(lstatSync(join(cwd, '.claude/commands/opsx')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(cwd, '.cursor/commands/nested/.git'))).toBe(true)
  })

  // A folder a kept link leads to, or one that holds what it leads to, stays even when this run
  // emptied it: removing it would leave the link dangling. A link that leads nowhere guards nothing.
  test.skipIf(!POSIX)('never a folder a kept link resolves to, or one holding its target', () => {
    const skill = dirname(KIMI_FROM)
    mkdirSync(join(cwd, skill), { recursive: true })
    mkdirSync(join(cwd, '.kimi-code/skills'), { recursive: true })
    const link = '.kimi-code/skills/openspec-explore'
    symlinkSync(join(cwd, skill), join(cwd, link))
    const legacyCopies = new Set([KIMI_FROM])
    expect(pruneLeftoverDirs(cwd, deleted(KIMI_FROM), { legacyCopies, keptLinks: [link] })).toEqual(
      [],
    )
    expect(lstatSync(join(cwd, skill)).isDirectory()).toBe(true)
    expect(existsSync(join(cwd, link))).toBe(true)
    // A tool-root link guards the legacy root it leads to.
    rmSync(join(cwd, '.kimi-code'), { recursive: true })
    symlinkSync(join(cwd, '.kimi'), join(cwd, '.kimi-code'))
    expect(
      pruneLeftoverDirs(cwd, deleted(KIMI_FROM), { legacyCopies, keptLinks: ['.kimi-code'] }),
    ).toEqual([])
    expect(existsSync(join(cwd, '.kimi'))).toBe(true)
    expect(existsSync(join(cwd, skill))).toBe(false)
    // Without a kept link the emptied folders go, as before.
    rmSync(join(cwd, '.kimi-code'))
    symlinkSync(join(cwd, 'gone'), join(cwd, '.kimi-code'))
    mkdirSync(join(cwd, skill), { recursive: true })
    expect(
      pruneLeftoverDirs(cwd, deleted(KIMI_FROM), { legacyCopies, keptLinks: ['.kimi-code'] }),
    ).toEqual([])
    expect(existsSync(join(cwd, '.kimi'))).toBe(false)
  })

  test('a legacy tool root goes once a copy its move kept is deleted and leaves it empty', () => {
    const legacyCopies = new Set([KIMI_FROM])
    plant(cwd, KIMI_FROM, SKILL_BYTES)
    rmSync(join(cwd, KIMI_FROM))
    expect(pruneLeftoverDirs(cwd, deleted(KIMI_FROM), { legacyCopies })).toEqual([])
    expect(existsSync(join(cwd, '.kimi'))).toBe(false)
    plant(cwd, '.kimi/notes.md', 'mine\n')
    mkdirSync(join(cwd, '.kimi/skills/openspec-explore'), { recursive: true })
    expect(pruneLeftoverDirs(cwd, deleted(KIMI_FROM), { legacyCopies })).toEqual([])
    expect(existsSync(join(cwd, '.kimi/skills'))).toBe(false)
    expect(readFileSync(join(cwd, '.kimi/notes.md'), 'utf8')).toBe('mine\n')
  })

  // The pinned binary's cleanup leaves an emptied `.windsurf/` (and its emptied `workflows/`) in
  // place after deleting the pre-opsx commands under it, and cospec before edit-aware cleanup
  // removed only each deleted file's own folder: a legacy tool root goes only after a copy its
  // move kept, as the move itself settles it (design R4).
  const LEGACY_ROOTS = TABLE.flatMap((row) =>
    (row.legacyToolRoots ?? [])
      .filter((legacy) => legacy.root !== row.skillsDir)
      .map((legacy) => ({ row, root: legacy.root })),
  )

  test('the legacy roots are the four the table names', () => {
    expect(LEGACY_ROOTS.map((l) => l.root).toSorted()).toEqual([
      '.agent',
      '.codex',
      '.kimi',
      '.windsurf',
    ])
  })

  for (const { row, root } of LEGACY_ROOTS) {
    for (const file of legacyMoveFiles(row, root).filter(
      (f, i, all) => all.findIndex((g) => g.kind === f.kind) === i,
    )) {
      test(`${root}: deleting ${file.from} prunes the root only when its move kept that copy`, () => {
        for (const kept of [false, true]) {
          plant(cwd, file.from, SKILL_BYTES)
          rmSync(join(cwd, file.from))
          const legacyCopies = new Set(kept ? [file.from] : [])
          expect(pruneLeftoverDirs(cwd, deleted(file.from), { legacyCopies })).toEqual([])
          // The deleted file's own folder goes either way.
          expect([kept, existsSync(join(cwd, dirname(file.from)))]).toEqual([kept, false])
          expect([kept, existsSync(join(cwd, root))]).toEqual([kept, !kept])
          rmSync(join(cwd, root), { recursive: true, force: true })
        }
      })
    }
  }

  test('a pre-opsx command deleted under .windsurf leaves .windsurf, as the binary does', () => {
    const rel = '.windsurf/workflows/openspec-archive.md'
    plant(cwd, rel, CLINE_BYTES)
    rmSync(join(cwd, rel))
    expect(pruneLeftoverDirs(cwd, deleted(rel), { legacyCopies: new Set() })).toEqual([])
    expect(existsSync(join(cwd, '.windsurf/workflows'))).toBe(false)
    expect(lstatSync(join(cwd, '.windsurf')).isDirectory()).toBe(true)
  })

  test('an empty legacy command folder goes, as the binary settles it', () => {
    mkdirSync(join(cwd, '.claude/commands/openspec'), { recursive: true })
    expect(pruneLeftoverDirs(cwd, [])).toEqual([])
    expect(existsSync(join(cwd, '.claude/commands/openspec'))).toBe(false)
    expect(existsSync(join(cwd, '.claude/commands'))).toBe(true)
  })

  test('with commandDirs off, an empty legacy command folder is left alone', () => {
    mkdirSync(join(cwd, '.claude/commands/openspec'), { recursive: true })
    expect(pruneLeftoverDirs(cwd, [], { commandDirs: false })).toEqual([])
    expect(existsSync(join(cwd, '.claude/commands/openspec'))).toBe(true)
    // A deleted file's own emptied folder still goes: the option names only the row folders.
    mkdirSync(join(cwd, '.claude/commands/opsx'), { recursive: true })
    expect(pruneLeftoverDirs(cwd, deleted(CMD), { commandDirs: false })).toEqual([])
    expect(existsSync(join(cwd, '.claude/commands/opsx'))).toBe(false)
  })

  test('outside the project only the openspec-* folder of a deleted home skill goes', () => {
    const skills = join(home, MINIMAX.globalSkillsDir!, 'skills')
    mkdirSync(join(skills, 'openspec-explore'), { recursive: true })
    mkdirSync(join(skills, 'mine'), { recursive: true })
    mkdirSync(join(home, 'elsewhere/openspec-explore'), { recursive: true })
    const removed = [
      join(skills, 'openspec-explore/SKILL.md'),
      join(skills, 'mine/SKILL.md'),
      join(home, 'elsewhere/openspec-explore/SKILL.md'),
    ].map((path) => ({ scope: 'home' as const, path }))
    expect(pruneLeftoverDirs(cwd, removed)).toEqual([])
    expect(existsSync(join(skills, 'openspec-explore'))).toBe(false)
    expect(existsSync(skills)).toBe(true)
    expect(existsSync(join(skills, 'mine'))).toBe(true)
    expect(existsSync(join(home, 'elsewhere/openspec-explore'))).toBe(true)
  })

  test.skipIf(!POSIX || AS_ROOT)('a folder that cannot be removed is a failure, and stays', () => {
    mkdirSync(join(cwd, '.claude/commands/opsx'), { recursive: true })
    chmodSync(join(cwd, '.claude/commands'), 0o555)
    const failures = pruneLeftoverDirs(cwd, deleted(CMD))
    chmodSync(join(cwd, '.claude/commands'), 0o755)
    expect(failures.map((f) => f.path)).toEqual(['.claude/commands/opsx'])
    expect(errnoShape(failures[0]!.error)).toMatchObject({ code: 'EACCES', syscall: 'rmdir' })
    expect(existsSync(join(cwd, '.claude/commands/opsx'))).toBe(true)
  })
})
