// An edited header of a generated skill or command is an edit, as an edited body is (issue #145):
// kept, reported, the new text offered beside it, left in place by every removal, and replaced by
// `--force` only. A `.cospec-new` side file is replaced only when cospec wrote its text.

import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { cleanupAll } from '../fixtures/support.ts'
import {
  type Project,
  project,
  run,
  runJson,
  setDelivery,
  write,
} from './harness-safety-support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const TIMEOUT = 120_000

const SKILL = '.claude/skills/cospec-propose/SKILL.md'
const OTHER_SKILL = '.claude/skills/cospec-new-change/SKILL.md'
const COMMAND = '.claude/commands/cospec/propose.md'
const OTHER_COMMAND = '.claude/commands/cospec/new.md'
const AGENT = '.github/agents/cospec.agent.md'
const SCHEMA = 'openspec/schemas/feat/schema.yaml'
const TOML_COMMAND = '.gemini/commands/cospec/propose.toml'
const MANIFEST = 'openspec/.cospec-manifest.json'

// Headers as the published releases wrote them, with the stamp and the hash blanked. 0.6.0, 0.7.0
// and 0.7.1 wrote the same ones.
const PROPOSE_SKILL_0_7_1 = `name: cospec-propose
description: Propose a new change and generate every artifact its type requires, in one guided pass.
license: MIT
compatibility: Requires the cospec CLI (@aligned-team/cospec).
metadata:
  author: cospec
  generatedBy: <v>
  contentHash: <h>
`
const PROPOSE_COMMAND_0_7_1 = `name: "COSPEC: Propose"
description: Propose a new change and generate every artifact its type requires, in one guided pass.
category: Workflow
tags:
  - cospec
  - workflow
metadata:
  author: cospec
  generatedBy: <v>
  contentHash: <h>
`
const NEW_SKILL_0_6_0 = `name: cospec-new-change
description: Scaffold a new change and show its typed artifact plan, then stop before authoring anything.
license: MIT
compatibility: Requires the cospec CLI (@aligned-team/cospec).
metadata:
  author: cospec
  generatedBy: <v>
  contentHash: <h>
`

const sha256 = (text: string): string => `sha256:${createHash('sha256').update(text).digest('hex')}`

/** A whole file as `version` wrote it: a released header over a body its hash matches. */
function released(header: string, version: string, body: string): string {
  const filled = header.replace('<v>', `cospec@${version}`).replace('<h>', sha256(body))
  return `---\n${filled}---\n${body}`
}

/** The header of a generated file, with the stamp and the hash blanked. */
function headerOf(text: string): string {
  const header = /^---\n([\s\S]*?\n)---\n/.exec(text)![1]!
  return header.replace(/(generatedBy: ).*/, '$1<v>').replace(/(contentHash: ).*/, '$1<h>')
}

const read = (p: Project, rel: string): string => readFileSync(join(p.dir, rel), 'utf8')
const has = (p: Project, rel: string): boolean => existsSync(join(p.dir, rel))
const side = (rel: string): string => `${rel}.cospec-new`

async function init(p: Project, harness: string, ...flags: string[]): Promise<void> {
  const result = await run(p, ['init', '--harness', harness, '--no-gate', ...flags])
  expect(result.exitCode).toBe(0)
}

/** Change `rel` with `change`, which must change something; returns the new text. */
function edit(p: Project, rel: string, change: (text: string) => string): string {
  const before = read(p, rel)
  const after = change(before)
  expect(after).not.toBe(before)
  write(p.dir, rel, after)
  return after
}

const ownDescription = (text: string): string =>
  text.replace(/^description: .*$/m, 'description: Our own wording.')

interface FileResult {
  path: string
  outcome: string
  sidecar?: string
  sidecarKept?: boolean
}
interface UpdateDoc {
  files: FileResult[]
  migration: FileResult[]
  failed: unknown[]
}
interface PlanDoc {
  changes: { path: string; action: string; reason: string }[]
  notes: { code: string; message: string }[]
}
interface DoctorDoc {
  findings: { level: string; check: string; message: string }[]
}

async function update(p: Project, ...args: string[]): Promise<UpdateDoc & { exitCode: number }> {
  const { exitCode, doc } = await runJson<UpdateDoc>(p, ['update', ...args])
  return { ...doc, exitCode }
}

