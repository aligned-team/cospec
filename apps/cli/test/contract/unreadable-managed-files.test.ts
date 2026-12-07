// The pinned 1.17.0 binary's answer to a managed file it cannot read, beside cospec's
// (unreadable-managed-files design, "Binary column"): the binary fails the tool and exits 1 for a
// skill it cannot open, warns and exits 0 for `config.yaml`, reads an unreadable shared-root marker
// as no signal, and keeps a legacy file it cannot compare as one that differs. cospec keeps its
// per-file granularity: it lists the file with its path and the errno's code and still writes the
// rest. The binary's projects are its own `init --tools <id>` output, copied nowhere.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanupAll, cospec, mkTempRepo, oracleEnv } from '../fixtures/support.ts'
import { assertNoAncestorOpenspec, CAPTURE_GLOBAL_CONFIG } from './support/upstream-init-capture.ts'
import { oracle } from './support/upstream-oracle.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/init.ts'
import '../../src/commands/update.ts'

afterAll(cleanupAll)

const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

interface Project {
  sandbox: string
  dir: string
}

/** The pinned binary's `init --tools <tool>`, under Node in its own sandbox. */
async function upstreamProject(tool: string): Promise<Project> {
  const sandbox = mkTempRepo()
  assertNoAncestorOpenspec(sandbox)
  const dir = join(sandbox, 'project')
  mkdirSync(dir)
  const env = oracleEnv(sandbox)
  const configDir = join(env.XDG_CONFIG_HOME!, 'openspec')
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, 'config.json'), JSON.stringify(CAPTURE_GLOBAL_CONFIG))
  const init = await oracle(['--no-color', 'init', '--tools', tool], sandbox, {
    runtime: 'node',
    cwd: dir,
    env: { USERPROFILE: env.HOME! },
  })
  expect(init.exitCode).toBe(0)
  return { sandbox, dir }
}

/** `cospec init --harness <tool>`: the same project, written by cospec. */
async function cospecProject(tool: string): Promise<Project & { env: Record<string, string> }> {
  const sandbox = mkTempRepo()
  const dir = mkTempRepo({ git: true })
  const env = oracleEnv(sandbox)
  const init = await cospec(['init', '--harness', tool, '--no-gate', '--yes'], { cwd: dir, env })
  expect(init.exitCode).toBe(0)
  return { sandbox, dir, env }
}

const updateBinary = (p: Project) =>
  oracle(['--no-color', 'update'], p.sandbox, { runtime: 'node', cwd: p.dir })

