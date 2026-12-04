// Task 1.1-1.3 of installation-discovery: the shared discovery walk, the settings source and
// the choice among candidates. Temp trees only; `readGlobalConfig` runs the real
// `openspec config path` with XDG_CONFIG_HOME pointed at a temp dir.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readGlobalSettings, settingsSource } from '../../../src/core/global-profile.ts'
import {
  canPromptInstallation,
  chooseInstallation,
  installationDocument,
  installationLines,
  type InstallationSettings,
  othersNotice,
} from '../../../src/core/installation.ts'
import { findInstallations, readGlobalConfig, resolveRoot } from '../../../src/core/root.ts'

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-installs-')))
  temps.push(dir)
  return dir
}

/** An installation (a config-only `openspec/`) at `dir`. */
function install(dir: string, shape: 'config' | 'bare' | 'planning' = 'config'): void {
  mkdirSync(join(dir, 'openspec'), { recursive: true })
  if (shape === 'config') writeFileSync(join(dir, 'openspec', 'config.yaml'), 'schema: feat\n')
  if (shape === 'planning') mkdirSync(join(dir, 'openspec', 'changes'))
}

/** A nested git checkout marker: a worktree's `.git` is a file. */
function checkout(dir: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '.git'), 'gitdir: /elsewhere\n')
}

describe('findInstallations', () => {
  test('lists every qualifying root nearest first and marks other checkouts', () => {
    const repo = tempDir()
    install(repo)
    checkout(repo)
    const wt = join(repo, '.worktrees', 'feat')
    checkout(wt)
    install(wt, 'planning')
    const deep = join(wt, 'src', 'deep')
    mkdirSync(deep, { recursive: true })
    expect(findInstallations(deep)).toEqual([
      { path: wt, otherCheckout: false },
      { path: repo, otherCheckout: true },
    ])
  })

  test('a worktree without openspec reaches the parent, labelled another checkout', () => {
    const repo = tempDir()
    install(repo)
    checkout(repo)
    const wt = join(repo, '.worktrees', 'feat')
    checkout(wt)
    expect(findInstallations(wt)).toEqual([{ path: repo, otherCheckout: true }])
  })

  test('a plain subdirectory of the root is the same checkout', () => {
    const repo = tempDir()
    install(repo)
    checkout(repo)
    const sub = join(repo, 'a', 'b')
    mkdirSync(sub, { recursive: true })
    expect(findInstallations(sub)).toEqual([{ path: repo, otherCheckout: false }])
  })

  test('a bare openspec/ is skipped and a config-only root counts', () => {
    const outer = tempDir()
    install(outer, 'config')
    const inner = join(outer, 'inner')
    install(inner, 'bare')
    expect(findInstallations(inner)).toEqual([{ path: outer, otherCheckout: false }])
    expect(findInstallations(outer)).toEqual([{ path: outer, otherCheckout: false }])
  })

  test('the first entry is the root root selection picks', async () => {
    const repo = tempDir()
    install(repo)
    checkout(repo)
    const wt = join(repo, '.worktrees', 'feat')
    checkout(wt)
    install(wt, 'planning')
    const deep = join(wt, 'src', 'deep')
    mkdirSync(deep, { recursive: true })
    for (const cwd of [repo, wt, deep, join(repo, '.worktrees')]) {
      const root = await resolveRoot({ cwd, flags: {} })
      expect(root.source).toBe('nearest')
      expect(findInstallations(cwd)[0]?.path).toBe(root.base)
    }
  })

  test('nothing qualifying gives an empty list', () => {
    expect(findInstallations(tempDir())).toEqual([])
  })
})

const NOTHING: InstallationSettings = { global: {}, configPath: '/cfg/config.json' }
const GLOBAL: InstallationSettings = {
  global: { profile: 'core', delivery: 'skills' },
  configPath: '/cfg/config.json',
}
const TWO = [
  { path: '/wt', otherCheckout: false },
  { path: '/repo', otherCheckout: true },
]

