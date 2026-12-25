// `cospec update` for the GitHub Copilot cloud files through the CLI as a subprocess: the
// series (opted in, opted out, undecided, tool dropped), what an opt-out removes and what it
// leaves, the one Warning line for a failure the binary would catch, `--check`, and the hint
// that appears only where a person could act on it.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  computeContentHash,
  COSPEC_VERSION,
  generatedByTag,
  MANIFEST_RELPATH,
  readManifest,
  renderManaged,
  writeManifest,
} from '../../src/core/managed-files.ts'
import { copilotAgentContent, copilotSetupStepsContent } from '../../src/harness/copilot-cloud.ts'
import { ptyRun, terminalText } from '../contract/support/pty.ts'
import { cleanupAll, cospec, entryArgv, mkTempRepo, oracleEnv } from '../fixtures/support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/doctor.ts'
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const WORKFLOW = '.github/workflows/copilot-setup-steps.yml'
const AGENT = '.github/agents/cospec.agent.md'
const ALTERNATE = '.github/agents/cospec.md'
const HINT =
  "GitHub Copilot cloud coding-agent files are available (opt-in). Enable with 'cospec init --copilot-cloud'."

interface Repo {
  dir: string
  env: Record<string, string>
}

function repo(): Repo {
  return { dir: mkTempRepo({ git: true }), env: oracleEnv(mkTempRepo()) }
}

const run = (r: Repo, ...args: string[]) => cospec(args, { cwd: r.dir, env: r.env })
const has = (r: Repo, path: string): boolean => existsSync(join(r.dir, path))
const read = (r: Repo, path: string): string => readFileSync(join(r.dir, path), 'utf8')
const put = (r: Repo, path: string, text: string): void => {
  mkdirSync(join(r.dir, path, '..'), { recursive: true })
  writeFileSync(join(r.dir, path), text)
}
const setCloud = (r: Repo, value: boolean): void =>
  put(r, 'openspec/config.yaml', `githubCopilot:\n  cloudAgent: ${value}\n`)

/** A project with the tool configured and the cloud files written, opted in. */
async function optedIn(): Promise<Repo> {
  const r = repo()
  await run(r, 'init', '--harness', 'github-copilot', '--copilot-cloud')
  return r
}

describe('update while opted in', () => {
  test('re-syncs a deleted cloud file and a stale one, and says so', async () => {
    const r = await optedIn()
    rmSync(join(r.dir, WORKFLOW))
    const out = await run(r, 'update')
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(WORKFLOW)
    expect(has(r, WORKFLOW)).toBe(true)
    expect((await run(r, 'update')).stdout).toContain('everything up to date')
  })

  test('keeps the files when only a managed tier-3 file marks the opt-in', async () => {
    const r = await optedIn()
    writeFileSync(join(r.dir, 'openspec/config.yaml'), 'schema: spec-driven\n')
    rmSync(join(r.dir, WORKFLOW))
    await run(r, 'update')
    expect(has(r, WORKFLOW)).toBe(true)
  })

  test('--check exits 1 for a missing managed cloud file and writes nothing', async () => {
    const r = await optedIn()
    rmSync(join(r.dir, WORKFLOW))
    const out = await run(r, 'update', '--check')
    expect(out.exitCode).toBe(1)
    expect(has(r, WORKFLOW)).toBe(false)
  })

  test('doctor reports a missing managed cloud file', async () => {
    const r = await optedIn()
    rmSync(join(r.dir, WORKFLOW))
    const out = await run(r, 'doctor')
    expect(out.stdout).toContain(`managed file is missing: ${WORKFLOW}`)
  })
})

