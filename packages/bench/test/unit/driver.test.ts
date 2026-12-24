import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  baseAgentEnv,
  descendantsOf,
  installedSkills,
  killProcessesIn,
  parseLsofCwds,
  parseProcessTable,
  processTable,
  readLines,
  stopTree,
  workflowSystemPrompt,
} from '../../src/driver.ts'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bench-driver-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

// The sentence is the fix for the harness measuring nothing: without it, neither
// arm has any reason to use its spec-driven workflow at all. These checks guard
// the properties that make it fair: it names neither tool, takes no arm, and says
// the same thing to both harnesses.
describe('workflowSystemPrompt', () => {
  test.each(['claude', 'codex'] as const)('%s: names neither cospec nor openspec', (harness) => {
    const lower = workflowSystemPrompt(harness).toLowerCase()
    expect(lower).not.toContain('cospec')
    expect(lower).not.toContain('openspec')
  })

  test('differs between harnesses only in where the skills are', () => {
    const claude = workflowSystemPrompt('claude')
    expect(claude).toContain('.claude/skills')
    expect(workflowSystemPrompt('codex')).toBe(claude.replace('.claude/skills', '.agents/skills'))
  })

  test('is a nudge, not a second task prompt', () => {
    expect(workflowSystemPrompt('claude')).toContain('validate')
    expect(workflowSystemPrompt('claude').length).toBeLessThan(400)
  })
})

describe('installedSkills', () => {
  test('lists the skill directories of the harness, and none when the root is missing', () => {
    const dir = tempDir()
    mkdirSync(join(dir, '.agents/skills/b-skill'), { recursive: true })
    mkdirSync(join(dir, '.agents/skills/a-skill'))
    writeFileSync(join(dir, '.agents/skills/.cospec-target'), 'codex')
    expect(installedSkills(dir, 'codex')).toEqual(['a-skill', 'b-skill'])
    expect(installedSkills(dir, 'claude')).toEqual([])
  })
})

describe('baseAgentEnv', () => {
  test('puts binDir first on PATH and homeDir in ZDOTDIR, leaving HOME alone', () => {
    const env = baseAgentEnv(
      { PATH: '/usr/bin:/bin', HOME: '/home/op', ZDOTDIR: '/home/op/.zsh' },
      { binDir: '/cell/bin', homeDir: '/cell/home' },
    )
    expect(env).toEqual({
      PATH: '/cell/bin:/usr/bin:/bin',
      HOME: '/home/op',
      ZDOTDIR: '/cell/home',
    })
  })

  test("drops the judge's keys, Codex's keys and an enclosing Claude Code session", () => {
    const env = baseAgentEnv(
      {
        DEEPSEEK_API_KEY: 'x',
        DEEPSEEK_BASE_URL: 'x',
        OPENAI_API_KEY: 'x',
        CODEX_API_KEY: 'x',
        CODEX_ACCESS_TOKEN: 'x',
        CLAUDECODE: '1',
        CLAUDE_CODE_SESSION_ID: 'x',
        CLAUDE_CODE_MESSAGING_TOKEN: 'x',
        CLAUDE_CONFIG_DIR: '/accounts/a',
        CLAUDE_CODE_OAUTH_TOKEN: 'login',
        CODEX_HOME: '/accounts/b',
        LANG: 'C',
      },
      {},
    )
    expect(env).toEqual({
      CLAUDE_CONFIG_DIR: '/accounts/a',
      CLAUDE_CODE_OAUTH_TOKEN: 'login',
      CODEX_HOME: '/accounts/b',
      LANG: 'C',
    })
  })
})

describe('process listings', () => {
  test('parses ps rows and walks every generation below a pid', () => {
    const table = parseProcessTable(
      [
        '    1     0 Tue Dec 23 09:00:00 2026',
        '  100     1 Tue Dec 23 10:00:00 2026',
        '  101   100 Tue Dec 23 10:00:01 2026',
        '  102   101 Tue Dec 23 10:00:02 2026',
        '  200     1 Tue Dec 23 10:00:03 2026',
        '',
      ].join('\n'),
    )
    expect(table).toHaveLength(5)
    expect(table[2]).toEqual({ pid: 101, ppid: 100, started: 'Tue Dec 23 10:00:01 2026' })
    expect(descendantsOf(100, table).map((row) => row.pid)).toEqual([101, 102])
  })

  test('parses lsof field output', () => {
    expect(parseLsofCwds('p12\nfcwd\nn/tmp/a\np13\nfcwd\nn/tmp/b c\n')).toEqual([
      { pid: 12, cwd: '/tmp/a' },
      { pid: 13, cwd: '/tmp/b c' },
    ])
  })
})

describe('killProcessesIn', () => {
  test('kills what runs in the sandbox, nested or not, and nothing beside it', async () => {
    const root = realpathSync(tempDir())
    const sandbox = join(root, 'project')
    const sibling = join(root, 'project-2')
    mkdirSync(join(sandbox, 'src'), { recursive: true })
    mkdirSync(sibling)
    const inside = Bun.spawn(['sleep', '60'], { cwd: join(sandbox, 'src') })
    const beside = Bun.spawn(['sleep', '60'], { cwd: sibling })
    try {
      await killProcessesIn(sandbox)
      await inside.exited
      expect(inside.signalCode).toBe('SIGKILL')
      expect(beside.exitCode).toBeNull()
      expect(beside.signalCode).toBeNull()
    } finally {
      inside.kill('SIGKILL')
      beside.kill('SIGKILL')
      await beside.exited
    }
  })
})

describe('readLines', () => {
  test('joins a line split across chunks, mid-character too, and gives an unterminated last one', async () => {
    const bytes = new TextEncoder().encode('one\ntwo é\nlast')
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
        controller.close()
      },
    })
    const lines: string[] = []
    await readLines(stream, (line) => lines.push(line))
    expect(lines).toEqual(['one', 'two é', 'last'])
  })
})

describe('stopTree', () => {
  test('kills a child that ignores the interrupt, and what it started', async () => {
    const child = Bun.spawn(['sh', '-c', 'trap "" INT; sleep 60 & echo $!; wait; wait'], {
      stdout: 'pipe',
    })
    const reader = child.stdout.getReader()
    const pid = Number(new TextDecoder().decode((await reader.read()).value))
    expect(pid).toBeGreaterThan(0)
    await stopTree(child, 100)
    await child.exited
    expect(child.signalCode).toBe('SIGKILL')
    expect((await processTable()).some((row) => row.pid === pid)).toBe(false)
  })
})
