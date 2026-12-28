// A bulk validation asks OpenSpec for every change in one run (change `validate-changes-in-one-run`).
// Against the real binary: each change's report is the one `validate <change>` gives, which asks for
// that change alone, and the changes asked for again are exactly those the one run says less about.

import { afterAll, expect, spyOn, test } from 'bun:test'
import { cpSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '../../src/cli.ts'
import { cleanupAll, mkTempRepo, REPO_ROOT, writeFiles } from '../fixtures/support.ts'
import { fromBinPath } from '../fixtures/wrapped-argv.ts'

// `run` loads the command through a dynamic import; named so `bun test --changed` selects this file.
import '../../src/commands/validate.ts'

afterAll(cleanupAll)

const block = (heading: string, name: string, ...scenarios: string[]): string =>
  `## ${heading}\n\n### Requirement: ${name}\n\nThe system SHALL work.\n\n${scenarios
    .map((s) => `#### Scenario: ${s}\n\n- **WHEN** used\n- **THEN** it works\n`)
    .join('\n')}`
const ADDED = block('ADDED Requirements', 'New', 'One')
const YAML = 'schema: fix\ncreated: 2026-01-01\nx-cospec-schema-version: 2\n'
const LEGACY = 'schema: spec-driven\ncreated: 2026-01-01\n'

/** The shapes of change, by folder name: the files of each, over a proposal and a valid delta. */
const SHAPES: Record<string, Record<string, string | undefined>> = {
  valid: {},
  'legacy-valid': { '.openspec.yaml': LEGACY },
  invalid: {
    'specs/new/spec.md': `${ADDED}\n### Stray\n\n${block('MODIFIED Requirements', 'Absent')}`,
  },
  'legacy-invalid': {
    '.openspec.yaml': LEGACY,
    'specs/new/spec.md': `${ADDED}\n### Stray\n\n${block('MODIFIED Requirements', 'Absent')}`,
  },
  'drops-a-scenario': { 'specs/cap/spec.md': block('MODIFIED Requirements', 'It works', 'Works') },
  'no-delta': { '.openspec.yaml': LEGACY, 'specs/new/spec.md': undefined },
  'empty-sections': { 'specs/new/spec.md': '## ADDED Requirements\n' },
  'unread-delta': { 'specs/loose.md': ADDED },
  'no-proposal': { 'proposal.md': undefined },
  'broken-metadata': { '.openspec.yaml': 'schema: [fix\n' },
  'no-metadata': { '.openspec.yaml': undefined },
  'unknown-schema': { '.openspec.yaml': 'schema: nope\ncreated: 2026-01-01\n' },
  'unknown-key': { '.openspec.yaml': `${LEGACY}colour: red\n` },
  'skip-specs': { '.openspec.yaml': `${LEGACY}skip_specs: true\n`, 'specs/new/spec.md': undefined },
  'skip-specs-conflict': {
    '.openspec.yaml': `${LEGACY}skip_specs: true\n`,
    'specs/loose.md': ADDED,
  },
  // The conflict as the change's only finding, at path `file`, on a legacy and a cospec type.
  'skip-specs-over-delta': { '.openspec.yaml': `${LEGACY}skip_specs: true\n` },
  'skip-specs-typed': { '.openspec.yaml': `${YAML}skip_specs: true\n` },
  'misnumbered-tasks': {
    '.openspec.yaml': LEGACY,
    'tasks.md': '## 1. A\n\n- [ ] 1.1 a\n- [ ] 1.1 b\n- [ ] 3.4 c\n',
  },
  'a-chore': { '.openspec.yaml': 'schema: chore\ncreated: 2026-01-01\n' },
  // The name of a living spec.
  cap: {},
  "Odd 'name' ünï": {},
  __proto: {},
  constructor: {},
}