const resultFor = (files: FileResult[], rel: string): FileResult | undefined =>
  files.find((f) => f.path === rel)

/** One `doctor` run; the returned function gives `level check` of each finding that names a file. */
async function doctor(p: Project): Promise<(rel: string) => string[]> {
  const { doc } = await runJson<DoctorDoc>(p, ['doctor'])
  return (rel) =>
    doc.findings.filter((f) => f.message.startsWith(`${rel} `)).map((f) => `${f.level} ${f.check}`)
}

describe('a header edit is kept by update, init, --check, --dry-run and doctor, and replaced by --force', () => {
  const FILES = [SKILL, COMMAND, AGENT]
  /** A line each of the three headers has, to take out. */
  const REMOVABLE: Record<string, string> = {
    [SKILL]: 'license: MIT\n',
    [COMMAND]: 'category: Workflow\n',
    [AGENT]: '  - search\n',
  }
  const EDITS: [string, (rel: string) => (text: string) => string][] = [
    ['a changed description', () => ownDescription],
    ['an added key', () => (text) => text.replace('---\n', '---\nallowed-tools: Bash\n')],
    ['a removed line', (rel) => (text) => text.replace(REMOVABLE[rel]!, '')],
  ]

  for (const [name, change] of EDITS) {
    test(
      name,
      async () => {
        const p = project()
        await init(p, 'claude,github-copilot', '--copilot-cloud')
        const generated = new Map(FILES.map((rel) => [rel, read(p, rel)]))
        const edited = new Map(FILES.map((rel) => [rel, edit(p, rel, change(rel))]))
        const unchanged = (): void => {
          for (const rel of FILES) expect(read(p, rel)).toBe(edited.get(rel)!)
        }

        const check = await update(p, '--check')
        expect(check.exitCode).toBe(1)
        for (const rel of FILES)
          expect(resultFor(check.files, rel)?.outcome).toBe('preserved-modified')

        const plan = await runJson<PlanDoc>(p, ['update', '--dry-run'])
        expect(plan.exitCode).toBe(0)
        const findingsFor = await doctor(p)
        for (const rel of FILES) {
          expect(plan.doc.changes.find((c) => c.path === side(rel))).toMatchObject({
            action: 'add',
            reason: 'user-modified',
          })
          expect(plan.doc.changes.map((c) => c.path)).not.toContain(rel)
          expect(findingsFor(rel)).toEqual(['WARNING drift'])
        }
        unchanged()

        const updated = await update(p)
        expect(updated.exitCode).toBe(0)
        unchanged()
        for (const rel of FILES) {
          expect(resultFor(updated.files, rel)).toMatchObject({
            outcome: 'preserved-modified',
            sidecar: side(rel),
          })
          expect(read(p, side(rel))).toBe(generated.get(rel)!)
          rmSync(join(p.dir, side(rel)))
        }

        const again = await run(p, ['init', '--harness', 'claude,github-copilot', '--no-gate'])
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toContain('Preserved: 3 edited file(s)')
        unchanged()
        for (const rel of FILES) expect(read(p, side(rel))).toBe(generated.get(rel)!)

        const forced = await update(p, '--force')
        expect(forced.exitCode).toBe(0)
        for (const rel of FILES) {
          expect(resultFor(forced.files, rel)?.outcome).toBe('forced')
          expect(read(p, rel)).toBe(generated.get(rel)!)
        }
      },
      TIMEOUT,
    )
  }
})

/** The description without the sentence 0.8.0 appended to it. */
const withoutTriggers = (text: string): string =>
  text.replace(/ Also use when the user says "cospec propose" or "openspec propose"\./, '')

describe("a description cut back to 0.7.1's text is kept", () => {
  // 0.8.0 only appended a sentence to each description, so a user who deletes it writes exactly the
  // header an older release wrote, under a stamp of a release that did not.
  test(
    'skill and command',
    async () => {
      const p = project()
      await init(p, 'claude')
      const edited = new Map([SKILL, COMMAND].map((rel) => [rel, edit(p, rel, withoutTriggers)]))
      expect(headerOf(edited.get(SKILL)!)).toBe(PROPOSE_SKILL_0_7_1)
      expect(headerOf(edited.get(COMMAND)!)).toBe(PROPOSE_COMMAND_0_7_1)

      const updated = await update(p)

      expect(updated.exitCode).toBe(0)
      for (const [rel, text] of edited) {
        expect(resultFor(updated.files, rel)?.outcome).toBe('preserved-modified')
        expect(read(p, rel)).toBe(text)
        expect(has(p, side(rel))).toBe(true)
      }
    },
    TIMEOUT,
  )
})