describe.skipIf(!CAN_LOCK)(
  'a skill nobody may read: the binary fails the tool, cospec the file',
  () => {
    const skill = '.claude/skills/openspec-explore/SKILL.md'
    const cospecSkill = '.claude/skills/cospec-explore/SKILL.md'

    test('the binary: `Failed: <Tool>`, the errno, exit 1', async () => {
      const p = await upstreamProject('claude')
      chmodSync(join(p.dir, skill), 0)
      try {
        const run = await updateBinary(p)
        expect(run.exitCode).toBe(1)
        expect(run.stdout).toMatch(/✗ Failed: Claude Code \(EACCES: permission denied/)
        expect(run.stdout).toContain(skill)
      } finally {
        chmodSync(join(p.dir, skill), 0o644)
      }
    }, 120_000)

    test('cospec: the file is listed with the code, the rest is written, exit 1', async () => {
      const p = await cospecProject('claude')
      chmodSync(join(p.dir, cospecSkill), 0)
      try {
        const run = await cospec(['update', '--json'], { cwd: p.dir, env: p.env })
        expect(run.exitCode).toBe(1)
        expect(run.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
        const doc = JSON.parse(run.stdout) as { failed: { path: string; error: string }[] }
        expect(doc.failed.map((f) => f.path)).toEqual([cospecSkill])
        expect(doc.failed[0]!.error).toStartWith('EACCES')
      } finally {
        chmodSync(join(p.dir, cospecSkill), 0o644)
      }
    }, 120_000)
  },
)

describe.skipIf(!CAN_LOCK)(
  'a config.yaml nobody may read is ignored with a warning, exit 0',
  () => {
    test('the binary: `could not parse … ignoring it`, exit 0', async () => {
      const p = await upstreamProject('github-copilot')
      chmodSync(join(p.dir, 'openspec/config.yaml'), 0)
      try {
        const run = await updateBinary(p)
        expect(run.exitCode).toBe(0)
        expect(run.stderr).toMatch(/Warning: could not parse .*openspec\/config\.yaml \(EACCES/)
        expect(run.stderr).toContain('; ignoring it.')
      } finally {
        chmodSync(join(p.dir, 'openspec/config.yaml'), 0o644)
      }
    }, 120_000)

    test('cospec says the same sentence and exits 0', async () => {
      const p = await cospecProject('github-copilot')
      chmodSync(join(p.dir, 'openspec/config.yaml'), 0)
      try {
        const run = await cospec(['update'], { cwd: p.dir, env: p.env })
        expect(run.exitCode).toBe(0)
        expect(run.stderr).toMatch(/Warning: could not parse .*openspec\/config\.yaml \(EACCES/)
        expect(run.stderr).toContain('; ignoring it.')
      } finally {
        chmodSync(join(p.dir, 'openspec/config.yaml'), 0o644)
      }
    }, 120_000)
  },
)

describe.skipIf(!CAN_LOCK)('a shared-root marker nobody may read', () => {
  test('the binary reads no signal and carries on silently, exit 0', async () => {
    const p = await upstreamProject('codex')
    const marker = join(p.dir, '.agents/skills/.openspec-target')
    expect(existsSync(marker)).toBe(true)
    chmodSync(marker, 0)
    try {
      const run = await updateBinary(p)
      expect(run.exitCode).toBe(0)
      expect(`${run.stdout}${run.stderr}`).not.toContain('EACCES')
    } finally {
      chmodSync(marker, 0o644)
    }
  }, 120_000)

  test('cospec refuses to guess the writer: it lists the marker and renders nothing there', async () => {
    const p = await cospecProject('agents')
    const marker = join(p.dir, '.agents/skills/.cospec-target')
    const skill = join(p.dir, '.agents/skills/cospec-explore/SKILL.md')
    const before = readFileSync(skill, 'utf8')
    writeFileSync(skill, before.replace(/cospec@[\d.]+/, 'cospec@0.0.1'))
    chmodSync(marker, 0)
    try {
      const run = await cospec(['update', '--json'], { cwd: p.dir, env: p.env })
      expect(run.exitCode).toBe(1)
      const doc = JSON.parse(run.stdout) as { failed: { path: string }[] }
      expect(doc.failed.map((f) => f.path)).toContain('.agents/skills/.cospec-target')
      expect(readFileSync(skill, 'utf8')).toContain('cospec@0.0.1')
    } finally {
      chmodSync(marker, 0o644)
    }
  }, 120_000)
})

describe.skipIf(!CAN_LOCK)('a legacy file nobody may read, with a copy where it moves to', () => {
  const legacy = '.kimi/skills/openspec-explore/SKILL.md'
  const current = '.kimi-code/skills/openspec-explore/SKILL.md'

  /** The legacy copy of the destination's text, mode 000. */
  function plantLegacy(dir: string): string {
    mkdirSync(join(dir, '.kimi/skills/openspec-explore'), { recursive: true })
    writeFileSync(join(dir, legacy), readFileSync(join(dir, current), 'utf8'))
    chmodSync(join(dir, legacy), 0)
    return join(dir, legacy)
  }

  test('the binary keeps it as a file that differs and exits 0', async () => {
    const p = await upstreamProject('kimi')
    const file = plantLegacy(p.dir)
    try {
      const run = await updateBinary(p)
      expect(run.exitCode).toBe(0)
      expect(run.stdout).toMatch(
        /Left 1 file in \.kimi\/ that differs from the copy in \.kimi-code\//,
      )
      expect(existsSync(file)).toBe(true)
    } finally {
      chmodSync(file, 0o644)
    }
  }, 120_000)

  test('cospec keeps it too, and lists it with the code instead of calling it different', async () => {
    const p = await cospecProject('kimi')
    // cospec writes its own skills; the legacy file and its destination are OpenSpec's.
    mkdirSync(join(p.dir, '.kimi-code/skills/openspec-explore'), { recursive: true })
    writeFileSync(join(p.dir, current), '---\nname: openspec-explore\n---\nBody.\n')
    const file = plantLegacy(p.dir)
    try {
      const run = await cospec(['update', '--json'], { cwd: p.dir, env: p.env })
      expect(run.stderr).not.toMatch(/^cospec: E[A-Z]+:/m)
      const doc = JSON.parse(run.stdout) as { failed: { path: string; error: string }[] }
      expect(doc.failed.map((f) => f.path)).toEqual([legacy])
      expect(doc.failed[0]!.error).toStartWith('EACCES')
      expect(run.exitCode).toBe(1)
      expect(existsSync(file)).toBe(true)
      expect(existsSync(join(p.dir, current))).toBe(true)
    } finally {
      chmodSync(file, 0o644)
    }
  }, 120_000)
})

/** Opt out of the Copilot cloud files, as a person editing `config.yaml` does. */
function optOut(dir: string): void {
  const config = join(dir, 'openspec/config.yaml')
  writeFileSync(
    config,
    readFileSync(config, 'utf8').replace('cloudAgent: true', 'cloudAgent: false'),
  )
}

describe.skipIf(!CAN_LOCK)('an opted-out Copilot cloud workflow nobody may read', () => {
  const workflow = '.github/workflows/copilot-setup-steps.yml'

  test('the binary warns once, exits 0 and keeps the workflow it could not read', async () => {
    const p = await upstreamProject('github-copilot')
    // Upstream's init writes the cloud files only with the flag; set the same project up by hand.
    const init = await oracle(
      ['--no-color', 'init', '--tools', 'github-copilot', '--copilot-cloud'],
      p.sandbox,
      {
        runtime: 'node',
        cwd: p.dir,
      },
    )
    expect(init.exitCode).toBe(0)
    optOut(p.dir)
    chmodSync(join(p.dir, workflow), 0)
    try {
      const run = await updateBinary(p)
      expect(run.exitCode).toBe(0)
      expect(run.stderr).toMatch(/Warning: failed to sync Copilot cloud agent files: EACCES/)
      expect(existsSync(join(p.dir, workflow))).toBe(true)
    } finally {
      chmodSync(join(p.dir, workflow), 0o644)
    }
  }, 120_000)

  test('cospec warns once, exits 0, keeps the workflow and its record; a plan fails instead', async () => {
    const sandbox = mkTempRepo()
    const dir = mkTempRepo({ git: true })
    const env = oracleEnv(sandbox)
    const init = await cospec(
      ['init', '--harness', 'github-copilot', '--copilot-cloud', '--no-gate', '--yes'],
      {
        cwd: dir,
        env,
      },
    )
    expect(init.exitCode).toBe(0)
    optOut(dir)
    chmodSync(join(dir, workflow), 0)
    try {
      // The binary has no plan; cospec's never calls a file it could not read current.
      const check = await cospec(['update', '--check'], { cwd: dir, env })
      expect(check.exitCode).toBe(1)
      expect(check.stdout).not.toContain('no drift')
      expect(check.stdout).toContain(workflow)
      const run = await cospec(['update'], { cwd: dir, env })
      expect(run.exitCode).toBe(0)
      expect(run.stderr).toMatch(/Warning: failed to sync Copilot cloud agent files: EACCES/)
      expect(existsSync(join(dir, workflow))).toBe(true)
      expect(readFileSync(join(dir, 'openspec/.cospec-manifest.json'), 'utf8')).toContain(workflow)
    } finally {
      chmodSync(join(dir, workflow), 0o644)
    }
  }, 120_000)
})