describe('opt-out and opt-in again', () => {
  test('out removes the managed files, in writes them again', async () => {
    const r = await optedIn()
    setCloud(r, false)
    const off = await run(r, 'update')
    expect(off.exitCode).toBe(0)
    expect(off.stdout).toContain(
      'Removed: 2 Copilot cloud agent file(s) (opted out of cloud files)',
    )
    expect(has(r, WORKFLOW) || has(r, AGENT)).toBe(false)
    expect((await run(r, 'update')).stdout).not.toContain('Removed')
    setCloud(r, true)
    await run(r, 'update')
    expect(has(r, WORKFLOW) && has(r, AGENT)).toBe(true)
  })

  test('a hand-edited file survives opt-out; the managed one is removed', async () => {
    const r = await optedIn()
    put(r, AGENT, `${read(r, AGENT)}\nMy rule.\n`)
    setCloud(r, false)
    const off = await run(r, 'update')
    expect(off.stdout).toContain(
      'Removed: 1 Copilot cloud agent file(s) (opted out of cloud files)',
    )
    expect(off.stdout).toContain(
      `Left ${AGENT} in place: edited since cospec wrote it (opted out of cloud files).`,
    )
    expect(has(r, WORKFLOW)).toBe(false)
    expect(read(r, AGENT)).toContain('My rule.')
    // A second run has nothing left to do and says nothing about it.
    expect((await run(r, 'update')).exitCode).toBe(0)
    expect(read(r, AGENT)).toContain('My rule.')
  })

  test('OpenSpec own agent file is never touched', async () => {
    const r = await optedIn()
    expect(has(r, AGENT)).toBe(true)
    put(r, '.github/agents/openspec.agent.md', 'theirs\n')
    setCloud(r, false)
    await run(r, 'update')
    expect(has(r, AGENT)).toBe(false)
    expect(read(r, '.github/agents/openspec.agent.md')).toBe('theirs\n')
  })

  test('--json keeps one document: the removals are in files', async () => {
    const r = await optedIn()
    setCloud(r, false)
    const out = await run(r, 'update', '--json')
    const doc = JSON.parse(out.stdout) as { files: { path: string; outcome: string }[] }
    expect(
      doc.files.filter((f) => [WORKFLOW, AGENT].includes(f.path)).map((f) => f.outcome),
    ).toEqual(['removed', 'removed'])
  })
})

// What every release from 0.10.0 to 1.0.0 wrote, byte for byte: the workflow, and the body of the
// agent file. The hashes are the ones those releases recorded for them.
const RELEASED_WORKFLOW = `# Generated by cospec for GitHub Copilot coding agent support.

name: "Copilot Setup Steps"

# Runs automatically when changed (for validation) and can be triggered manually.
on:
  workflow_dispatch:
  push:
    paths:
      - .github/workflows/copilot-setup-steps.yml
  pull_request:
    paths:
      - .github/workflows/copilot-setup-steps.yml

jobs:
  # The job MUST be called \`copilot-setup-steps\` for Copilot coding agent to pick it up.
  copilot-setup-steps:
    runs-on: ubuntu-latest
    timeout-minutes: 10

    permissions:
      contents: read

    steps:
      - name: Checkout code
        uses: actions/checkout@v4

      - name: Install cospec CLI
        run: npm install -g @aligned-team/cospec

      - name: Verify cospec CLI
        run: cospec --version
`
const RELEASED_WORKFLOW_HASH =
  'sha256:e6d76bcc060e423a98b8f1ce8e5abdc59332a48f840fd5467465c5155f521818'