/** `rel` was left as it is by a removal: listed with no side file, and not drift. */
async function expectKept(
  p: Project,
  files: FileResult[],
  rel: string,
  text: string,
): Promise<void> {
  expect(resultFor(files, rel)?.outcome).toBe('preserved-modified')
  expect(resultFor(files, rel)?.sidecar).toBeUndefined()
  expect(read(p, rel)).toBe(text)
  expect(has(p, side(rel))).toBe(false)
  expect((await update(p, '--check')).exitCode).toBe(0)
  expect((await doctor(p))(rel)).toEqual(['INFO kept-edited'])
}

describe('delivery change, orphan sweep, .codex/skills migration and Copilot opt-out keep an edited header', () => {
  const DELIVERY = [
    { delivery: 'skills', kept: COMMAND, removed: OTHER_COMMAND },
    { delivery: 'commands', kept: SKILL, removed: OTHER_SKILL },
  ] as const

  for (const { delivery, kept, removed } of DELIVERY) {
    test(
      `delivery ${delivery}`,
      async () => {
        const p = project()
        await init(p, 'claude')
        const text = edit(p, kept, ownDescription)
        setDelivery(p, delivery)

        const updated = await update(p)

        expect(updated.exitCode).toBe(0)
        expect(resultFor(updated.files, removed)?.outcome).toBe('removed')
        await expectKept(p, updated.files, kept, text)
      },
      TIMEOUT,
    )
  }

  test(
    'a renamed copy of a skill',
    async () => {
      const p = project()
      await init(p, 'claude')
      const copy = '.claude/skills/our-propose/SKILL.md'
      const verbatim = '.claude/skills/our-new/SKILL.md'
      const text = read(p, SKILL).replace(/^name: .*$/m, 'name: our-propose')
      write(p.dir, copy, text)
      write(p.dir, verbatim, read(p, OTHER_SKILL))

      const updated = await update(p)

      expect(updated.exitCode).toBe(0)
      expect(resultFor(updated.files, verbatim)?.outcome).toBe('removed')
      await expectKept(p, updated.files, copy, text)
    },
    TIMEOUT,
  )

  test(
    'a 0.6.0 copy under .codex/skills',
    async () => {
      const p = project()
      await init(p, 'codex')
      const copy = '.codex/skills/cospec-propose/SKILL.md'
      const untouched = '.codex/skills/cospec-new-change/SKILL.md'
      const text = ownDescription(released(PROPOSE_SKILL_0_7_1, '0.6.0', 'Body 0.6.0 wrote.\n'))
      write(p.dir, copy, text)
      write(p.dir, untouched, released(NEW_SKILL_0_6_0, '0.6.0', 'Body 0.6.0 wrote.\n'))

      const updated = await update(p)

      expect(updated.exitCode).toBe(0)
      expect(resultFor(updated.migration, untouched)?.outcome).toBe('removed')
      expect(resultFor(updated.migration, copy)?.outcome).toBe('preserved-modified')
      expect(read(p, copy)).toBe(text)
      expect(has(p, side(copy))).toBe(false)
    },
    TIMEOUT,
  )

  test(
    '--no-copilot-cloud',
    async () => {
      const p = project()
      await init(p, 'github-copilot', '--copilot-cloud')
      const text = edit(p, AGENT, ownDescription)

      const off = await run(p, [
        'init',
        '--harness',
        'github-copilot',
        '--no-gate',
        '--no-copilot-cloud',
      ])

      expect(off.exitCode).toBe(0)
      expect(off.stdout).toContain(
        `Left ${AGENT} in place: edited since cospec wrote it (opted out of cloud files).`,
      )
      expect(read(p, AGENT)).toBe(text)
      expect(has(p, side(AGENT))).toBe(false)
    },
    TIMEOUT,
  )
})

