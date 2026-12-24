// `commands/completion.ts` unit tests (task 3.1): the shell resolver per
// operation, and the install and uninstall output, prompt and exit codes. Every
// case that installs or uninstalls passes a temporary home and an environment
// object as dependencies, so none can reach the real home; the spawned-CLI
// round trips live in test/integration/completion-install.test.ts behind the
// home sandbox helper.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { CommandContext } from '../../../src/cli.ts'
import {
  type CompletionDeps,
  detectShell,
  renderCompletion,
  resolveShell,
  run,
  runInstall,
  runUninstall,
  SUPPORTED_SHELLS,
} from '../../../src/commands/completion.ts'
import { commandRow, parseCommandArgs } from '../../../src/core/command-table.ts'
import {
  CMD_EXE,
  CMD_EXE_FROM_POWERSHELL,
  MACHINE_MODULES,
  NO_POWERSHELL_ON_WINDOWS,
  POWERSHELL_ON_WINDOWS,
  withFolder,
} from '../../fixtures/windows-environments.ts'

const homes: string[] = []

function mkHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-completion-cmd-'))
  homes.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of homes) rmSync(dir, { recursive: true, force: true })
})

function deps(home: string, over: Partial<CompletionDeps> = {}): CompletionDeps {
  return {
    env: { SHELL: '/bin/zsh' },
    home,
    platform: 'linux',
    now: () => new Date('2026-05-06T07:08:09.123Z'),
    bashCompletionDirs: [],
    stdinIsTTY: false,
    ...over,
  }
}

const SHELLS = ['bash', 'zsh', 'fish', 'powershell'] as const

/** Every path under `home`, each file with its bytes. */
function snapshot(home: string): [string, string | null][] {
  return (readdirSync(home, { recursive: true }) as string[]).toSorted().map((path) => {
    const full = join(home, path)
    return [path, lstatSync(full).isFile() ? readFileSync(full, 'base64') : null]
  })
}

describe('SUPPORTED_SHELLS and detectShell', () => {
  test('powershell joins the supported shells', () => {
    expect(SUPPORTED_SHELLS).toEqual(['bash', 'zsh', 'fish', 'powershell'])
  })

  test('$SHELL names the shell, a login dash is stripped', () => {
    expect(detectShell({ SHELL: '/bin/zsh' }, 'linux')).toBe('zsh')
    expect(detectShell({ SHELL: '-bash' }, 'linux')).toBe('bash')
    expect(detectShell({ SHELL: '/usr/local/bin/fish' }, 'linux')).toBe('fish')
    expect(detectShell({ SHELL: '/usr/bin/pwsh' }, 'linux')).toBeUndefined()
    expect(detectShell({}, 'linux')).toBeUndefined()
  })

  test('PSModulePath resolves powershell only when $SHELL is unset', () => {
    expect(detectShell({ PSModulePath: '/m' }, 'linux')).toBe('powershell')
    expect(detectShell({ SHELL: '', PSModulePath: '/m' }, 'linux')).toBe('powershell')
    expect(detectShell({ SHELL: '/bin/tcsh', PSModulePath: '/m' }, 'linux')).toBeUndefined()
    expect(detectShell({ SHELL: '/bin/zsh', PSModulePath: '/m' }, 'linux')).toBe('zsh')
    expect(detectShell({ PSModulePath: '' }, 'linux')).toBeUndefined()
  })

  test.each(NO_POWERSHELL_ON_WINDOWS)('win32, no PowerShell: %s', (_name, env) => {
    expect(detectShell(env, 'win32')).toBeUndefined()
  })

  test.each(POWERSHELL_ON_WINDOWS)('win32, PowerShell: %s', (_name, env) => {
    expect(detectShell(env, 'win32')).toBe('powershell')
  })

  test.each([
    ['a folder only ending in PowerShell', withFolder('C:\\Tools\\NotPowerShell\\Modules')],
    ['a folder inside a Modules folder', withFolder('D:\\PowerShell\\Modules\\Pester')],
    ['Program Files (x86) on D:', withFolder('D:\\Program Files (x86)\\A\\PowerShell\\Modules')],
    [
      'a moved ProgramFiles(x86)',
      { 'ProgramFiles(x86)': 'E:\\x86', PSModulePath: 'E:\\x86\\PowerShell\\Modules' },
    ],
    [
      'a moved ProgramW6432',
      { ProgramW6432: 'E:\\x64', PSModulePath: 'E:\\x64\\PowerShell\\Modules' },
    ],
  ] as const)('win32, not a per-user folder: %s', (_name, env) => {
    expect(detectShell(env, 'win32')).toBeUndefined()
  })

  test.each([
    // An empty prefix would exclude every network share.
    [
      'an empty ProgramFiles',
      { ProgramFiles: '', PSModulePath: '\\\\srv\\u\\PowerShell\\Modules' },
    ],
    ['a space around an entry', { PSModulePath: `${MACHINE_MODULES}; D:\\PowerShell\\Modules ` }],
  ] as const)('win32, still a per-user folder: %s', (_name, env) => {
    expect(detectShell(env, 'win32')).toBe('powershell')
  })

  // The known limit: the child inherits the session's value, so nothing the rule
  // reads tells it from the session itself.
  test('win32, cmd.exe started from PowerShell reads as powershell', () => {
    expect(detectShell(CMD_EXE_FROM_POWERSHELL, 'win32')).toBe('powershell')
  })

  test.each(['darwin', 'linux'] as const)('pwsh on %s is detected', (platform) => {
    const base = platform === 'darwin' ? '/Users/dev' : '/home/dev'
    const env = {
      PSModulePath: `${base}/.local/share/powershell/Modules:/usr/local/share/powershell/Modules`,
    }
    expect(detectShell(env, platform)).toBe('powershell')
  })
})