const RELEASED_AGENT_BODY = `
<!-- Generated by cospec for GitHub Copilot coding agent support. -->

# cospec Agent

You are a specialized agent for managing cospec workflows. Before using the \`cospec\` CLI, run \`cospec --version\`. If it is unavailable, install it with \`npm install -g @aligned-team/cospec\`.

## What is cospec?

cospec is a structured change management system for codebases. It organizes work into **changes** with planning artifacts (proposals, specs, designs, tasks) that guide implementation. Each change has a conventional-commit type (\`feat\`, \`fix\`, \`refactor\`, \`docs\`, \`chore\`, ...) and the type decides which artifacts it needs.

## Available Commands

### Agent-Compatible CLI Commands (prefer \`--json\` for structured output)

| Command | Purpose |
|---------|---------|
| \`cospec list [--json]\` | List all changes and specs |
| \`cospec show <item> [--json]\` | View a specific change or spec |
| \`cospec validate <name> [--strict] [--json]\` | Validate a change for issues |
| \`cospec status [--change <name>] [--json]\` | Show artifact progress for a change |
| \`cospec instructions [artifact] [--change <name>] [--json]\` | Get next-step instructions for a change |
| \`cospec templates [--json]\` | List available templates |
| \`cospec schemas [--json]\` | List available workflow schemas |
| \`cospec apply <name>\` | Run the apply gate before implementing a change |
| \`cospec archive <name>\` | Archive a completed change after its tasks and verification are complete |

### Interactive CLI Commands (use when prompted by the user)

| Command | Purpose |
|---------|---------|
| \`cospec init\` | Initialize cospec in the project |
| \`cospec update\` | Update cospec configuration and generated files |
| \`cospec view\` | Interactive dashboard |
| \`cospec config\` | View or modify settings |

## Workflow

When asked to work with cospec, follow this pattern:

1. **Find the change**: Run \`cospec list --json\` to see active changes.
2. **Check progress**: Run \`cospec status --change <name> --json\` for the selected change.
3. **Follow instructions**: Run \`cospec instructions [artifact] --change <name> --json\` for the next artifact.
4. **Validate before completing**: Run \`cospec validate <name> --strict\`.
5. **Pass the gate before implementing**: Run \`cospec apply <name>\` and obey its exit code.

## The apply gate

\`cospec apply <name>\` decides whether implementation may start:

- Exit \`0\`: clear. Implement the tasks and check them off as you go.
- Exit \`2\`: blocked. Stop and report the blockers; do not work around them.
- Exit \`3\`: soft-blocked. Confirm with the user, then re-run with \`--allow-soft\`.

## Creating New Changes

When the user wants to propose a new change:

1. Pick the conventional-commit type and run \`cospec new <type> <slug>\`. It prints the artifact plan.
2. Run \`cospec status --change <slug> --json\` to see the artifact sequence.
3. Use \`cospec instructions [artifact] --change <slug> --json\` before creating each artifact.
4. Run \`cospec validate <slug> --strict\` when the artifacts are complete.

## Key Directories

- \`openspec/\` — Root directory for specs and changes
- \`openspec/changes/\` — Active changes with their artifacts
- \`openspec/config.yaml\` — Project configuration

## Best Practices

- Always use \`--json\` flag when you need to parse output programmatically
- Run \`cospec validate <name> --strict\` after creating or modifying artifacts
- Check \`cospec status\` before starting work to understand the current state
- Never edit \`openspec/changes/\` state by hand; go through \`cospec\`
- When archiving, ensure all tasks are completed and the verification ledger is filled in first
`
const RELEASED_AGENT_HASH =
  'sha256:18cad02a2f12b28505a2520d170bde032a02ece2f74dc88f21129fac2171d0ce'
const RELEASED_AGENT_FIELDS = {
  name: 'cospec',
  description:
    'Manages cospec changes, specs, and workflows using the cospec CLI. Use this agent for proposing changes, exploring ideas, validating artifacts, checking status, applying through the gate, and archiving completed work.',
  tools: ['execute', 'read', 'search', 'edit'],
}

const INSTALL = 'npm install -g @aligned-team/cospec'
const PINNED = `${INSTALL}@${COSPEC_VERSION}`