describe('a hand-merged side file is left alone and named; one cospec wrote is replaced', () => {
  /** A self-describing file, and two the manifest tracks. */
  const FILES = [SKILL, SCHEMA, TOML_COMMAND]
  const SIDES = FILES.map(side)
  const OWN_LINE: Record<string, string> = {
    [SKILL]: 'Our own step.\n',
    [SCHEMA]: '# our own comment\n',
    [TOML_COMMAND]: '# our own comment\n',
  }

  /** A project with a body edit in each of `FILES`, after the `update` that wrote the side files. */
  async function withSideFiles(): Promise<{ p: Project; generated: Map<string, string> }> {
    const p = project()
    await init(p, 'claude,gemini')
    const generated = new Map(FILES.map((rel) => [rel, read(p, rel)]))
    for (const rel of FILES) edit(p, rel, (text) => `${text}${OWN_LINE[rel]!}`)
    expect((await update(p)).exitCode).toBe(0)
    for (const rel of FILES) expect(read(p, side(rel))).toBe(generated.get(rel)!)
    return { p, generated }
  }

  const expectNamed = (stdout: string, verb: 'Left' | 'Would leave'): void => {
    expect(stdout).toContain(`${verb} ${SIDES.length} .cospec-new file(s) alone`)
    for (const path of SIDES) expect(stdout).toContain(`\n  ${path}\n`)
  }

  test(
    'hand-merged: update, --check, --dry-run and init leave it and name it',
    async () => {
      const { p, generated } = await withSideFiles()
      const merged = new Map(
        FILES.map((rel) => [rel, edit(p, side(rel), (text) => `${text}# half merged by hand\n`)]),
      )
      const untouched = (): void => {
        for (const rel of FILES) expect(read(p, side(rel))).toBe(merged.get(rel)!)
      }

      const checked = await run(p, ['update', '--check'])
      expect(checked.exitCode).toBe(1)
      expectNamed(checked.stdout, 'Would leave')

      const plan = await runJson<PlanDoc>(p, ['update', '--dry-run'])
      expect(plan.exitCode).toBe(0)
      const note = plan.doc.notes.find((n) => n.code === 'cospec_sidecar_kept')
      for (const path of SIDES) {
        expect(note?.message).toContain(path)
        expect(plan.doc.changes.map((c) => c.path)).not.toContain(path)
      }

      const text = await run(p, ['update'])
      expect(text.exitCode).toBe(0)
      expectNamed(text.stdout, 'Left')
      untouched()

      const json = await update(p)
      for (const rel of FILES)
        expect(resultFor(json.files, rel)).toMatchObject({
          outcome: 'preserved-modified',
          sidecar: side(rel),
          sidecarKept: true,
        })

      const again = await run(p, ['init', '--harness', 'claude,gemini', '--no-gate'])
      expect(again.exitCode).toBe(0)
      expectNamed(again.stdout, 'Left')
      expect(again.stdout).not.toContain('Preserved:')
      untouched()

      for (const path of SIDES) rmSync(join(p.dir, path))
      const written = await update(p)
      for (const rel of FILES) {
        expect(resultFor(written.files, rel)?.sidecarKept).toBeUndefined()
        expect(read(p, side(rel))).toBe(generated.get(rel)!)
      }
    },
    TIMEOUT,
  )

  // A permission bit hides nothing from root, and Windows has none.
  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a side file that cannot be read is left',
    async () => {
      const p = project()
      await init(p, 'claude')
      edit(p, SKILL, (text) => `${text}${OWN_LINE[SKILL]!}`)
      write(p.dir, side(SKILL), 'mine\n')
      chmodSync(join(p.dir, side(SKILL)), 0o000)

      const updated = await update(p)

      chmodSync(join(p.dir, side(SKILL)), 0o644)
      expect(updated.exitCode).toBe(0)
      expect(updated.failed).toEqual([])
      expect(resultFor(updated.files, SKILL)?.sidecarKept).toBe(true)
      expect(read(p, side(SKILL))).toBe('mine\n')
    },
    TIMEOUT,
  )

  test(
    "replaced: the last run's side file, a CRLF copy, one an older release left",
    async () => {
      const { p, generated } = await withSideFiles()
      const replaced = async (): Promise<void> => {
        const updated = await update(p)
        expect(updated.exitCode).toBe(0)
        for (const rel of FILES) {
          expect(resultFor(updated.files, rel)).toMatchObject({ sidecar: side(rel) })
          expect(resultFor(updated.files, rel)?.sidecarKept).toBeUndefined()
          expect(read(p, side(rel))).toBe(generated.get(rel)!)
        }
      }

      await replaced()

      for (const path of SIDES) edit(p, path, (text) => text.replaceAll('\n', '\r\n'))
      await replaced()

      // A file with a header proves itself; one without is what the manifest recorded for it.
      write(p.dir, side(SKILL), released(PROPOSE_SKILL_0_7_1, '0.6.0', 'Body 0.6.0 wrote.\n'))
      const manifest = JSON.parse(read(p, MANIFEST)) as { files: Record<string, string> }
      for (const rel of [SCHEMA, TOML_COMMAND]) {
        const older = '# what an older release wrote\n'
        write(p.dir, side(rel), older)
        manifest.files[rel] = sha256(older)
      }
      write(p.dir, MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
      await replaced()
    },
    TIMEOUT,
  )
})