describe('resolveShell', () => {
  test('an explicit argument is case-insensitive and wins over $SHELL', () => {
    expect(resolveShell('install', 'ZSH', { SHELL: '/bin/bash' }, 'linux')).toEqual({
      shell: 'zsh',
    })
    expect(resolveShell('generate', 'PowerShell', {}, 'win32')).toEqual({ shell: 'powershell' })
    expect(resolveShell('uninstall', 'fish', { SHELL: '/bin/zsh' }, 'linux')).toEqual({
      shell: 'fish',
    })
  })

  test('without an argument the environment decides', () => {
    expect(resolveShell('install', undefined, { SHELL: '-zsh' }, 'linux')).toEqual({ shell: 'zsh' })
    expect(resolveShell('install', undefined, { PSModulePath: '/m' }, 'linux')).toEqual({
      shell: 'powershell',
    })
  })

  test.each(['generate', 'install', 'uninstall'] as const)(
    '%s: an unsupported shell is refused naming all four shells',
    (operation) => {
      const form = operation === 'generate' ? 'cospec completion' : `cospec completion ${operation}`
      const result = resolveShell(operation, 'tcsh', {}, 'linux')
      expect(result).toEqual({
        error: `${form}: unsupported shell 'tcsh' (supported: bash, zsh, fish, powershell)`,
      })
    },
  )

  test.each(['generate', 'install', 'uninstall'] as const)(
    '%s: an unsupported $SHELL is refused naming all four shells and the explicit form',
    (operation) => {
      const form = operation === 'generate' ? 'cospec completion' : `cospec completion ${operation}`
      const result = resolveShell(operation, undefined, { SHELL: '/bin/tcsh' }, 'linux')
      if (!('error' in result)) throw new Error('expected a refusal')
      for (const shell of SHELLS) expect(result.error).toContain(shell)
      expect(result.error).toContain(`${form} <bash|zsh|fish|powershell>`)
    },
  )

  test('an undetectable shell is refused with the operation named', () => {
    const result = resolveShell('install', undefined, {}, 'linux')
    if (!('error' in result)) throw new Error('expected a refusal')
    expect(result.error).toContain(
      'cospec completion install: could not detect the shell from $SHELL — ',
    )
  })

  test('on win32 an unsupported $SHELL is what the refusal names, not PSModulePath', () => {
    const env = { SHELL: '/bin/tcsh', PSModulePath: MACHINE_MODULES }
    const result = resolveShell('install', undefined, env, 'win32')
    if (!('error' in result)) throw new Error('expected a refusal')
    expect(result.error).toContain(
      'cospec completion install: could not detect the shell from $SHELL — ',
    )
  })

  test('on win32 with no $SHELL the refusal says why, and names the explicit form', () => {
    const env = { SHELL: '', PSModulePath: MACHINE_MODULES }
    expect(resolveShell('install', undefined, env, 'win32')).toEqual({
      error:
        'cospec completion install: could not detect the shell: $SHELL is unset and ' +
        'PSModulePath shows no running PowerShell (cmd.exe has no completion support) — ' +
        "run 'cospec completion install <bash|zsh|fish|powershell>' " +
        '(supported: bash, zsh, fish, powershell)',
    })
  })
})