describe('the cospec version the files install', () => {
  const CLOUD = [WORKFLOW, AGENT]

  /** A project an earlier release left behind: both cloud files as it wrote them, unedited. */
  async function upgraded(): Promise<Repo> {
    expect(computeContentHash(RELEASED_WORKFLOW)).toBe(RELEASED_WORKFLOW_HASH)
    expect(computeContentHash(RELEASED_AGENT_BODY)).toBe(RELEASED_AGENT_HASH)
    const r = await optedIn()
    put(r, WORKFLOW, RELEASED_WORKFLOW)
    put(
      r,
      AGENT,
      renderManaged(
        { fields: RELEASED_AGENT_FIELDS, body: RELEASED_AGENT_BODY },
        generatedByTag('0.10.0'),
      ),
    )
    const manifest = readManifest(r.dir)!
    manifest.files[WORKFLOW] = RELEASED_WORKFLOW_HASH
    writeManifest(r.dir, manifest)
    return r
  }

  const cloudOutcomes = (stdout: string): Record<string, string> => {
    const doc = JSON.parse(stdout) as { files: { path: string; outcome: string }[] }
    return Object.fromEntries(
      doc.files.filter((f) => CLOUD.includes(f.path)).map((f) => [f.path, f.outcome]),
    )
  }

  test('unedited files from an earlier release are updated to the running version', async () => {
    const r = await upgraded()
    const out = await run(r, 'update', '--json')
    expect(out.exitCode).toBe(0)
    expect(cloudOutcomes(out.stdout)).toEqual({ [WORKFLOW]: 'updated', [AGENT]: 'updated' })
    for (const path of CLOUD) {
      expect(read(r, path), path).toContain(PINNED)
      expect(has(r, `${path}.cospec-new`), path).toBe(false)
    }
    const again = await run(r, 'update')
    expect(again.exitCode).toBe(0)
    expect(again.stdout).toContain('everything up to date')
  })

  test('--check, --dry-run and doctor report them as drift and write nothing', async () => {
    const r = await upgraded()
    const bytes = () => [...CLOUD, MANIFEST_RELPATH].map((path) => read(r, path))
    const before = bytes()

    const check = await run(r, 'update', '--check')
    expect(check.exitCode).toBe(1)
    for (const path of CLOUD) expect(check.stdout).toContain(`updated  ${path}`)

    const dry = await run(r, 'update', '--dry-run', '--json')
    expect(dry.exitCode).toBe(0)
    const plan = JSON.parse(dry.stdout) as { changes: { path: string; action: string }[] }
    expect(
      plan.changes.filter((c) => CLOUD.includes(c.path)).map((c) => [c.path, c.action]),
    ).toEqual([
      [AGENT, 'update'],
      [WORKFLOW, 'update'],
    ])

    const doctor = await run(r, 'doctor')
    for (const path of CLOUD) {
      expect(doctor.stdout).toContain(`${path} is out of date with canon (updated)`)
    }

    expect(bytes()).toEqual(before)
  })

  test('a version changed by hand is an edit: kept, with a sidecar, and kept on opt-out', async () => {
    const r = await optedIn()
    const edited = CLOUD.map((path) => {
      const written = read(r, path)
      const text = written.replace(PINNED, `${INSTALL}@0.0.1`)
      expect(text, path).not.toBe(written)
      put(r, path, text)
      return [path, text] as const
    })
    expect((await run(r, 'update', '--check')).exitCode).toBe(1)

    const out = await run(r, 'update', '--json')
    expect(out.exitCode).toBe(0)
    expect(cloudOutcomes(out.stdout)).toEqual({
      [WORKFLOW]: 'preserved-modified',
      [AGENT]: 'preserved-modified',
    })
    for (const [path, text] of edited) {
      expect(read(r, path), path).toBe(text)
      expect(read(r, `${path}.cospec-new`), path).toContain(PINNED)
    }

    setCloud(r, false)
    const off = await run(r, 'update')
    expect(off.exitCode).toBe(0)
    for (const [path, text] of edited) {
      expect(off.stdout).toContain(
        `Left ${path} in place: edited since cospec wrote it (opted out of cloud files).`,
      )
      expect(read(r, path), path).toBe(text)
    }
  })

  // A foreign workflow has no manifest record, so what stands beside it is known by its text.
  test('the side file beside a foreign workflow follows the version, unless hand-changed', async () => {
    const r = repo()
    put(r, WORKFLOW, 'name: mine\n')
    await run(r, 'init', '--harness', 'github-copilot', '--copilot-cloud', '--no-gate', '--yes')
    const side = `${WORKFLOW}.cospec-new`
    const written = read(r, side)
    expect(written).toContain(PINNED)
    const runUpdate = async (): Promise<{ outcome: string; sidecarKept?: true }> => {
      const out = await run(r, 'update', '--json')
      const doc = JSON.parse(out.stdout) as {
        files: { path: string; outcome: string; sidecarKept?: true }[]
      }
      return doc.files.find((f) => f.path === WORKFLOW)!
    }

    // As releases 0.10.0 to 1.0.0 left it, then as an earlier release with a pin does.
    const earlier = [
      [RELEASED_WORKFLOW, '1.0.0'],
      [copilotSetupStepsContent('0.0.1'), '0.0.1'],
    ] as const
    for (const [text, version] of earlier) {
      put(r, side, text)
      const manifest = readManifest(r.dir)!
      manifest.cospecVersion = generatedByTag(version)
      writeManifest(r.dir, manifest)
      const result = await runUpdate()
      expect(result.outcome, version).toBe('preserved-foreign')
      expect(result.sidecarKept, version).toBeUndefined()
      expect(read(r, side), version).toBe(written)
    }

    const edited = written.replace(PINNED, `${INSTALL}@0.0.1`)
    expect(edited).not.toBe(written)
    put(r, side, edited)
    expect((await runUpdate()).sidecarKept).toBe(true)
    expect(read(r, side)).toBe(edited)
    expect(read(r, WORKFLOW)).toBe('name: mine\n')
    expect(readManifest(r.dir)!.files[WORKFLOW]).toBeUndefined()
  })

  test('a version set by hand to the running one is reported, by the workflow only once', async () => {
    const r = await optedIn()
    const older = [
      [WORKFLOW, copilotSetupStepsContent('0.0.1')],
      [AGENT, copilotAgentContent('0.0.1')],
    ] as const
    for (const [path, text] of older) {
      expect(text, path).toContain(`${INSTALL}@0.0.1`)
      put(r, path, text.replace(`${INSTALL}@0.0.1`, PINNED))
    }
    const manifest = readManifest(r.dir)!
    manifest.files[WORKFLOW] = computeContentHash(older[0][1])
    writeManifest(r.dir, manifest)

    expect(cloudOutcomes((await run(r, 'update', '--json')).stdout)).toEqual({
      [WORKFLOW]: 'preserved-modified',
      [AGENT]: 'preserved-modified',
    })
    expect(cloudOutcomes((await run(r, 'update', '--json')).stdout)).toEqual({
      [WORKFLOW]: 'unchanged',
      [AGENT]: 'preserved-modified',
    })
    // Recorded as cospec's text, so a later version moves it.
    expect(readManifest(r.dir)!.files[WORKFLOW]).toBe(computeContentHash(read(r, WORKFLOW)))
    const check = await run(r, 'update', '--check')
    expect(check.exitCode).toBe(1)
    expect(check.stdout).toContain(`preserved-modified  ${AGENT}`)
    expect(check.stdout).not.toContain(WORKFLOW)

    renameSync(join(r.dir, `${AGENT}.cospec-new`), join(r.dir, AGENT))
    expect((await run(r, 'update', '--check')).exitCode).toBe(0)
  })
})

