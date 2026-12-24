import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  type ClaudeInit,
  isolationRefusal,
  parseClaudeLine,
  removeAccountTraces,
} from '../../src/claude-cli.ts'

const FIXTURE = join(import.meta.dir, '../fixtures/claude-stream.jsonl')
const recorded = parseClaudeLine(readFileSync(FIXTURE, 'utf8').split('\n')[0] ?? '') as ClaudeInit

let root: string
let dirs: { configDir: string; projectDir: string }
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bench-claude-'))
  dirs = { configDir: join(root, 'account'), projectDir: join(root, 'project') }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function put(...path: string[]): void {
  const file = join(root, ...path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'x')
}

describe('parseClaudeLine', () => {
  test('reads a JSON event and rejects anything else', () => {
    expect(parseClaudeLine('{"type":"result"}')).toMatchObject({ type: 'result' })
    expect(parseClaudeLine('Warning: something')).toBeUndefined()
    expect(parseClaudeLine('12')).toBeUndefined()
  })
})

describe('isolationRefusal', () => {
  const refusal = (extra: object) => isolationRefusal({ ...recorded, ...extra }, dirs)

  test('passes everything that ships: tools, bundled skills, agents, built-in plugins', () => {
    expect(recorded.tools).toContain('Workflow')
    // Denied for some values only, so being offered them is no failure.
    expect(recorded.tools).toEqual(expect.arrayContaining(['SendMessage', 'Skill', 'Task']))
    expect(recorded.skills).toContain('code-review')
    expect(recorded.plugins.length).toBeGreaterThan(0)
    expect(isolationRefusal(recorded, dirs)).toBeUndefined()
  })

  test.each([
    ['an MCP server', { mcp_servers: [{ name: 'private-name' }] }, '1 MCP server'],
    ['a connector tool', { tools: ['Bash', 'mcp__private-name__x'] }, '1 MCP tool'],
    ['a plugin', { plugins: [{ source: 'private-name@synced' }] }, '1 plugin'],
    ['a plugin skill', { skills: ['private-name:a', 'private-name:b'] }, '2 skills'],
    ['a plugin agent', { agents: ['private-name:a'] }, '1 agent'],
  ])('refuses %s, naming the kind and not the item', (_kind, extra, expected) => {
    const reason = refusal(extra)
    expect(reason).toContain(expected)
    expect(reason).not.toContain('private-name')
  })

  test.each([
    'ListAgents',
    'SavePlugin',
    'PublishPlugin',
    'ShareOnboardingGuide',
    'PushNotification',
    'RemoteTrigger',
  ])("refuses a run offered %s, which reaches the operator's sessions or account", (tool) => {
    expect(refusal({ tools: [...recorded.tools, tool] })).toEndWith(`in reach: ${tool} offered`)
  })

  test("refuses the operator's own skill, agent and command, known from the account home", () => {
    put('account', 'skills/mine/SKILL.md')
    put('account', 'agents/team/helper.md')
    put('account', 'commands/git/tidy.md')
    expect(isolationRefusal(recorded, dirs)).toBeUndefined()
    expect(refusal({ skills: ['mine'], slash_commands: ['mine'] })).toEndWith(': 1 skill')
    expect(refusal({ agents: ['helper'] })).toEndWith(': 1 agent')
    expect(refusal({ slash_commands: ['git:tidy'] })).toEndWith(': 1 command')
  })

  test("keeps the sandbox's own when the operator has one of the same name", () => {
    put('account', 'skills/openspec-propose/SKILL.md')
    expect(isolationRefusal(recorded, dirs)).toContain('1 skill')
    put('project', '.claude/skills/openspec-propose/SKILL.md')
    expect(isolationRefusal(recorded, dirs)).toBeUndefined()
  })

  test('refuses an init event that no longer reports what the check reads', () => {
    expect(refusal({ plugins: undefined, mcp_servers: undefined })).toBe(
      'the init event has no mcp_servers, plugins',
    )
  })
})

describe('removeAccountTraces', () => {
  test('ignores a session id that is not one, so it cannot name another path', async () => {
    mkdirSync(dirs.projectDir)
    put('account', 'session-env/keep/file')
    await removeAccountTraces(dirs.configDir, dirs.projectDir, ['', '.', '../session-env', 'keep'])
    expect(existsSync(join(root, 'account/session-env/keep/file'))).toBe(true)
  })
})