/** An `ask` answering from `answers`, then end of input; records each question. */
function answers(...lines: (string | undefined)[]): {
  ask: (q: string) => string | undefined
  asked: string[]
  out: string[]
  write: (t: string) => void
} {
  const asked: string[] = []
  const out: string[] = []
  const queue = [...lines]
  return {
    ask: (q) => {
      asked.push(q)
      return queue.shift()
    },
    asked,
    out,
    write: (t) => void out.push(t),
  }
}

describe('chooseInstallation', () => {
  const base = { cwd: '/wt', found: TWO, settings: NOTHING, prompt: true }

  test('an empty answer picks the nearest', () => {
    const a = answers('')
    expect(chooseInstallation({ ...base, ask: a.ask, write: a.write })).toEqual({
      path: '/wt',
      chosenBy: 'prompt',
      found: TWO,
    })
    const listing = a.out.join('')
    expect(listing).toContain('1) /wt\n')
    expect(listing).toContain('2) /repo  (another git checkout)\n')
    expect(a.asked).toEqual(['Which installation? [1]'])
  })

  test('a number picks that candidate', () => {
    const a = answers('2')
    expect(chooseInstallation({ ...base, ask: a.ask, write: a.write }).path).toBe('/repo')
  })

  test('an invalid answer re-asks, then the next answer is honoured', () => {
    const a = answers('x', '9', '2')
    const choice = chooseInstallation({ ...base, ask: a.ask, write: a.write })
    expect(choice).toMatchObject({ path: '/repo', chosenBy: 'prompt' })
    expect(a.asked).toHaveLength(3)
    expect(a.out.filter((t) => t === 'Enter a number from 1 to 2.\n')).toHaveLength(2)
  })

  test('end of input falls back to the nearest, as an unasked choice', () => {
    const a = answers(undefined)
    const choice = chooseInstallation({ ...base, ask: a.ask, write: a.write })
    expect(choice).toMatchObject({ path: '/wt', chosenBy: 'nearest' })
    expect(othersNotice(choice, 'cospec update <path>')).not.toEqual([])
  })

  test('the global line is listed when the global config sets a profile or delivery', () => {
    const a = answers('')
    chooseInstallation({ ...base, settings: GLOBAL, ask: a.ask, write: a.write })
    expect(a.out.join('')).toContain(
      'Global settings: /cfg/config.json (profile core; delivery skills)',
    )
    const b = answers('')
    chooseInstallation({ ...base, ask: b.ask, write: b.write })
    expect(b.out.join('')).not.toContain('Global settings')
  })

  test('no prompt acts on the nearest and never asks', () => {
    const a = answers('2')
    const choice = chooseInstallation({ ...base, prompt: false, ask: a.ask, write: a.write })
    expect(choice).toMatchObject({ path: '/wt', chosenBy: 'nearest' })
    expect(a.asked).toEqual([])
  })

  test('a single candidate is acted on without a prompt', () => {
    const a = answers('2')
    const one = [{ path: '/repo', otherCheckout: false }]
    const choice = chooseInstallation({ ...base, found: one, ask: a.ask, write: a.write })
    expect(choice).toEqual({ path: '/repo', chosenBy: 'nearest', found: one })
    expect(a.asked).toEqual([])
  })

  test('no candidate: the cwd when it holds an openspec/ of its own, else none', () => {
    const bare = tempDir()
    install(bare, 'bare')
    expect(chooseInstallation({ ...base, cwd: bare, found: [] })).toEqual({
      path: bare,
      chosenBy: 'nearest',
      found: [],
    })
    expect(chooseInstallation({ ...base, cwd: tempDir(), found: [] })).toMatchObject({
      path: null,
      chosenBy: 'none',
    })
  })
})