describe('runInstall: output', () => {
  test('zsh, fresh: the message, a blank line and the reload command', async () => {
    const home = mkHome()
    const out = await runInstall('zsh', false, deps(home))
    expect(out.exitCode).toBe(0)
    expect(out.stderr).toBe('')
    expect(out.stdout).toBe(
      [
        '✓ Completion script installed and .zshrc configured successfully',
        '',
        'Restart your shell or run: exec zsh',
        '',
      ].join('\n'),
    )
  })

  test('the reload command per shell', async () => {
    const reload: Record<'bash' | 'zsh' | 'powershell', string> = {
      bash: 'exec bash',
      zsh: 'exec zsh',
      powershell: '. $PROFILE',
    }
    for (const shell of ['bash', 'zsh', 'powershell'] as const) {
      const home = mkHome()
      const out = await runInstall(
        shell,
        false,
        deps(home, { env: { PROFILE: join(home, 'profile.ps1') } }),
      )
      expect(out.exitCode).toBe(0)
      expect(out.stdout).toContain(`Restart your shell or run: ${reload[shell]}`)
    }
  })

  test('fish says completions are live: no restart, fresh and up to date', async () => {
    const home = mkHome()
    const fresh = await runInstall('fish', false, deps(home))
    expect(fresh.stdout).toBe(
      [
        '✓ Completion script installed successfully for Fish',
        '',
        'Fish automatically loads completions from ~/.config/fish/completions/',
        'Completions are available immediately - no shell restart needed.',
        '',
      ].join('\n'),
    )
    const again = await runInstall('fish', false, deps(home))
    expect(again.stdout).toBe(
      [
        '✓ Completion script is already installed (up to date)',
        '',
        'The completion script is already installed and up to date.',
        'Fish automatically loads completions - they should be available immediately.',
        '',
      ].join('\n'),
    )
    for (const out of [fresh, again]) {
      expect(out.stdout).not.toContain('Restart your shell')
      expect(out.stdout).not.toContain('exec fish')
    }
  })

  test('an up-to-date script with its rc block removed reports the rc file it wrote back', async () => {
    const home = mkHome()
    await runInstall('zsh', false, deps(home))
    const rc = join(home, '.zshrc')
    writeFileSync(rc, '')
    const again = await runInstall('zsh', false, deps(home))
    expect(again.exitCode).toBe(0)
    expect(readFileSync(rc, 'utf8')).toContain('# COSPEC:START')
    expect(again.stdout).toBe(
      [
        '✓ Completion script is up to date and .zshrc configured successfully',
        `  ${rc} configured automatically`,
        '',
        'Restart your shell or run: exec zsh',
        '',
      ].join('\n'),
    )
    expect(again.stdout).not.toContain('already installed')

    const third = await runInstall('zsh', false, deps(home))
    expect(third.stdout).toContain('✓ Completion script is already installed (up to date)')
    expect(third.stdout).not.toContain('configured automatically')
  })

  test('--verbose adds the installed path and the rc file configured, plain does not', async () => {
    const home = mkHome()
    const verbose = await runInstall('zsh', true, deps(home))
    expect(verbose.stdout).toContain(
      `  Installed to: ${join(home, '.zsh', 'completions', '_cospec')}\n`,
    )
    expect(verbose.stdout).toContain(`  ${join(home, '.zshrc')} configured automatically\n`)
    const plain = await runInstall('fish', false, deps(mkHome()))
    expect(plain.stdout).not.toContain('Installed to:')
    expect(plain.stdout).not.toContain('configured automatically')
  })

  test('a second install reports the script is already installed and writes nothing', async () => {
    const home = mkHome()
    await runInstall('zsh', false, deps(home))
    const again = await runInstall('zsh', true, deps(home))
    expect(again.exitCode).toBe(0)
    expect(again.stdout).toContain('✓ Completion script is already installed (up to date)')
    expect(again.stdout).not.toContain('configured automatically')
    expect(again.stdout).not.toContain('Backup created')
  })

  test('an edited script is backed up and --verbose prints the backup path', async () => {
    const home = mkHome()
    await runInstall('fish', false, deps(home))
    const script = join(home, '.config', 'fish', 'completions', 'cospec.fish')
    writeFileSync(script, 'edited\n')
    const out = await runInstall('fish', true, deps(home))
    const backup = `${script}.backup-2026-05-06T07-08-09-123Z`
    expect(out.stdout).toContain(
      '✓ Completion script updated successfully (previous version backed up)',
    )
    expect(out.stdout).toContain(`  Backup created: ${backup}\n`)
    expect(readFileSync(backup, 'utf8')).toBe('edited\n')
  })

  test('the installed script is exactly what `cospec completion <shell>` prints', async () => {
    for (const shell of SHELLS) {
      const home = mkHome()
      const env = { PROFILE: join(home, 'pwsh', 'profile.ps1') }
      await runInstall(shell, false, deps(home, { env }))
      const files: Record<(typeof SHELLS)[number], string> = {
        bash: join(home, '.local', 'share', 'bash-completion', 'completions', 'cospec'),
        zsh: join(home, '.zsh', 'completions', '_cospec'),
        fish: join(home, '.config', 'fish', 'completions', 'cospec.fish'),
        powershell: join(home, 'pwsh', 'CospecCompletion.ps1'),
      }
      expect(readFileSync(files[shell], 'utf8')).toBe(renderCompletion(shell))
    }
  })

  test('Oh My Zsh: no rc file, and the fpath check is printed', async () => {
    const home = mkHome()
    const root = join(home, 'omz')
    const out = await runInstall('zsh', false, deps(home, { env: { ZSH: root } }))
    expect(out.stdout).toContain('✓ Completion script installed successfully for Oh My Zsh')
    expect(out.stdout).toContain('Restart your shell or run: exec zsh')
    expect(out.stdout).toContain(
      `printf '%s\\n' $fpath | grep -F '${join(root, 'custom', 'completions')}'`,
    )
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('OPENSPEC_NO_AUTO_CONFIG=1 prints the lines to add and edits nothing', async () => {
    const home = mkHome()
    const out = await runInstall(
      'zsh',
      false,
      deps(home, { env: { OPENSPEC_NO_AUTO_CONFIG: '1' } }),
    )
    expect(out.exitCode).toBe(0)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
    expect(out.stdout).toContain('✓ Completion script installed successfully for Zsh')
    expect(out.stdout).toContain(
      `To enable completions, add the following to ${join(home, '.zshrc')}:`,
    )
    expect(out.stdout).toContain(`  fpath=('${join(home, '.zsh', 'completions')}' $fpath)`)
    expect(out.stdout).toContain('  compinit')
    expect(out.stdout).toContain('Then restart your shell or run: exec zsh')
    expect(out.stdout).not.toMatch(/openspec/i)
  })

  test('an rc file that cannot be edited: reason on stderr, lines to add, exit 0', async () => {
    const home = mkHome()
    writeFileSync(join(home, '.bashrc'), '# COSPEC:START\nhalf\n')
    const out = await runInstall('bash', false, deps(home))
    expect(out.exitCode).toBe(0)
    expect(out.stderr).toContain('Warning: could not configure')
    expect(out.stderr).toContain('marker')
    expect(out.stdout).toContain(
      `To enable completions, add the following to ${join(home, '.bashrc')}:`,
    )
    expect(readFileSync(join(home, '.bashrc'), 'utf8')).toBe('# COSPEC:START\nhalf\n')
  })

  test('an unwritable script path is `✗ <reason>` on stderr, exit 1, nothing on stdout', async () => {
    const home = mkHome()
    writeFileSync(join(home, '.zsh'), 'a file where the directory belongs')
    const out = await runInstall('zsh', false, deps(home))
    expect(out.exitCode).toBe(1)
    expect(out.stdout).toBe('')
    expect(out.stderr).toMatch(/^✗ Path is not writable: /)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('no output line names openspec', async () => {
    for (const shell of SHELLS) {
      const home = mkHome()
      const out = await runInstall(
        shell,
        true,
        deps(home, { env: { PROFILE: join(home, 'p.ps1'), SHELL: '/bin/zsh' } }),
      )
      expect(out.stdout + out.stderr).not.toMatch(/openspec/i)
    }
  })
})

const never = (): Promise<string> => {
  throw new Error('the prompt must not be asked')
}

describe('runUninstall', () => {
  async function installed(shell: (typeof SHELLS)[number], home: string, env = {}): Promise<void> {
    await runInstall(shell, false, deps(home, { env }))
  }

  test('without -y and without a terminal it refuses, naming -y, and removes nothing', async () => {
    const home = mkHome()
    await installed('zsh', home)
    const out = await runUninstall('zsh', false, deps(home, { stdinIsTTY: false, ask: never }))
    expect(out.exitCode).toBe(1)
    expect(out.stdout).toBe('')
    expect(out.stderr).toContain('-y')
    expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(true)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toContain('# COSPEC:START')
  })

  test('on a terminal the answer n cancels: exit 0, nothing removed', async () => {
    const home = mkHome()
    await installed('zsh', home)
    const questions: string[] = []
    const out = await runUninstall(
      'zsh',
      false,
      deps(home, {
        stdinIsTTY: true,
        ask: (q) => {
          questions.push(q)
          return Promise.resolve('n')
        },
      }),
    )
    expect(out).toEqual({ stdout: 'Uninstall cancelled.\n', stderr: '', exitCode: 0 })
    expect(questions).toEqual([
      `Remove cospec's completion script and its ${join(home, '.zshrc')} block? (y/N) `,
    ])
    expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(true)
  })

  test('an empty answer cancels, y and YES remove', async () => {
    for (const [answer, removed] of [
      ['', false],
      ['  ', false],
      ['maybe', false],
      ['y', true],
      ['YES', true],
      [' yes ', true],
    ] as const) {
      const home = mkHome()
      await installed('zsh', home)
      const out = await runUninstall(
        'zsh',
        false,
        deps(home, { stdinIsTTY: true, ask: () => Promise.resolve(answer) }),
      )
      expect(out.exitCode).toBe(0)
      expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(!removed)
    }
  })

  test('the question names no rc file for fish and for Oh My Zsh', async () => {
    const home = mkHome()
    await installed('fish', home)
    const questions: string[] = []
    await runUninstall(
      'fish',
      false,
      deps(home, {
        stdinIsTTY: true,
        ask: (q) => {
          questions.push(q)
          return Promise.resolve('n')
        },
      }),
    )
    expect(questions).toEqual(["Remove cospec's completion script? (y/N) "])
  })

  test('-y removes without asking and says what it removed', async () => {
    const home = mkHome()
    await installed('zsh', home)
    const out = await runUninstall('zsh', true, deps(home, { ask: never }))
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toBe(
      `✓ Completion script removed from ${join(home, '.zsh', 'completions', '_cospec')}. ` +
        `Removed cospec configuration from ${join(home, '.zshrc')}\n`,
    )
    expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(false)
  })

  test('nothing installed: `✗ Completion script is not installed`, exit 1', async () => {
    const out = await runUninstall('zsh', true, deps(mkHome(), { ask: never }))
    expect(out).toEqual({
      stdout: '',
      stderr: '✗ Completion script is not installed\n',
      exitCode: 1,
    })
  })

  test('an orphaned rc block is removed although the script is gone', async () => {
    const home = mkHome()
    await installed('bash', home)
    rmSync(join(home, '.local', 'share', 'bash-completion', 'completions', 'cospec'))
    const out = await runUninstall('bash', true, deps(home))
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(`Removed cospec configuration from ${join(home, '.bashrc')}`)
    expect(readFileSync(join(home, '.bashrc'), 'utf8')).not.toContain('COSPEC')
  })

  test('a marker error is a failure, exit 1, the script already removed', async () => {
    const home = mkHome()
    await installed('zsh', home)
    writeFileSync(join(home, '.zshrc'), '# COSPEC:END\n')
    const out = await runUninstall('zsh', true, deps(home))
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toMatch(/^✗ .*\.zshrc: Invalid marker state/)
    expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(false)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('# COSPEC:END\n')
  })

  test('install then uninstall -y restores every rc file, for all four shells', async () => {
    const originals = {
      bash: 'alias ll="ls -l"\n',
      zsh: 'export A=1\n',
      fish: undefined,
      powershell: 'Set-Alias a b\r\n',
    } as const
    for (const shell of SHELLS) {
      const home = mkHome()
      const profile = join(home, 'pwsh', 'profile.ps1')
      const rc = {
        bash: join(home, '.bashrc'),
        zsh: join(home, '.zshrc'),
        fish: undefined,
        powershell: profile,
      }[shell]
      const original = originals[shell]
      if (rc !== undefined && original !== undefined) {
        mkdirSync(join(rc, '..'), { recursive: true })
        writeFileSync(rc, original)
      }
      const env = { PROFILE: profile }
      await runInstall(shell, false, deps(home, { env }))
      const out = await runUninstall(shell, true, deps(home, { env }))
      expect(out.exitCode).toBe(0)
      if (rc !== undefined && original !== undefined)
        expect(readFileSync(rc, 'utf8')).toBe(original)
      expect(existsSync(join(home, '.config', 'fish', 'config.fish'))).toBe(false)
    }
  })
})

describe('run: dispatch from the parsed command line', () => {
  function ctxFor(args: string[], over: Partial<CommandContext['flags']> = {}): CommandContext {
    const row = commandRow('completion')
    if (row?.parse !== 'table') throw new Error('no completion row')
    const parsed = parseCommandArgs(row, args)
    if (!parsed.ok) throw new Error(`refused: ${parsed.refusal.message}`)
    return {
      args,
      flags: { json: false, noColor: false, cwd: tmpdir(), ...over },
      cwd: tmpdir(),
      parsed: parsed.parsed,
    }
  }

  /** Run `fn` with stdout captured, returning what was written. */
  async function captured(fn: () => Promise<number>): Promise<{ code: number; stdout: string[] }> {
    const stdout: string[] = []
    const original = process.stdout.write
    process.stdout.write = ((chunk: unknown): boolean => {
      stdout.push(String(chunk))
      return true
    }) as typeof process.stdout.write
    try {
      return { code: await fn(), stdout }
    } finally {
      process.stdout.write = original
    }
  }

  test('`install zsh --verbose` installs and prints the verbose lines', async () => {
    const home = mkHome()
    const { code, stdout } = await captured(() =>
      run(ctxFor(['install', 'zsh', '--verbose']), deps(home)),
    )
    expect(code).toBe(0)
    expect(stdout.join('')).toContain('Installed to:')
    expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(true)
  })

  test('`install` with no shell resolves it from the environment', async () => {
    const home = mkHome()
    const { code } = await captured(() =>
      run(ctxFor(['install']), deps(home, { env: { SHELL: '/bin/fish' } })),
    )
    expect(code).toBe(0)
    expect(existsSync(join(home, '.config', 'fish', 'completions', 'cospec.fish'))).toBe(true)
  })

  test('`uninstall INSTALLED -y` and `--yes` both skip the prompt', async () => {
    for (const flag of ['-y', '--yes']) {
      const home = mkHome()
      await runInstall('fish', false, deps(home))
      const { code } = await captured(() => run(ctxFor(['uninstall', 'FISH', flag]), deps(home)))
      expect(code).toBe(0)
      expect(existsSync(join(home, '.config', 'fish', 'completions', 'cospec.fish'))).toBe(false)
    }
  })

  test.each([
    ['cospec completion', []],
    ['cospec completion install', ['install']],
    ['cospec completion uninstall', ['uninstall', '-y']],
  ] as const)('`%s` from cmd.exe leaves the PowerShell profile alone', async (form, args) => {
    const home = mkHome()
    const profile = join(home, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1')
    mkdirSync(dirname(profile), { recursive: true })
    writeFileSync(profile, '# mine\r\n')
    // Installed on purpose, so an uninstall would have something to remove.
    if (args[0] === 'uninstall')
      await runInstall('powershell', false, deps(home, { env: {}, platform: 'win32' }))
    const before = snapshot(home)

    const stderr: string[] = []
    const original = process.stderr.write
    process.stderr.write = ((chunk: unknown): boolean => {
      stderr.push(String(chunk))
      return true
    }) as typeof process.stderr.write
    let result: { code: number; stdout: string[] }
    try {
      result = await captured(() =>
        run(ctxFor([...args]), deps(home, { env: CMD_EXE, platform: 'win32' })),
      )
    } finally {
      process.stderr.write = original
    }

    expect(result.stdout.join('')).toBe('')
    expect(result.code).toBe(1)
    expect(stderr.join('')).toContain(`run '${form} <bash|zsh|fish|powershell>'`)
    expect(stderr.join('')).toContain('cmd.exe has no completion support')
    expect(snapshot(home)).toEqual(before)
  })

  test('`install` from Windows PowerShell 5.1 configures the profile', async () => {
    const home = mkHome()
    const env = withFolder('C:\\Users\\dev\\Documents\\WindowsPowerShell\\Modules')
    const { code, stdout } = await captured(() =>
      run(ctxFor(['install']), deps(home, { env, platform: 'win32' })),
    )
    expect(code).toBe(0)
    expect(stdout.join('')).toContain('PowerShell profile configured successfully')
  })

  test('install and uninstall refuse --json with one document and write nothing', async () => {
    for (const sub of ['install', 'uninstall']) {
      const home = mkHome()
      const { code, stdout: written } = await captured(() =>
        run(ctxFor([sub, 'zsh'], { json: true }), deps(home)),
      )
      expect(code).toBe(1)
      expect(written).toHaveLength(1)
      expect(JSON.parse(written[0]!)).toMatchObject({ command: 'completion', ok: false })
      expect(existsSync(join(home, '.zsh'))).toBe(false)
    }
  })
})

// The path every receipt, instruction, failure and prompt prints for the zsh
// rc file is the file cospec used: `$ZDOTDIR/.zshrc` for an absolute ZDOTDIR
// (OpenSpec #2172), `~/.zshrc` otherwise, and the resolved target beside a
// symbolic link. cospec prints absolute paths, never the binary's `~/.zshrc`
// spelling.
describe('zsh rc receipts: ZDOTDIR', () => {
  const zshEnv = (zdot: string, extra: Record<string, string> = {}) => ({
    SHELL: '/bin/zsh',
    ZDOTDIR: zdot,
    ...extra,
  })

  test('--verbose names $ZDOTDIR/.zshrc as configured, and never ~/.zshrc', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const out = await runInstall('zsh', true, deps(home, { env: zshEnv(zdot) }))
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(`  ${join(zdot, '.zshrc')} configured automatically\n`)
    expect(out.stdout).not.toContain(join(home, '.zshrc'))
  })

  test('the lines to add are introduced with $ZDOTDIR/.zshrc when auto-configuration is off', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const out = await runInstall(
      'zsh',
      false,
      deps(home, { env: zshEnv(zdot, { OPENSPEC_NO_AUTO_CONFIG: '1' }) }),
    )
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(
      `To enable completions, add the following to ${join(zdot, '.zshrc')}:`,
    )
    expect(out.stdout).not.toContain(join(home, '.zshrc'))
    expect(existsSync(join(zdot, '.zshrc'))).toBe(false)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('an rc file that cannot be edited under ZDOTDIR is named on stderr and in the lines to add', async () => {
    const home = mkHome()
    const zdot = mkHome()
    writeFileSync(join(zdot, '.zshrc'), '# COSPEC:START\nhalf\n')
    const out = await runInstall('zsh', false, deps(home, { env: zshEnv(zdot) }))
    expect(out.exitCode).toBe(0)
    expect(out.stderr).toContain(join(zdot, '.zshrc'))
    expect(out.stdout).toContain(
      `To enable completions, add the following to ${join(zdot, '.zshrc')}:`,
    )
  })

  test('re-running install on a current script reports the file it wired, and only that one', async () => {
    const home = mkHome()
    const zdot = mkHome()
    await runInstall('zsh', false, deps(home))
    const out = await runInstall('zsh', false, deps(home, { env: zshEnv(zdot) }))
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain('Completion script is up to date and .zshrc configured')
    expect(out.stdout).toContain(`  ${join(zdot, '.zshrc')} configured automatically\n`)
    expect(out.stdout).not.toContain(`  ${join(home, '.zshrc')} configured automatically`)
  })

  test('uninstall -y names every file it cleaned: the ZDOTDIR file and the older ~/.zshrc', async () => {
    const home = mkHome()
    const zdot = mkHome()
    await runInstall('zsh', false, deps(home))
    await runInstall('zsh', false, deps(home, { env: zshEnv(zdot) }))
    const out = await runUninstall('zsh', true, deps(home, { env: zshEnv(zdot), ask: never }))
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(`Removed cospec configuration from ${join(zdot, '.zshrc')}`)
    expect(out.stdout).toContain(`Removed cospec configuration from ${join(home, '.zshrc')}`)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).not.toContain('COSPEC')
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).not.toContain('COSPEC')
  })

  test('uninstall with only a stray ~/.zshrc block under an absolute ZDOTDIR succeeds and names it', async () => {
    const home = mkHome()
    const zdot = mkHome()
    await runInstall('zsh', false, deps(home))
    const out = await runUninstall('zsh', true, deps(home, { env: zshEnv(zdot), ask: never }))
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(`Removed cospec configuration from ${join(home, '.zshrc')}`)
  })

  test('a block that cannot be removed names its file on stderr and exits 1, the other file is cleaned', async () => {
    const home = mkHome()
    const zdot = mkHome()
    await runInstall('zsh', false, deps(home))
    writeFileSync(join(zdot, '.zshrc'), '# COSPEC:END\n# COSPEC:START\n')
    const out = await runUninstall('zsh', true, deps(home, { env: zshEnv(zdot), ask: never }))
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toContain(join(zdot, '.zshrc'))
    expect(out.stdout).toContain(`Removed cospec configuration from ${join(home, '.zshrc')}`)
  })

  test('the confirmation names both files when ZDOTDIR moves the rc file', async () => {
    const home = mkHome()
    const zdot = mkHome()
    await runInstall('zsh', false, deps(home, { env: zshEnv(zdot) }))
    const questions: string[] = []
    await runUninstall(
      'zsh',
      false,
      deps(home, {
        env: zshEnv(zdot),
        stdinIsTTY: true,
        ask: (q) => {
          questions.push(q)
          return Promise.resolve('n')
        },
      }),
    )
    expect(questions).toHaveLength(1)
    expect(questions[0]).toContain(join(zdot, '.zshrc'))
    expect(questions[0]).toContain(join(home, '.zshrc'))
    expect(questions[0]!.endsWith('(y/N) ')).toBe(true)
  })

  test('the confirmation names one file when ZDOTDIR is unset, empty, relative or home', async () => {
    for (const zdotdir of [undefined, '', 'rel/dir', '~/z', 'HOME', 'HOME/']) {
      const home = mkHome()
      const env: Record<string, string> = { SHELL: '/bin/zsh' }
      if (zdotdir !== undefined) env.ZDOTDIR = zdotdir.replace('HOME', home)
      await runInstall('zsh', false, deps(home, { env }))
      const questions: string[] = []
      await runUninstall(
        'zsh',
        false,
        deps(home, {
          env,
          stdinIsTTY: true,
          ask: (q) => {
            questions.push(q)
            return Promise.resolve('n')
          },
        }),
      )
      expect(questions).toEqual([
        `Remove cospec's completion script and its ${join(home, '.zshrc')} block? (y/N) `,
      ])
    }
  })

  test('the confirmation names no rc file under Oh My Zsh, whatever ZDOTDIR holds', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = zshEnv(zdot, { ZSH: join(home, 'omz') })
    await runInstall('zsh', false, deps(home, { env }))
    const questions: string[] = []
    await runUninstall(
      'zsh',
      false,
      deps(home, {
        env,
        stdinIsTTY: true,
        ask: (q) => {
          questions.push(q)
          return Promise.resolve('n')
        },
      }),
    )
    expect(questions).toEqual(["Remove cospec's completion script? (y/N) "])
  })
})

describe('zsh rc receipts: a symbolic link', () => {
  function linkedRc(zdot: string): { link: string; target: string; resolved: string } {
    const managed = mkHome()
    const target = join(managed, 'dotfiles-zshrc')
    writeFileSync(target, 'export MANAGED=1\n')
    const link = join(zdot, '.zshrc')
    symlinkSync(target, link)
    // macOS spells the temporary directory through /var -> /private/var.
    return { link, target, resolved: realpathSync(target) }
  }

  test('install through a link names the resolved target, and the link stays a link', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const { link, target, resolved } = linkedRc(zdot)
    const out = await runInstall('zsh', false, deps(home, { env: { ZDOTDIR: zdot } }))
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(resolved)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(target, 'utf8')).toContain('# COSPEC:START')
  })

  test('--verbose names the link beside the resolved target', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const { link, resolved } = linkedRc(zdot)
    const out = await runInstall('zsh', true, deps(home, { env: { ZDOTDIR: zdot } }))
    const line = out.stdout.split('\n').find((l) => l.includes('configured automatically'))
    expect(line).toBeDefined()
    expect(line).toContain(link)
    expect(line).toContain(resolved)
  })

  test('uninstall through a link names the link and the resolved target, the link remains', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const { link, target, resolved } = linkedRc(zdot)
    const env = { SHELL: '/bin/zsh', ZDOTDIR: zdot }
    await runInstall('zsh', false, deps(home, { env }))
    const out = await runUninstall('zsh', true, deps(home, { env, ask: never }))
    expect(out.exitCode).toBe(0)
    const line = out.stdout.split('\n').find((l) => l.includes('Removed cospec configuration'))
    expect(line).toBeDefined()
    expect(line).toContain(link)
    expect(line).toContain(resolved)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(target, 'utf8')).toBe('export MANAGED=1\n')
  })

  test('NO_AUTO_CONFIG names the link beside its target in the lines to add', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const { link, resolved } = linkedRc(zdot)
    const out = await runInstall(
      'zsh',
      false,
      deps(home, { env: { ZDOTDIR: zdot, OPENSPEC_NO_AUTO_CONFIG: '1' } }),
    )
    expect(out.exitCode).toBe(0)
    expect(out.stdout).toContain(
      `To enable completions, add the following to ${link} (symbolic link to ${resolved}):`,
    )
  })

  test('a failed write through a link names the link and the target in the warning and the lines to add', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const missing = join(mkHome(), 'no-such-dir', 'zshrc')
    symlinkSync(missing, join(zdot, '.zshrc'))
    const link = join(zdot, '.zshrc')
    const out = await runInstall('zsh', false, deps(home, { env: { ZDOTDIR: zdot } }))
    expect(out.exitCode).toBe(0)
    expect(out.stderr).toContain(
      `Warning: could not configure ${link} (symbolic link to ${missing}):`,
    )
    expect(out.stdout).toContain(
      `To enable completions, add the following to ${link} (symbolic link to ${missing}):`,
    )
  })

  test('an uninstall that cannot remove a block through a link names the link and the target', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const { link, target, resolved } = linkedRc(zdot)
    const broken = '# COSPEC:END\n# COSPEC:START\nexport BROKEN=1\n'
    writeFileSync(target, broken)
    const out = await runUninstall('zsh', true, deps(home, { env: { ZDOTDIR: zdot }, ask: never }))
    expect(out.exitCode).toBe(1)
    expect(out.stderr).toContain(`✗ ${link} (symbolic link to ${resolved}):`)
    expect(readFileSync(target, 'utf8')).toBe(broken)
  })

  test('install then uninstall through a chain of dangling links name the same file', async () => {
    const home = mkHome()
    const root = mkHome()
    const zdot = join(root, 'z')
    const dots = join(root, 'dots')
    mkdirSync(zdot)
    mkdirSync(dots)
    symlinkSync(join('..', 'dots', 'mid'), join(zdot, '.zshrc'))
    symlinkSync('final', join(dots, 'mid'))
    const final = join(realpathSync(dots), 'final')
    const env = { ZDOTDIR: zdot }
    const installed = await runInstall('zsh', false, deps(home, { env }))
    const removed = await runUninstall('zsh', true, deps(home, { env, ask: never }))
    const link = join(zdot, '.zshrc')
    expect(installed.stdout).toContain(
      `${link} (symbolic link to ${final}) configured automatically`,
    )
    expect(removed.stdout).toContain(
      `Removed cospec configuration from ${link} (symbolic link to ${final})`,
    )
  })

  test('a regular rc file is never annotated with a resolved path, even under a symlinked temp dir', async () => {
    // A guard that holds before and after: on macOS the temp dir itself is a
    // symlink (/var -> /private/var), so comparing realpath(rc) with rc would
    // call every plain rc file a link.
    const home = mkHome()
    const rc = join(home, '.zshrc')
    const installed = await runInstall('zsh', true, deps(home))
    const uninstalled = await runUninstall('zsh', true, deps(home, { ask: never }))
    const resolved = join(realpathSync(home), '.zshrc')
    for (const out of [installed, uninstalled]) {
      expect(out.stdout).toContain(rc)
      // On macOS `resolved` differs from `rc` (/private/var/...): it must not appear.
      if (resolved !== rc) expect(out.stdout).not.toContain(resolved)
    }
  })

  test('a regular $ZDOTDIR/.zshrc is not annotated either', async () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { SHELL: '/bin/zsh', ZDOTDIR: zdot }
    const rc = join(zdot, '.zshrc')
    const installed = await runInstall('zsh', true, deps(home, { env }))
    const uninstalled = await runUninstall('zsh', true, deps(home, { env, ask: never }))
    const resolved = join(realpathSync(zdot), '.zshrc')
    for (const out of [installed, uninstalled]) {
      expect(out.stdout).toContain(rc)
      if (resolved !== rc) expect(out.stdout).not.toContain(resolved)
    }
  })

  test('a link under the home rc file with ZDOTDIR unset is named the same way', async () => {
    const home = mkHome()
    const { link, resolved } = linkedRc(home)
    const out = await runInstall('zsh', true, deps(home))
    const line = out.stdout.split('\n').find((l) => l.includes('configured automatically'))
    expect(line).toContain(link)
    expect(line).toContain(resolved)
  })
})