const AUGGIE = '.augment/commands/cospec-propose.md'
const likeTrae = (text: string): string =>
  text.replace('category: Workflow\ntags:\n  - cospec\n  - workflow\n', '')
const likeOpencode = (text: string): string =>
  text.replace('argument-hint: command arguments\n', '')

// Many tools' headers are another tool's with a line or two more or less: Claude's command without
// `category` and `tags` is Trae's, Auggie's without `argument-hint` is OpenCode's. Only what cospec
// wrote in the file's own folder counts.
describe("lines taken out of a header are an edit though the rest is another tool's header", () => {
  test(
    'Claude without category and tags, Auggie without argument-hint: update keeps both',
    async () => {
      const p = project()
      await init(p, 'claude,auggie')
      const generated = new Map([COMMAND, AUGGIE].map((rel) => [rel, read(p, rel)]))
      const edited = new Map([
        [COMMAND, edit(p, COMMAND, likeTrae)],
        [AUGGIE, edit(p, AUGGIE, likeOpencode)],
      ])

      expect((await update(p, '--check')).exitCode).toBe(1)
      const updated = await update(p)

      expect(updated.exitCode).toBe(0)
      for (const [rel, text] of edited) {
        expect(resultFor(updated.files, rel)).toMatchObject({
          outcome: 'preserved-modified',
          sidecar: side(rel),
        })
        expect(read(p, rel)).toBe(text)
        expect(read(p, side(rel))).toBe(generated.get(rel)!)
      }
    },
    TIMEOUT,
  )

  test(
    'delivery skills keeps the Claude command',
    async () => {
      const p = project()
      await init(p, 'claude')
      const text = edit(p, COMMAND, likeTrae)
      setDelivery(p, 'skills')

      const updated = await update(p)

      expect(updated.exitCode).toBe(0)
      expect(resultFor(updated.files, OTHER_COMMAND)?.outcome).toBe('removed')
      await expectKept(p, updated.files, COMMAND, text)
    },
    TIMEOUT,
  )

  test(
    'a side file cut the same way is left and named',
    async () => {
      const p = project()
      await init(p, 'claude')
      edit(p, COMMAND, (text) => `${text}Our own step.\n`)
      expect((await update(p)).exitCode).toBe(0)
      const merged = edit(p, side(COMMAND), likeTrae)

      const updated = await update(p)

      expect(updated.exitCode).toBe(0)
      expect(resultFor(updated.files, COMMAND)?.sidecarKept).toBe(true)
      expect(read(p, side(COMMAND))).toBe(merged)
    },
    TIMEOUT,
  )
})

const CURSOR = '.cursor/commands/cospec-propose.md'
const OPENCODE = '.opencode/commands/cospec-propose.md'
const SHARED = [CURSOR, OPENCODE] as const