describe('installation output', () => {
  test('the notice names the nearest, the others and the remedy', () => {
    const choice = { path: '/wt', chosenBy: 'nearest' as const, found: TWO }
    expect(othersNotice(choice, 'cospec doctor --cwd <path>')).toEqual([
      'cospec: 2 installations found; acting on the nearest, /wt. Also found:',
      '  /repo  (another git checkout)',
      'To act on another, run `cospec doctor --cwd <path>`',
    ])
    expect(othersNotice({ ...choice, chosenBy: 'prompt' }, 'x')).toEqual([])
    expect(othersNotice({ ...choice, found: TWO.slice(0, 1) }, 'x')).toEqual([])
  })

  test('the header lines label another checkout and name the settings source', () => {
    const parent = { path: '/repo', chosenBy: 'nearest' as const, found: TWO.slice(1) }
    expect(installationLines(parent, NOTHING)).toEqual([
      'Installation: /repo (another git checkout)',
      'Settings: project defaults (nothing set in /cfg/config.json)',
    ])
    expect(installationLines({ path: '/wt', chosenBy: 'path', found: [] }, GLOBAL)).toEqual([
      'Installation: /wt',
      'Settings: machine-global config /cfg/config.json (profile core; delivery skills)',
    ])
  })

  test('the JSON value carries the choice and the settings source', () => {
    expect(installationDocument({ path: '/wt', chosenBy: 'prompt', found: TWO }, GLOBAL)).toEqual({
      path: '/wt',
      chosenBy: 'prompt',
      found: TWO,
      settings: { source: 'global', config: '/cfg/config.json' },
    })
  })
})

describe('canPromptInstallation', () => {
  const tty = { stdin: true, stdout: true }
  test('needs both streams on a terminal and neither CI nor OPEN_SPEC_INTERACTIVE=0', () => {
    expect(canPromptInstallation({ json: false, check: false }, {}, tty)).toBe(true)
    expect(
      canPromptInstallation({ json: false, check: false }, {}, { ...tty, stdout: false }),
    ).toBe(false)
    expect(canPromptInstallation({ json: false, check: false }, {}, { ...tty, stdin: false })).toBe(
      false,
    )
    expect(canPromptInstallation({ json: false, check: false }, { CI: '1' }, tty)).toBe(false)
    expect(
      canPromptInstallation({ json: false, check: false }, { OPEN_SPEC_INTERACTIVE: '0' }, tty),
    ).toBe(false)
    expect(canPromptInstallation({ json: true, check: false }, {}, tty)).toBe(false)
    expect(canPromptInstallation({ json: false, check: true }, {}, tty)).toBe(false)
  })
})

describe('settings source', () => {
  test('a workflows key alone is not a choice', () => {
    expect(settingsSource({ workflows: ['apply'] })).toBe('project')
    expect(settingsSource({})).toBe('project')
    expect(settingsSource({ profile: 'core' })).toBe('global')
    expect(settingsSource({ delivery: 'both' })).toBe('global')
  })

  async function withXdg<T>(fn: (xdg: string) => Promise<T>): Promise<T> {
    const xdg = tempDir()
    const prev = process.env.XDG_CONFIG_HOME
    process.env.XDG_CONFIG_HOME = xdg
    try {
      return await fn(xdg)
    } finally {
      if (prev === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = prev
    }
  }

  test('readGlobalConfig returns the path with no document when the file is missing', async () => {
    await withXdg(async (xdg) => {
      const result = await readGlobalConfig(tmpdir())
      expect(result.path).toBe(join(xdg, 'openspec', 'config.json'))
      expect(result.document).toBeUndefined()
    })
  })

  test('readGlobalSettings returns the settings and the config path', async () => {
    await withXdg(async (xdg) => {
      mkdirSync(join(xdg, 'openspec'))
      const path = join(xdg, 'openspec', 'config.json')
      writeFileSync(path, JSON.stringify({ delivery: 'skills', workflows: ['apply'] }))
      const { global, configPath } = await readGlobalSettings(tmpdir())
      expect(configPath).toBe(path)
      expect(global).toEqual({ delivery: 'skills', workflows: ['apply'] })
      expect(settingsSource(global)).toBe('global')
    })
  })
})