describe('the tool dropped', () => {
  test('removes the managed cloud files with the not-configured reason', async () => {
    const r = await optedIn()
    rmSync(join(r.dir, '.github/skills'), { recursive: true })
    rmSync(join(r.dir, '.github/prompts'), { recursive: true })
    const out = await run(r, 'update')
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(
      'Removed: 2 Copilot cloud agent file(s) (github-copilot not configured)',
    )
    expect(has(r, WORKFLOW) || has(r, AGENT)).toBe(false)
  })
})

describe('a failure the binary would catch', () => {
  test('both profiles with the agent file unmanaged: one Warning on stderr, exit 0', async () => {
    const r = await optedIn()
    put(r, ALTERNATE, 'mine\n')
    put(r, AGENT, 'also mine\n')
    const out = await run(r, 'update')
    expect(out.exitCode).toBe(0)
    expect(out.stderr).toBe(
      'Warning: failed to sync Copilot cloud agent files: Conflicting Copilot agent profiles: preserve either .github/agents/cospec.md or .github/agents/cospec.agent.md\n',
    )
    expect(read(r, AGENT)).toBe('also mine\n')
  })
})

/** The sandbox env on a terminal: neither `CI` nor `OPEN_SPEC_INTERACTIVE` may be set. */
const terminalEnv = (r: Repo): Record<string, string> => {
  const env = { ...r.env }
  for (const key of ['CI', 'OPEN_SPEC_INTERACTIVE']) delete env[key]
  return env
}

describe('the hint', () => {
  /** Undecided: the tool is configured, nothing was ever opted into. */
  async function undecided(): Promise<Repo> {
    const r = repo()
    await run(r, 'init', '--harness', 'github-copilot')
    return r
  }
  const onTerminal = (r: Repo, ...args: string[]) =>
    ptyRun(entryArgv(['update', ...args]), { cwd: r.dir, env: terminalEnv(r) })

  test('a piped run prints no hint', async () => {
    const r = await undecided()
    const out = await run(r, 'update')
    expect(out.stdout).not.toContain(HINT)
    expect(has(r, WORKFLOW)).toBe(false)
  })

  test('an interactive run that is undecided prints it once and writes nothing', async () => {
    const r = await undecided()
    const out = await onTerminal(r)
    expect(out.exitCode).toBe(0)
    const text = terminalText(out.output)
    expect(text.split(HINT)).toHaveLength(2)
    expect(has(r, WORKFLOW) || has(r, AGENT)).toBe(false)
  }, 120_000)

  test('not with --check, not with --json, not once decided', async () => {
    const r = await undecided()
    expect(terminalText((await onTerminal(r, '--check')).output)).not.toContain(HINT)
    expect(terminalText((await onTerminal(r, '--json')).output)).not.toContain(HINT)
    setCloud(r, false)
    expect(terminalText((await onTerminal(r)).output)).not.toContain(HINT)
  }, 120_000)
})