function repo(): string {
  const dir = mkTempRepo()
  for (const type of ['fix', 'chore'])
    cpSync(join(REPO_ROOT, 'openspec/schemas', type), join(dir, 'openspec/schemas', type), {
      recursive: true,
    })
  const files: Record<string, string> = {
    'openspec/config.yaml': 'schema: fix\n',
    'openspec/specs/cap/spec.md': `# cap\n\n## Purpose\n\nA capability the changes work on, long enough.\n\n${block('Requirements', 'It works', 'Works', 'Still works')}`,
    'openspec/changes/area/nested/proposal.md': '## Why\n\nA reason.\n',
  }
  for (const [name, shape] of Object.entries(SHAPES)) {
    const base = {
      '.openspec.yaml': YAML,
      'proposal.md': '## Why\n\nA reason.\n\n## What Changes\n\n- x\n',
      'specs/new/spec.md': ADDED,
    }
    for (const [file, text] of Object.entries({ ...base, ...shape }))
      if (text !== undefined) files[`openspec/changes/${name}/${file}`] = text
  }
  writeFiles(dir, files)
  return dir
}

interface Item {
  id: string
  issues: { message: string }[]
  durationMs?: number
}

const messages = (item: Item): string[] => item.issues.map((issue) => issue.message)

/** `cospec validate <argv> --strict --json` in-process: its items, and what each OpenSpec run validated. */
async function validate(
  dir: string,
  ...argv: string[]
): Promise<{ items: Item[]; runs: string[] }> {
  const runs: string[] = []
  let stdout = ''
  const { spawn } = Bun
  const spies = [
    spyOn(Bun, 'spawn').mockImplementation(((cmd: string[], opts: never) => {
      const args = fromBinPath(cmd).slice(2)
      runs.push(
        args.includes('--type') ? args[args.indexOf('--type') - 1]! : args.slice(4).join(' '),
      )
      return spawn(cmd, opts)
    }) as never),
    spyOn(process.stdout, 'write').mockImplementation((chunk) => !!(stdout += String(chunk))),
  ]
  try {
    await run(['validate', '--cwd', dir, '--strict', '--json', ...argv])
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
  const { items } = JSON.parse(stdout) as { items: Item[] }
  for (const item of items) delete item.durationMs
  return { items, runs }
}

/** Each item is the one `validate <change>` gives, which asks OpenSpec for that change alone. */
async function expectEachAsAlone(dir: string, items: Item[]): Promise<void> {
  expect(items.length).toBeGreaterThanOrEqual(Object.keys(SHAPES).length)
  for (const item of items)
    expect((await validate(dir, item.id, '--type', 'change')).items).toEqual([item])
}

/** A folder `name` holding only a `spec.md` that links to `target`. */
function linkedSpec(folder: string, target: string): void {
  mkdirSync(folder, { recursive: true })
  symlinkSync(target, join(folder, 'spec.md'))
}

/** A spec file of another project. */
function outside(): string {
  const dir = mkTempRepo()
  writeFiles(dir, { 'spec.md': ADDED })
  return join(dir, 'spec.md')
}

test('each change is reported as it is alone, from one run', async () => {
  const dir = repo()
  const { items, runs } = await validate(dir, '--changes', '--concurrency', '2')
  expect(runs).toEqual(['--changes --concurrency 2'])
  await expectEachAsAlone(dir, items)
}, 120_000)

test('a change the one run cannot read past, or whose name reads as a path, is asked for alone', async () => {
  const dir = repo()
  const changes = join(dir, 'openspec/changes')
  for (const name of ['links-out', 'links-to-itself', 'back\\slash'])
    cpSync(join(changes, 'valid'), join(changes, name), { recursive: true })
  linkedSpec(join(changes, 'links-out/specs/linked'), outside())
  linkedSpec(join(changes, 'links-to-itself/specs/linked'), 'spec.md')
  const { items, runs } = await validate(dir, '--changes', '--concurrency', '2')
  expect(runs).toEqual(['--changes --concurrency 2', 'back\\slash', 'links-out', 'links-to-itself'])
  // `cospec validate <name>` refuses such a name itself, so its item is held to OpenSpec's refusal.
  const slash = items.findIndex((item) => item.id === 'back\\slash')
  expect(messages(items[slash]!)).toContain('Change name must not contain path separators')
  await expectEachAsAlone(dir, items.toSpliced(slash, 1))
}, 120_000)

test('living specs OpenSpec cannot list fail every change it is asked for', async () => {
  const dir = repo()
  linkedSpec(join(dir, 'openspec/specs/linked'), outside())
  const { items, runs } = await validate(dir, '--changes')
  expect(runs).toContain('valid')
  expect(runs.toSorted()).toEqual(
    items
      .filter((item) => messages(item).some((m) => m.startsWith('Path is outside the allowed')))
      .map((item) => item.id),
  )
}, 120_000)