const sideFiles = (p: Project): string[] =>
  readdirSync(p.dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.cospec-new'))

/** `link` made a symlink to the folder `target`, both under the project, before any run. */
function linkFolder(p: Project, link: string, target: string): void {
  mkdirSync(join(p.dir, target), { recursive: true })
  mkdirSync(dirname(join(p.dir, link)), { recursive: true })
  symlinkSync(join(p.dir, target), join(p.dir, link))
}

/** Nothing is called edited, and no side file is written or left alone. */
async function expectUnedited(p: Project): Promise<void> {
  const says = await doctor(p)
  for (const rel of SHARED) expect(says(rel).join()).not.toContain('kept-edited')
  for (const args of [['--check'], [], []]) {
    const { files } = await update(p, ...args)
    const complaints = files.filter((f) => f.outcome.startsWith('preserved') || f.sidecarKept)
    expect(complaints).toEqual([])
  }
  expect(sideFiles(p)).toEqual([])
}

// Cursor and OpenCode write the same command file names under different headers. Where the two
// names are one file, it carries the header of whichever wrote last.
describe.skipIf(process.platform === 'win32')('one command file under two tools’ names', () => {
  test(
    'a linked command folder: an unedited project is not edited',
    async () => {
      const p = project()
      linkFolder(p, '.opencode/commands', '.cursor/commands')
      await init(p, 'cursor,opencode')

      await expectUnedited(p)
    },
    TIMEOUT,
  )

  test(
    'two command folders linked to a third',
    async () => {
      const p = project()
      linkFolder(p, '.cursor/commands', 'commands')
      linkFolder(p, '.opencode/commands', 'commands')
      await init(p, 'cursor,opencode')

      await expectUnedited(p)
    },
    TIMEOUT,
  )

  const FILE_LINKS = [
    { kind: 'symlinked', make: symlinkSync },
    { kind: 'hard-linked', make: linkSync },
  ] as const

  for (const { kind, make } of FILE_LINKS) {
    test(
      `a ${kind} command file`,
      async () => {
        const p = project()
        await init(p, 'cursor,opencode')
        rmSync(join(p.dir, OPENCODE))
        make(join(p.dir, CURSOR), join(p.dir, OPENCODE))

        await expectUnedited(p)
      },
      TIMEOUT,
    )
  }

  test(
    'delivery skills removes the commands of a linked folder',
    async () => {
      const p = project()
      linkFolder(p, '.opencode/commands', '.cursor/commands')
      await init(p, 'cursor,opencode')
      setDelivery(p, 'skills')

      const updated = await update(p)

      expect(updated.exitCode).toBe(0)
      expect(updated.files.filter((f) => f.outcome.startsWith('preserved'))).toEqual([])
      expect(has(p, CURSOR)).toBe(false)
      expect(sideFiles(p)).toEqual([])
    },
    TIMEOUT,
  )

  test(
    'an edit is still kept, and each tool knows the other’s side file',
    async () => {
      const p = project()
      linkFolder(p, '.opencode/commands', '.cursor/commands')
      await init(p, 'cursor,opencode')
      const text = edit(p, CURSOR, ownDescription)

      for (let pass = 0; pass < 2; pass++) {
        const { files } = await update(p)
        for (const rel of SHARED) {
          expect(resultFor(files, rel)).toMatchObject({
            outcome: 'preserved-modified',
            sidecar: side(rel),
          })
          expect(resultFor(files, rel)?.sidecarKept).toBeUndefined()
        }
        expect(read(p, CURSOR)).toBe(text)
      }

      const merged = edit(p, side(CURSOR), (s) => `${s}# half merged by hand\n`)
      const { files } = await update(p)
      for (const rel of SHARED) expect(resultFor(files, rel)?.sidecarKept).toBe(true)
      expect(read(p, side(CURSOR))).toBe(merged)
    },
    TIMEOUT,
  )

  // Kilo Code and Command Code write the body alone, so only hashes tell their texts apart.
  const HEADERLESS = [
    {
      harness: 'kilocode,command-code',
      link: '.commandcode/commands',
      target: '.kilo/command',
    },
    { harness: 'cursor,kilocode', link: '.kilo/command', target: '.cursor/commands' },
  ] as const

  for (const { harness, link, target } of HEADERLESS) {
    test(
      `${harness}: a side file either tool wrote is not left alone`,
      async () => {
        const p = project()
        linkFolder(p, link, target)
        await init(p, harness)
        edit(p, `${target}/cospec-propose.md`, (text) => `${text}Our own step.\n`)

        for (let pass = 0; pass < 2; pass++) {
          const { files } = await update(p)
          expect(files.filter((f) => f.sidecarKept)).toEqual([])
        }
      },
      TIMEOUT,
    )
  }
})
