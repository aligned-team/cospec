// `core/completions/install.ts` unit tests (tasks 2.1, ledger rows for the
// installer). Every case takes a temporary home directory and an environment
// object explicitly; nothing here reads or writes process state, so no test can
// reach the real home.

import { afterAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

import {
  CompletionInstallError,
  insertBlock,
  installCompletion,
  type InstallContext,
  type InstallShell,
  isCompletionInstalled,
  removeBlock,
  resolveTarget,
  uninstallCompletion,
} from '../../../src/core/completions/install.ts'
import { optOutCases } from '../../fixtures/opt-out-matrix.ts'

const homes: string[] = []

function mkHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cospec-install-home-'))
  homes.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of homes) rmSync(dir, { recursive: true, force: true })
})

const FIXED_NOW = new Date('2026-05-06T07:08:09.123Z')
const NO_BASH_COMPLETION: readonly string[] = []

function ctx(home: string, env: Record<string, string | undefined> = {}): InstallContext {
  return {
    env,
    home,
    platform: 'linux',
    now: () => FIXED_NOW,
    bashCompletionDirs: NO_BASH_COMPLETION,
  }
}

const SCRIPT = '#compdef cospec\n# generated script\n'

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(path))
    else out.push(path)
  }
  return out
}

describe('resolveTarget: the five targets', () => {
  test('zsh installs under ~/.zsh/completions and wires ~/.zshrc', () => {
    const home = mkHome()
    const target = resolveTarget('zsh', ctx(home))
    expect(target.scriptPath).toBe(join(home, '.zsh', 'completions', '_cospec'))
    expect(target.rcFiles).toEqual([join(home, '.zshrc')])
    expect(target.ohMyZsh).toBe(false)
  })

  test('Oh My Zsh through $ZSH: custom/completions, no rc file', () => {
    const home = mkHome()
    const target = resolveTarget('zsh', ctx(home, { ZSH: '/opt/omz' }))
    expect(target.scriptPath).toBe(join('/opt/omz', 'custom', 'completions', '_cospec'))
    expect(target.rcFiles).toEqual([])
    expect(target.ohMyZsh).toBe(true)
  })

  test('Oh My Zsh through ~/.oh-my-zsh being a directory', () => {
    const home = mkHome()
    mkdirSync(join(home, '.oh-my-zsh'))
    const target = resolveTarget('zsh', ctx(home))
    expect(target.scriptPath).toBe(join(home, '.oh-my-zsh', 'custom', 'completions', '_cospec'))
    expect(target.rcFiles).toEqual([])
    expect(target.ohMyZsh).toBe(true)
  })

  test('a ~/.oh-my-zsh that is a file is not Oh My Zsh', () => {
    const home = mkHome()
    writeFileSync(join(home, '.oh-my-zsh'), 'x')
    expect(resolveTarget('zsh', ctx(home)).ohMyZsh).toBe(false)
  })

  test('$ZSH_CUSTOM relocates the completions directory', () => {
    const home = mkHome()
    const target = resolveTarget('zsh', ctx(home, { ZSH: '/opt/omz', ZSH_CUSTOM: '/srv/custom' }))
    expect(target.scriptPath).toBe(join('/srv/custom', 'completions', '_cospec'))
  })

  test('bash installs under the user bash-completion dir and wires ~/.bashrc', () => {
    const home = mkHome()
    const target = resolveTarget('bash', ctx(home))
    expect(target.scriptPath).toBe(
      join(home, '.local', 'share', 'bash-completion', 'completions', 'cospec'),
    )
    expect(target.rcFiles).toEqual([join(home, '.bashrc')])
  })

  test('fish installs under ~/.config/fish/completions and wires nothing', () => {
    const home = mkHome()
    const target = resolveTarget('fish', ctx(home))
    expect(target.scriptPath).toBe(join(home, '.config', 'fish', 'completions', 'cospec.fish'))
    expect(target.rcFiles).toEqual([])
  })

  test('XDG_CONFIG_HOME never moves the fish target, and ZDOTDIR moves no script', () => {
    const home = mkHome()
    const env = { ZDOTDIR: '/elsewhere/z', XDG_CONFIG_HOME: '/elsewhere/x' }
    expect(resolveTarget('fish', ctx(home, env)).scriptPath).toBe(
      join(home, '.config', 'fish', 'completions', 'cospec.fish'),
    )
    // zsh's rc file follows an absolute ZDOTDIR (zsh reads it); its script does not.
    const zsh = resolveTarget('zsh', ctx(home, env))
    expect(zsh.rcFiles).toEqual([join('/elsewhere/z', '.zshrc')])
    expect(zsh.scriptPath).toBe(join(home, '.zsh', 'completions', '_cospec'))
  })

  test('PowerShell through $PROFILE: the script sits beside it, only it is wired', () => {
    const home = mkHome()
    const profile = join(home, 'pwsh', 'profile.ps1')
    const target = resolveTarget('powershell', ctx(home, { PROFILE: profile }))
    expect(target.scriptPath).toBe(join(home, 'pwsh', 'CospecCompletion.ps1'))
    expect(target.rcFiles).toEqual([profile])
  })

  test('PowerShell defaults: ~/.config/powershell off Windows', () => {
    const home = mkHome()
    const target = resolveTarget('powershell', ctx(home))
    const dir = join(home, '.config', 'powershell')
    expect(target.scriptPath).toBe(join(dir, 'CospecCompletion.ps1'))
    expect(target.rcFiles).toEqual([join(dir, 'Microsoft.PowerShell_profile.ps1')])
  })

  test('PowerShell defaults on Windows wire both the Core and the 5.1 profile', () => {
    const home = mkHome()
    const target = resolveTarget('powershell', { ...ctx(home), platform: 'win32' })
    expect(target.scriptPath).toBe(join(home, 'Documents', 'PowerShell', 'CospecCompletion.ps1'))
    expect(target.rcFiles).toEqual([
      join(home, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1'),
      join(home, 'Documents', 'WindowsPowerShell', 'Microsoft.PowerShell_profile.ps1'),
    ])
  })
})

describe('insertBlock and removeBlock: the pure rc edit', () => {
  const INNER = ['# cospec shell completions configuration', 'line one', 'line two']
  const BLOCK = `# COSPEC:START\n${INNER.join('\n')}\n# COSPEC:END`

  test('a missing file gets the bare block', () => {
    expect(insertBlock(undefined, INNER, 'top')).toBe(BLOCK)
    expect(insertBlock(undefined, INNER, 'append')).toBe(BLOCK)
  })

  test('top placement puts the block first, then one blank line', () => {
    expect(insertBlock('export A=1\n', INNER, 'top')).toBe(`${BLOCK}\n\nexport A=1\n`)
  })

  test('append placement adds the block after one blank line', () => {
    expect(insertBlock('Set-Alias a b\n', INNER, 'append')).toBe(`Set-Alias a b\n\n${BLOCK}\n`)
  })

  test('an existing block is replaced in place, the rest untouched', () => {
    const old = `before\n# COSPEC:START\nstale\n# COSPEC:END\nafter\n`
    expect(insertBlock(old, INNER, 'top')).toBe(`before\n${BLOCK}\nafter\n`)
  })

  test('replacing a block with the same block changes nothing', () => {
    const once = insertBlock('x\n', INNER, 'top')
    expect(insertBlock(once, INNER, 'top')).toBe(once)
  })

  test('a start marker without its end marker is refused, so is the reverse', () => {
    expect(() => insertBlock('# COSPEC:START\nx\n', INNER, 'top')).toThrow(CompletionInstallError)
    expect(() => insertBlock('x\n# COSPEC:END\n', INNER, 'top')).toThrow(CompletionInstallError)
    expect(() => removeBlock('# COSPEC:START\nx\n')).toThrow(CompletionInstallError)
    expect(() => removeBlock('# COSPEC:END\n# COSPEC:START\n')).toThrow(CompletionInstallError)
  })

  test('a marker mentioned mid-line is not a marker', () => {
    const text = 'echo "# COSPEC:START and # COSPEC:END"\n'
    expect(removeBlock(text)).toEqual({ content: text, removed: false })
    expect(insertBlock(text, INNER, 'top')).toBe(`${BLOCK}\n\n${text}`)
  })

  const ORIGINALS: Record<string, string> = {
    'empty file': '',
    'one line with a trailing newline': 'export A=1\n',
    'one line without a trailing newline': 'export A=1',
    'a trailing blank line': 'export A=1\n\n',
    'leading blank lines': '\n\nexport A=1\n',
    'CRLF line endings': 'export A=1\r\nexport B=2\r\n',
    'an OpenSpec block': '# OPENSPEC:START\nfpath=(x $fpath)\n# OPENSPEC:END\n\nexport A=1\n',
    'non-ASCII text': '# café\nexport A=1\n',
  }

  for (const [label, original] of Object.entries(ORIGINALS)) {
    for (const placement of ['top', 'append'] as const) {
      test(`remove is the exact inverse of ${placement} insert: ${label}`, () => {
        const inserted = insertBlock(original, INNER, placement)
        expect(inserted).toContain('# COSPEC:START')
        expect(removeBlock(inserted)).toEqual({ content: original, removed: true })
      })
    }
  }

  test('a created-bare file is left empty by remove', () => {
    expect(removeBlock(insertBlock(undefined, INNER, 'top'))).toEqual({
      content: '',
      removed: true,
    })
  })

  test('remove with no block reports nothing removed and returns the text as is', () => {
    expect(removeBlock('export A=1\n')).toEqual({ content: 'export A=1\n', removed: false })
  })

  test('a CRLF file receives a CRLF block', () => {
    const out = insertBlock('a\r\n', INNER, 'top')
    expect(out).not.toMatch(/[^\r]\n/)
  })
})

describe('installCompletion: scripts, rc files, backups', () => {
  const SHELLS: InstallShell[] = ['zsh', 'bash', 'fish', 'powershell']

  test('a fresh zsh install writes the script and a block at the top of a new ~/.zshrc', () => {
    const home = mkHome()
    const result = installCompletion('zsh', SCRIPT, ctx(home))
    expect(result.status).toBe('installed')
    expect(result.backupPath).toBeUndefined()
    expect(readFileSync(join(home, '.zsh', 'completions', '_cospec'), 'utf8')).toBe(SCRIPT)
    const rc = readFileSync(join(home, '.zshrc'), 'utf8')
    const dir = join(home, '.zsh', 'completions')
    expect(rc).toBe(
      [
        '# COSPEC:START',
        '# cospec shell completions configuration',
        `fpath=('${dir}' $fpath)`,
        'autoload -Uz compinit',
        'compinit',
        '# COSPEC:END',
      ].join('\n'),
    )
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(home, '.zshrc'), status: 'configured' }),
    ])
  })

  test('an apostrophe in the directory is single-quote escaped, never expanded', () => {
    const base = mkHome()
    const home = join(base, "it's $(x)")
    mkdirSync(home)
    installCompletion('zsh', SCRIPT, ctx(home))
    const rc = readFileSync(join(home, '.zshrc'), 'utf8')
    expect(rc).toContain(
      `fpath=('${join(home, '.zsh', 'completions').replace(/'/g, `'\\''`)}' $fpath)`,
    )
  })

  test('bash: the block sources every file in the completions directory, quoted', () => {
    const home = mkHome()
    writeFileSync(join(home, '.bashrc'), 'export A=1\n')
    installCompletion('bash', SCRIPT, ctx(home))
    const dir = join(home, '.local', 'share', 'bash-completion', 'completions')
    expect(readFileSync(join(home, '.bashrc'), 'utf8')).toBe(
      [
        '# COSPEC:START',
        '# cospec shell completions configuration',
        `if [ -d '${dir}' ]; then`,
        `  for f in '${dir}'/*; do`,
        '    [ -f "$f" ] && . "$f"',
        '  done',
        'fi',
        '# COSPEC:END',
        '',
        'export A=1',
        '',
      ].join('\n'),
    )
  })

  test('PowerShell: the block dot-sources the script, appended to an existing profile', () => {
    const home = mkHome()
    const profile = join(home, 'pwsh', 'profile.ps1')
    mkdirSync(join(home, 'pwsh'))
    writeFileSync(profile, 'Set-Alias a b\n')
    installCompletion('powershell', SCRIPT, ctx(home, { PROFILE: profile }))
    const script = join(home, 'pwsh', 'CospecCompletion.ps1')
    expect(readFileSync(profile, 'utf8')).toBe(
      [
        'Set-Alias a b',
        '',
        '# COSPEC:START',
        '# cospec shell completions configuration',
        `if (Test-Path '${script}') {`,
        `    . '${script}'`,
        '}',
        '# COSPEC:END',
        '',
      ].join('\n'),
    )
  })

  test('PowerShell: a path with an apostrophe is doubled inside the single-quoted string', () => {
    const base = mkHome()
    const dir = join(base, "o'neil")
    mkdirSync(dir)
    const profile = join(dir, 'profile.ps1')
    installCompletion('powershell', SCRIPT, ctx(base, { PROFILE: profile }))
    const script = join(dir, 'CospecCompletion.ps1')
    expect(readFileSync(profile, 'utf8')).toContain(`Test-Path '${script.replace(/'/g, "''")}'`)
  })

  test('fish and Oh My Zsh write the script only, never an rc file', () => {
    const home = mkHome()
    installCompletion('fish', SCRIPT, ctx(home))
    const omz = installCompletion('zsh', SCRIPT, ctx(home, { ZSH: join(home, 'omz') }))
    expect(omz.ohMyZsh).toBe(true)
    expect(omz.rc).toEqual([])
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
    expect(existsSync(join(home, '.config', 'fish', 'config.fish'))).toBe(false)
    expect(existsSync(join(home, 'omz', 'custom', 'completions', '_cospec'))).toBe(true)
  })

  test('a second install changes no byte and no mtime', () => {
    for (const shell of SHELLS) {
      const home = mkHome()
      const env = { PROFILE: join(home, 'profile.ps1') }
      installCompletion(shell, SCRIPT, ctx(home, env))
      // Age every file so an accidental rewrite shows as a new mtime.
      const files = walk(home)
      const old = new Date('2020-01-01T00:00:00Z')
      for (const file of files) utimesSync(file, old, old)
      const before = new Map(files.map((f) => [f, readFileSync(f)]))
      const second = installCompletion(shell, SCRIPT, ctx(home, env))
      expect(second.status).toBe('unchanged')
      expect(second.backupPath).toBeUndefined()
      expect(walk(home).toSorted()).toEqual(files.toSorted())
      for (const file of files) {
        expect(readFileSync(file).equals(before.get(file)!)).toBe(true)
        expect(statSync(file).mtimeMs).toBe(old.getTime())
      }
    }
  })

  test('a changed script is backed up under the ISO-timestamp name, an identical one is not', () => {
    const home = mkHome()
    installCompletion('fish', SCRIPT, ctx(home))
    const script = join(home, '.config', 'fish', 'completions', 'cospec.fish')
    writeFileSync(script, 'edited by hand\n')
    const result = installCompletion('fish', SCRIPT, ctx(home))
    expect(result.status).toBe('updated')
    expect(result.backupPath).toBe(`${script}.backup-2026-05-06T07-08-09-123Z`)
    expect(readFileSync(result.backupPath!, 'utf8')).toBe('edited by hand\n')
    expect(readFileSync(script, 'utf8')).toBe(SCRIPT)
    const again = installCompletion('fish', SCRIPT, ctx(home))
    expect(again.status).toBe('unchanged')
    expect(readdirSync(join(home, '.config', 'fish', 'completions'))).toHaveLength(2)
  })

  test('an rc file is never backed up', () => {
    const home = mkHome()
    writeFileSync(join(home, '.zshrc'), 'export A=1\n')
    installCompletion('zsh', SCRIPT, ctx(home))
    expect(readdirSync(home).filter((name) => name.includes('backup'))).toEqual([])
  })

  test('OPENSPEC_NO_AUTO_CONFIG=1 writes the script and leaves the rc file alone', () => {
    for (const shell of ['zsh', 'bash', 'powershell'] as const) {
      const home = mkHome()
      const env = { OPENSPEC_NO_AUTO_CONFIG: '1', PROFILE: join(home, 'profile.ps1') }
      const target = resolveTarget(shell, ctx(home, env))
      const result = installCompletion(shell, SCRIPT, ctx(home, env))
      expect(existsSync(target.scriptPath)).toBe(true)
      expect(existsSync(target.rcFiles[0]!)).toBe(false)
      expect(result.rc).toEqual([
        expect.objectContaining({ path: target.rcFiles[0], status: 'disabled' }),
      ])
      expect(result.rc[0]!.block.length).toBeGreaterThan(0)
    }
  })

  // `OPENSPEC_NO_AUTO_CONFIG` is OpenSpec 1.17.0's rule: exactly `1`. The binary's bash and zsh
  // installers read it; its PowerShell installer does not, but cospec applies it to PowerShell too,
  // as it always did (a superset, never less protection). `COSPEC_NO_AUTO_CONFIG` is cospec's own
  // rule (set, non-empty, not `0`). Both cover every shell. See core/opt-out.ts.
  test('COSPEC_NO_AUTO_CONFIG=1, true or yes leaves every rc file alone, on every shell', () => {
    for (const value of ['1', 'true', 'yes'])
      for (const shell of ['zsh', 'bash', 'powershell'] as const) {
        const home = mkHome()
        const env = { COSPEC_NO_AUTO_CONFIG: value, PROFILE: join(home, 'profile.ps1') }
        const target = resolveTarget(shell, ctx(home, env))
        const result = installCompletion(shell, SCRIPT, ctx(home, env))
        expect(existsSync(target.scriptPath), `${value} ${shell}`).toBe(true)
        expect(existsSync(target.rcFiles[0]!), `${value} ${shell}`).toBe(false)
        expect(result.rc).toEqual([
          expect.objectContaining({ path: target.rcFiles[0], status: 'disabled' }),
        ])
      }
  })

  test('OPENSPEC_NO_AUTO_CONFIG=1 leaves every rc file alone on every shell, PowerShell included, as on main', () => {
    for (const shell of ['zsh', 'bash', 'powershell'] as const) {
      const home = mkHome()
      const env = { OPENSPEC_NO_AUTO_CONFIG: '1', PROFILE: join(home, 'profile.ps1') }
      const target = resolveTarget(shell, ctx(home, env))
      const result = installCompletion(shell, SCRIPT, ctx(home, env))
      expect(existsSync(target.scriptPath), shell).toBe(true)
      expect(existsSync(target.rcFiles[0]!), shell).toBe(false)
      expect(result.rc[0]!.status, shell).toBe('disabled')
    }
  })

  test('the PowerShell profile stays untouched when either prefix is on, beside any value of the other', () => {
    for (const env of [
      { COSPEC_NO_AUTO_CONFIG: '1' },
      { COSPEC_NO_AUTO_CONFIG: '1', OPENSPEC_NO_AUTO_CONFIG: '0' },
      { COSPEC_NO_AUTO_CONFIG: '0', OPENSPEC_NO_AUTO_CONFIG: '1' },
      { COSPEC_NO_AUTO_CONFIG: '', OPENSPEC_NO_AUTO_CONFIG: '1' },
    ]) {
      const home = mkHome()
      const full = { ...env, PROFILE: join(home, 'profile.ps1') }
      const result = installCompletion('powershell', SCRIPT, ctx(home, full))
      expect(result.rc[0]!.status, JSON.stringify(env)).toBe('disabled')
    }
  })

  test.each(['true', 'yes', 'false', ' 1', '2', '0', ''])(
    'OPENSPEC_NO_AUTO_CONFIG=%p is not the exact 1 and still edits the rc file',
    (value) => {
      for (const shell of ['zsh', 'bash', 'powershell'] as const) {
        const home = mkHome()
        const env = { OPENSPEC_NO_AUTO_CONFIG: value, PROFILE: join(home, 'profile.ps1') }
        const target = resolveTarget(shell, ctx(home, env))
        const result = installCompletion(shell, SCRIPT, ctx(home, env))
        expect(existsSync(target.rcFiles[0]!), `${shell} ${JSON.stringify(value)}`).toBe(true)
        expect(result.rc[0]!.status).not.toBe('disabled')
      }
    },
  )

  test.each(['0', ''])('COSPEC_NO_AUTO_CONFIG=%p still edits the rc file', (value) => {
    const home = mkHome()
    const env = { COSPEC_NO_AUTO_CONFIG: value }
    const target = resolveTarget('zsh', ctx(home, env))
    const result = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(existsSync(target.rcFiles[0]!), JSON.stringify(value)).toBe(true)
    expect(result.rc[0]!.status).not.toBe('disabled')
  })

  test('a value off under one prefix never overrides an on under the other', () => {
    for (const env of [
      { COSPEC_NO_AUTO_CONFIG: '0', OPENSPEC_NO_AUTO_CONFIG: '1' },
      { COSPEC_NO_AUTO_CONFIG: '1', OPENSPEC_NO_AUTO_CONFIG: '0' },
    ]) {
      const home = mkHome()
      const result = installCompletion('zsh', SCRIPT, ctx(home, env))
      expect(result.rc[0]!.status).toBe('disabled')
    }
  })

  test('every cell of the matrix agrees with the tables, on zsh, bash and PowerShell alike', () => {
    const wrong: string[] = []
    for (const c of optOutCases('NO_AUTO_CONFIG')) {
      for (const shell of ['zsh', 'bash', 'powershell'] as const) {
        const home = mkHome()
        const env = { ...c.env, PROFILE: join(home, 'profile.ps1') }
        const result = installCompletion(shell, SCRIPT, ctx(home, env))
        const disabled = result.rc[0]!.status === 'disabled'
        const wanted = c.on
        if (disabled !== wanted)
          wrong.push(
            `${shell} ${c.label}: rc ${result.rc[0]!.status}, wanted ${wanted ? 'disabled' : 'edited'}`,
          )
      }
    }
    expect(wrong).toEqual([])
  })

  test('the other two switches do not stop the rc edit', () => {
    const home = mkHome()
    const result = installCompletion(
      'zsh',
      SCRIPT,
      ctx(home, {
        COSPEC_NO_COMPLETIONS: '1',
        OPENSPEC_NO_COMPLETIONS: '1',
        COSPEC_NO_UPDATE_CHECK: '1',
        OPENSPEC_NO_UPDATE_CHECK: '1',
      }),
    )
    expect(result.rc[0]!.status).not.toBe('disabled')
  })

  test('an unwritable script directory fails with a CompletionInstallError, rc untouched', () => {
    const home = mkHome()
    // A file where the `.zsh` directory belongs: mkdir cannot succeed, on any
    // platform and for any user, root included.
    writeFileSync(join(home, '.zsh'), 'not a directory')
    writeFileSync(join(home, '.zshrc'), 'export A=1\n')
    expect(() => installCompletion('zsh', SCRIPT, ctx(home))).toThrow(CompletionInstallError)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('export A=1\n')
  })

  test('an rc file that cannot be written is reported, the script stays installed', () => {
    const home = mkHome()
    // A directory where ~/.zshrc belongs: reading it fails with EISDIR.
    mkdirSync(join(home, '.zshrc'))
    const result = installCompletion('zsh', SCRIPT, ctx(home))
    expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(true)
    expect(result.rc).toHaveLength(1)
    expect(result.rc[0]!.status).toBe('failed')
    expect(result.rc[0]!.reason).toContain('.zshrc')
  })

  test('a one-marker rc file is refused untouched and reported', () => {
    const home = mkHome()
    const broken = '# COSPEC:START\nhalf a block\n'
    writeFileSync(join(home, '.bashrc'), broken)
    const result = installCompletion('bash', SCRIPT, ctx(home))
    expect(readFileSync(join(home, '.bashrc'), 'utf8')).toBe(broken)
    expect(result.rc[0]!.status).toBe('failed')
    expect(result.rc[0]!.reason).toContain('marker')
  })

  test('the generated script is installed byte for byte', () => {
    const home = mkHome()
    const odd = '#compdef cospec\n  trailing spaces  \n\n\nno final newline'
    installCompletion('zsh', odd, ctx(home))
    expect(readFileSync(join(home, '.zsh', 'completions', '_cospec'), 'utf8')).toBe(odd)
  })

  test('bash warns when no bash-completion package is found, and not when one is', () => {
    const home = mkHome()
    const found = mkHome()
    const without = installCompletion('bash', SCRIPT, ctx(home))
    expect(without.warnings.join('\n')).toContain('bash-completion')
    const home2 = mkHome()
    const withPkg = installCompletion('bash', SCRIPT, {
      ...ctx(home2),
      bashCompletionDirs: [found],
    })
    expect(withPkg.warnings).toEqual([])
  })
})

describe('installCompletion: PowerShell profile encodings', () => {
  function profileCtx(home: string): { c: InstallContext; profile: string } {
    const profile = join(home, 'profile.ps1')
    return { c: ctx(home, { PROFILE: profile }), profile }
  }

  test('UTF-8 without a BOM round-trips', () => {
    const home = mkHome()
    const { c, profile } = profileCtx(home)
    const original = Buffer.from('Set-Alias café b\r\n', 'utf8')
    writeFileSync(profile, original)
    installCompletion('powershell', SCRIPT, c)
    uninstallCompletion('powershell', c)
    expect(readFileSync(profile).equals(original)).toBe(true)
  })

  test('UTF-8 with a BOM keeps the BOM and round-trips', () => {
    const home = mkHome()
    const { c, profile } = profileCtx(home)
    const original = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('Set-Alias a b\n'),
    ])
    writeFileSync(profile, original)
    installCompletion('powershell', SCRIPT, c)
    const written = readFileSync(profile)
    expect([...written.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(written.toString('utf8')).toContain('COSPEC:START')
    uninstallCompletion('powershell', c)
    expect(readFileSync(profile).equals(original)).toBe(true)
  })

  test('UTF-16 LE with a BOM stays UTF-16 LE and round-trips', () => {
    const home = mkHome()
    const { c, profile } = profileCtx(home)
    const original = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('Set-Alias a b\r\n', 'utf16le'),
    ])
    writeFileSync(profile, original)
    installCompletion('powershell', SCRIPT, c)
    const written = readFileSync(profile)
    expect([...written.subarray(0, 2)]).toEqual([0xff, 0xfe])
    expect(written.subarray(2).toString('utf16le')).toContain('# COSPEC:START')
    uninstallCompletion('powershell', c)
    expect(readFileSync(profile).equals(original)).toBe(true)
  })

  test('UTF-16 BE is refused: script installed, profile untouched, reason reported', () => {
    const home = mkHome()
    const { c, profile } = profileCtx(home)
    const original = Buffer.from([0xfe, 0xff, 0x00, 0x41])
    writeFileSync(profile, original)
    const result = installCompletion('powershell', SCRIPT, c)
    expect(readFileSync(profile).equals(original)).toBe(true)
    expect(existsSync(join(home, 'CospecCompletion.ps1'))).toBe(true)
    expect(result.rc[0]!.status).toBe('failed')
    expect(result.rc[0]!.reason).toContain('UTF-16 BE')
  })
})

describe('uninstallCompletion', () => {
  test('install then uninstall restores every rc file byte for byte', () => {
    const originals: Record<'zsh' | 'bash' | 'powershell', string> = {
      zsh: 'export A=1\n# my stuff\n',
      bash: 'alias ll="ls -l"',
      powershell: 'Set-Alias a b\r\n',
    }
    for (const shell of ['zsh', 'bash', 'powershell'] as const) {
      const home = mkHome()
      const env = { PROFILE: join(home, 'profile.ps1') }
      const target = resolveTarget(shell, ctx(home, env))
      writeFileSync(target.rcFiles[0]!, originals[shell])
      installCompletion(shell, SCRIPT, ctx(home, env))
      const result = uninstallCompletion(shell, ctx(home, env))
      expect(result.scriptRemoved).toBe(true)
      expect(result.rc).toEqual([
        expect.objectContaining({ path: target.rcFiles[0], status: 'removed' }),
      ])
      expect(readFileSync(target.rcFiles[0]!, 'utf8')).toBe(originals[shell])
      expect(existsSync(target.scriptPath)).toBe(false)
    }
  })

  test('a file created by install is left empty by uninstall, with no marker', () => {
    const home = mkHome()
    installCompletion('zsh', SCRIPT, ctx(home))
    uninstallCompletion('zsh', ctx(home))
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('')
  })

  test('fish removes the script alone', () => {
    const home = mkHome()
    installCompletion('fish', SCRIPT, ctx(home))
    const result = uninstallCompletion('fish', ctx(home))
    expect(result.scriptRemoved).toBe(true)
    expect(result.rc).toEqual([])
  })

  test('an orphaned block is removed although the script is gone', () => {
    const home = mkHome()
    installCompletion('bash', SCRIPT, ctx(home))
    const target = resolveTarget('bash', ctx(home))
    rmSync(target.scriptPath)
    const result = uninstallCompletion('bash', ctx(home))
    expect(result.scriptRemoved).toBe(false)
    expect(result.rc[0]!.status).toBe('removed')
    expect(readFileSync(join(home, '.bashrc'), 'utf8')).not.toContain('COSPEC')
  })

  test('neither script nor block: nothing removed, every rc file absent or untouched', () => {
    const home = mkHome()
    writeFileSync(join(home, '.zshrc'), 'export A=1\n')
    const result = uninstallCompletion('zsh', ctx(home))
    expect(result.scriptRemoved).toBe(false)
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(home, '.zshrc'), status: 'absent' }),
    ])
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('export A=1\n')
  })

  test('a one-marker rc file is a failure and is left untouched, the script is gone', () => {
    const home = mkHome()
    installCompletion('zsh', SCRIPT, ctx(home))
    const broken = '# COSPEC:START\nhalf\n'
    writeFileSync(join(home, '.zshrc'), broken)
    const result = uninstallCompletion('zsh', ctx(home))
    expect(result.scriptRemoved).toBe(true)
    expect(result.rc[0]!.status).toBe('failed')
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe(broken)
  })

  test('it never touches an OpenSpec install in the same home', () => {
    const home = mkHome()
    const zshrc = "# OPENSPEC:START\nfpath=('/x' $fpath)\n# OPENSPEC:END\n\nexport A=1\n"
    writeFileSync(join(home, '.zshrc'), zshrc)
    mkdirSync(join(home, '.zsh', 'completions'), { recursive: true })
    writeFileSync(join(home, '.zsh', 'completions', '_openspec'), 'theirs\n')
    installCompletion('zsh', SCRIPT, ctx(home))
    uninstallCompletion('zsh', ctx(home))
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe(zshrc)
    expect(readFileSync(join(home, '.zsh', 'completions', '_openspec'), 'utf8')).toBe('theirs\n')
  })
})

describe('isCompletionInstalled', () => {
  test('true for a script file, false for none or a directory', () => {
    const home = mkHome()
    expect(isCompletionInstalled('fish', {}, home, 'linux')).toBe(false)
    installCompletion('fish', SCRIPT, ctx(home))
    expect(isCompletionInstalled('fish', {}, home, 'linux')).toBe(true)
    const other = mkHome()
    mkdirSync(join(other, '.config', 'fish', 'completions', 'cospec.fish'), { recursive: true })
    expect(isCompletionInstalled('fish', {}, other, 'linux')).toBe(false)
  })

  test('reads the same target as install, Oh My Zsh included', () => {
    const home = mkHome()
    const env = { ZSH: join(home, 'omz') }
    installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(isCompletionInstalled('zsh', env, home, 'linux')).toBe(true)
    expect(isCompletionInstalled('zsh', {}, home, 'linux')).toBe(false)
  })
})

describe('nothing written names openspec', () => {
  test('no installed file, block or instruction contains the token', () => {
    for (const shell of ['zsh', 'bash', 'fish', 'powershell'] as const) {
      const home = mkHome()
      const env = { OPENSPEC_NO_AUTO_CONFIG: undefined, PROFILE: join(home, 'profile.ps1') }
      const result = installCompletion(shell, SCRIPT, ctx(home, env))
      for (const file of walk(home)) expect(readFileSync(file, 'utf8')).not.toMatch(/openspec/i)
      expect(JSON.stringify(result.rc.map((r) => r.block))).not.toMatch(/openspec/i)
      expect(result.warnings.join('\n')).not.toMatch(/openspec/i)
    }
    const home = mkHome()
    const disabled = installCompletion('zsh', SCRIPT, ctx(home, { OPENSPEC_NO_AUTO_CONFIG: '1' }))
    expect(JSON.stringify(disabled.rc)).not.toMatch(/openspec/i)
  })
})

// --- the zsh rc file follows ZDOTDIR (OpenSpec #2172, pinned 1.17.0) ----------------------
//
// zsh reads `$ZDOTDIR/.zshrc` and never `~/.zshrc` once ZDOTDIR is set, so the
// block goes where zsh reads. Only an absolute ZDOTDIR moves it: an empty,
// relative or `~/...` value (zsh expands none of them) would otherwise land a
// stray `.zshrc` in the working directory. Uninstall also clears the block an
// earlier install left in `~/.zshrc`. The cases are the pinned binary's own
// (`zshrcDir`, `getZshrcCandidates`), compared with it spawn for spawn in
// test/integration/completion-install.test.ts section 12.

const COSPEC_BLOCK = (dir: string) =>
  [
    '# COSPEC:START',
    '# cospec shell completions configuration',
    `fpath=('${dir}' $fpath)`,
    'autoload -Uz compinit',
    'compinit',
    '# COSPEC:END',
  ].join('\n')

const OPENSPEC_BLOCK =
  "# OPENSPEC:START\n# OpenSpec shell completions configuration\nfpath=('/theirs' $fpath)\n" +
  'autoload -Uz compinit\ncompinit\n# OPENSPEC:END\n'

const hasCospecBlock = (path: string): boolean =>
  /^[ \t]*# COSPEC:START[ \t\r]*$/m.test(readFileSync(path, 'utf8'))

/** Run `fn` with the working directory moved to a fresh empty directory, so a stray `.zshrc` is findable. */
function inFreshCwd<T>(fn: (cwd: string) => T): T {
  const cwd = mkHome()
  const before = process.cwd()
  process.chdir(cwd)
  try {
    return fn(cwd)
  } finally {
    process.chdir(before)
  }
}

describe('zsh rc target: ZDOTDIR', () => {
  test('an absolute ZDOTDIR is where the block goes: the file zsh reads', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: zdot }
    const target = resolveTarget('zsh', ctx(home, env))
    expect(target.rcFiles).toEqual([join(zdot, '.zshrc')])
    // The script does not move: only the rc file is zsh's to relocate.
    expect(target.scriptPath).toBe(join(home, '.zsh', 'completions', '_cospec'))

    const result = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'configured' }),
    ])
    expect(hasCospecBlock(join(zdot, '.zshrc'))).toBe(true)
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).toBe(
      COSPEC_BLOCK(join(home, '.zsh', 'completions')),
    )
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('an existing $ZDOTDIR/.zshrc keeps its lines, the block on top, and ~/.zshrc is untouched', () => {
    const home = mkHome()
    const zdot = mkHome()
    writeFileSync(join(zdot, '.zshrc'), 'export Z=1\n')
    writeFileSync(join(home, '.zshrc'), 'export H=1\n')
    installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    const rc = readFileSync(join(zdot, '.zshrc'), 'utf8')
    expect(rc.startsWith('# COSPEC:START\n')).toBe(true)
    expect(rc.endsWith('# COSPEC:END\n\nexport Z=1\n')).toBe(true)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('export H=1\n')
  })

  test('an absolute ZDOTDIR whose directory does not exist yet is created, as the binary does', () => {
    const home = mkHome()
    const zdot = join(mkHome(), 'not', 'there', 'yet')
    const result = installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'configured' }),
    ])
    expect(hasCospecBlock(join(zdot, '.zshrc'))).toBe(true)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('unset, empty, relative and tilde ZDOTDIR fall back to ~/.zshrc and write no stray file', () => {
    const cases: (string | undefined)[] = [undefined, '', 'rel/dir', './dot', '~/z', '~']
    for (const zdotdir of cases) {
      const home = mkHome()
      const env = zdotdir === undefined ? {} : { ZDOTDIR: zdotdir }
      inFreshCwd((cwd) => {
        expect(resolveTarget('zsh', ctx(home, env)).rcFiles).toEqual([join(home, '.zshrc')])
        const result = installCompletion('zsh', SCRIPT, ctx(home, env))
        expect(result.rc).toEqual([
          expect.objectContaining({ path: join(home, '.zshrc'), status: 'configured' }),
        ])
        expect(hasCospecBlock(join(home, '.zshrc'))).toBe(true)
        // Nothing landed in the working directory, nor under a directory named `~`.
        expect(readdirSync(cwd)).toEqual([])
      })
    }
  })

  test('a trailing slash names the same directory: one file, one block', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: `${zdot}/` }
    expect(resolveTarget('zsh', ctx(home, env)).rcFiles).toEqual([join(zdot, '.zshrc')])
    installCompletion('zsh', SCRIPT, ctx(home, env))
    installCompletion('zsh', SCRIPT, ctx(home, env))
    const rc = readFileSync(join(zdot, '.zshrc'), 'utf8')
    expect(rc.match(/# COSPEC:START/g)).toHaveLength(1)
    expect(readdirSync(zdot)).toEqual(['.zshrc'])
  })

  test('ZDOTDIR equal to home is the one ~/.zshrc, with and without a trailing slash', () => {
    for (const suffix of ['', '/']) {
      const home = mkHome()
      const env = { ZDOTDIR: `${home}${suffix}` }
      expect(resolveTarget('zsh', ctx(home, env)).rcFiles).toEqual([join(home, '.zshrc')])
      const result = installCompletion('zsh', SCRIPT, ctx(home, env))
      expect(result.rc).toHaveLength(1)
      expect(readFileSync(join(home, '.zshrc'), 'utf8').match(/# COSPEC:START/g)).toHaveLength(1)
      const removal = uninstallCompletion('zsh', ctx(home, env))
      expect(removal.rc).toEqual([
        expect.objectContaining({ path: join(home, '.zshrc'), status: 'removed' }),
      ])
    }
  })

  test('Oh My Zsh edits no rc file, whatever ZDOTDIR holds', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZSH: join(home, 'omz'), ZDOTDIR: zdot }
    expect(resolveTarget('zsh', ctx(home, env)).rcFiles).toEqual([])
    const result = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(result.rc).toEqual([])
    expect(existsSync(join(zdot, '.zshrc'))).toBe(false)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('OPENSPEC_NO_AUTO_CONFIG=1 names the ZDOTDIR file in the lines to add and writes nothing', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: zdot, OPENSPEC_NO_AUTO_CONFIG: '1' }
    const result = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'disabled' }),
    ])
    expect(existsSync(join(zdot, '.zshrc'))).toBe(false)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })

  test('re-running install on a current script wires the file zsh reads, leaving the old block', () => {
    const home = mkHome()
    const zdot = mkHome()
    // An install made under the old rule: current script, block only in ~/.zshrc.
    installCompletion('zsh', SCRIPT, ctx(home))
    const homeRc = readFileSync(join(home, '.zshrc'), 'utf8')
    expect(hasCospecBlock(join(home, '.zshrc'))).toBe(true)

    const result = installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    expect(result.status).toBe('unchanged')
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'configured' }),
    ])
    expect(hasCospecBlock(join(zdot, '.zshrc'))).toBe(true)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe(homeRc)
  })

  test('a block already in $ZDOTDIR/.zshrc is unchanged on the next install', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: zdot }
    installCompletion('zsh', SCRIPT, ctx(home, env))
    const before = readFileSync(join(zdot, '.zshrc'), 'utf8')
    const again = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(again.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'unchanged' }),
    ])
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).toBe(before)
  })

  test('an rc file that cannot be edited under ZDOTDIR is reported with that path, the script stays', () => {
    const home = mkHome()
    const zdot = mkHome()
    mkdirSync(join(zdot, '.zshrc'))
    const result = installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    expect(existsSync(join(home, '.zsh', 'completions', '_cospec'))).toBe(true)
    expect(result.rc).toHaveLength(1)
    expect(result.rc[0]!.status).toBe('failed')
    expect(result.rc[0]!.reason).toContain(join(zdot, '.zshrc'))
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })
})

describe('uninstallCompletion: zsh with ZDOTDIR', () => {
  test('removes the block from $ZDOTDIR/.zshrc and restores the file byte for byte', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: zdot }
    writeFileSync(join(zdot, '.zshrc'), 'export Z=1\n')
    installCompletion('zsh', SCRIPT, ctx(home, env))
    const result = uninstallCompletion('zsh', ctx(home, env))
    expect(result.scriptRemoved).toBe(true)
    expect(result.rc).toContainEqual(
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'removed' }),
    )
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).toBe('export Z=1\n')
  })

  test('also clears the block an older install left in ~/.zshrc, naming each file it changed', () => {
    const home = mkHome()
    const zdot = mkHome()
    // Old install: ~/.zshrc. New install: $ZDOTDIR/.zshrc.
    writeFileSync(join(home, '.zshrc'), 'export H=1\n')
    installCompletion('zsh', SCRIPT, ctx(home))
    installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))

    const result = uninstallCompletion('zsh', ctx(home, { ZDOTDIR: zdot }))
    expect(result.rc).toHaveLength(2)
    expect(result.rc).toContainEqual(
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'removed' }),
    )
    expect(result.rc).toContainEqual(
      expect.objectContaining({ path: join(home, '.zshrc'), status: 'removed' }),
    )
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('export H=1\n')
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).toBe('')
  })

  test('cleans a stray ~/.zshrc block although $ZDOTDIR/.zshrc does not exist', () => {
    const home = mkHome()
    const zdot = join(mkHome(), 'absent')
    installCompletion('zsh', SCRIPT, ctx(home))
    const result = uninstallCompletion('zsh', ctx(home, { ZDOTDIR: zdot }))
    expect(result.rc).toContainEqual(
      expect.objectContaining({ path: join(home, '.zshrc'), status: 'removed' }),
    )
    expect(result.rc).toContainEqual(
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'absent' }),
    )
    expect(existsSync(zdot)).toBe(false)
    expect(hasCospecBlock(join(home, '.zshrc'))).toBe(false)
  })

  test('an OpenSpec block in either file is never read, replaced or removed', () => {
    const home = mkHome()
    const zdot = mkHome()
    const homeRc = `${OPENSPEC_BLOCK}\nexport H=1\n`
    writeFileSync(join(home, '.zshrc'), homeRc)
    writeFileSync(join(zdot, '.zshrc'), `${OPENSPEC_BLOCK}\nexport Z=1\n`)
    installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).toContain('# OPENSPEC:START')
    expect(hasCospecBlock(join(zdot, '.zshrc'))).toBe(true)

    uninstallCompletion('zsh', ctx(home, { ZDOTDIR: zdot }))
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe(homeRc)
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).toBe(`${OPENSPEC_BLOCK}\nexport Z=1\n`)
  })

  test('a broken marker in one file is reported with its path, and the other is still cleaned', () => {
    const home = mkHome()
    const zdot = mkHome()
    installCompletion('zsh', SCRIPT, ctx(home))
    const broken = '# COSPEC:END\n# COSPEC:START\nexport Z=1\n'
    writeFileSync(join(zdot, '.zshrc'), broken)
    const result = uninstallCompletion('zsh', ctx(home, { ZDOTDIR: zdot }))
    const failed = result.rc.find((entry) => entry.status === 'failed')
    expect(failed).toBeDefined()
    expect(failed!.path).toBe(join(zdot, '.zshrc'))
    expect(failed!.reason).toContain(join(zdot, '.zshrc'))
    expect(readFileSync(join(zdot, '.zshrc'), 'utf8')).toBe(broken)
    expect(result.rc).toContainEqual(
      expect.objectContaining({ path: join(home, '.zshrc'), status: 'removed' }),
    )
    expect(hasCospecBlock(join(home, '.zshrc'))).toBe(false)
  })

  test('unset, empty, relative and tilde ZDOTDIR look at ~/.zshrc alone', () => {
    for (const zdotdir of [undefined, '', 'rel/dir', '~/z']) {
      const home = mkHome()
      const env = zdotdir === undefined ? {} : { ZDOTDIR: zdotdir }
      installCompletion('zsh', SCRIPT, ctx(home, env))
      inFreshCwd((cwd) => {
        const result = uninstallCompletion('zsh', ctx(home, env))
        expect(result.rc).toEqual([
          expect.objectContaining({ path: join(home, '.zshrc'), status: 'removed' }),
        ])
        expect(readdirSync(cwd)).toEqual([])
      })
    }
  })

  // The binary's `hasZshrcConfig` swallows every read error, so a candidate it
  // cannot read holds no block and the run still succeeds.
  const UNREADABLE: readonly {
    readonly name: string
    readonly make: (zdot: string) => string
  }[] = [
    {
      name: 'ZDOTDIR a regular file (ENOTDIR)',
      make: (zdot) => {
        const file = join(zdot, 'a-file')
        writeFileSync(file, 'not a directory')
        return file
      },
    },
    {
      name: 'a .zshrc that is a link loop (ELOOP)',
      make: (zdot) => {
        symlinkSync('.zshrc', join(zdot, '.zshrc'))
        return zdot
      },
    },
    {
      name: 'a .zshrc that is a link to a directory (EISDIR)',
      make: (zdot) => {
        symlinkSync(mkHome(), join(zdot, '.zshrc'))
        return zdot
      },
    },
    {
      name: 'a .zshrc that is a directory (EISDIR)',
      make: (zdot) => {
        mkdirSync(join(zdot, '.zshrc'))
        return zdot
      },
    },
  ]

  for (const row of UNREADABLE) {
    test(`an unreadable $ZDOTDIR/.zshrc is no failure: ${row.name}, a stray ~/.zshrc block is still cleaned`, () => {
      const home = mkHome()
      installCompletion('zsh', SCRIPT, ctx(home))
      const zdotdir = row.make(mkHome())
      const result = uninstallCompletion('zsh', ctx(home, { ZDOTDIR: zdotdir }))
      expect(result.rc.filter((entry) => entry.status === 'failed')).toEqual([])
      expect(result.rc).toContainEqual(
        expect.objectContaining({ path: join(home, '.zshrc'), status: 'removed' }),
      )
      expect(result.rc).toContainEqual(
        expect.objectContaining({ path: join(zdotdir, '.zshrc'), status: 'absent' }),
      )
      expect(hasCospecBlock(join(home, '.zshrc'))).toBe(false)
    })
  }

  test('an unreadable ~/.zshrc alone is absent too, the script is still removed', () => {
    const home = mkHome()
    installCompletion('zsh', SCRIPT, ctx(home))
    rmSync(join(home, '.zshrc'))
    mkdirSync(join(home, '.zshrc'))
    const result = uninstallCompletion('zsh', ctx(home))
    expect(result.scriptRemoved).toBe(true)
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(home, '.zshrc'), status: 'absent' }),
    ])
  })

  test.skipIf(process.getuid?.() === 0)(
    'the primary $ZDOTDIR/.zshrc the user cannot read is a failure naming it (EACCES), as on main',
    () => {
      const home = mkHome()
      const zdot = mkHome()
      const env = { ZDOTDIR: zdot }
      installCompletion('zsh', SCRIPT, ctx(home, env))
      chmodSync(join(zdot, '.zshrc'), 0o000)
      try {
        const result = uninstallCompletion('zsh', ctx(home, env))
        expect(result.rc).toContainEqual(
          expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'failed' }),
        )
        const failed = result.rc.find((entry) => entry.status === 'failed')
        expect(failed?.reason).toContain(join(zdot, '.zshrc'))
        expect(failed?.reason).toContain('EACCES')
      } finally {
        chmodSync(join(zdot, '.zshrc'), 0o644)
      }
    },
  )

  test.skipIf(process.getuid?.() === 0)(
    'the primary ~/.zshrc the user cannot read is a failure naming it (EACCES), no ZDOTDIR',
    () => {
      const home = mkHome()
      installCompletion('zsh', SCRIPT, ctx(home))
      chmodSync(join(home, '.zshrc'), 0o000)
      try {
        const result = uninstallCompletion('zsh', ctx(home))
        expect(result.scriptRemoved).toBe(true)
        expect(result.rc).toEqual([
          expect.objectContaining({ path: join(home, '.zshrc'), status: 'failed' }),
        ])
        expect(result.rc[0]?.reason).toContain('EACCES')
      } finally {
        chmodSync(join(home, '.zshrc'), 0o644)
      }
    },
  )

  test('an additional ~/.zshrc that is not a file is skipped while the primary is cleaned', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: zdot }
    installCompletion('zsh', SCRIPT, ctx(home, env))
    mkdirSync(join(home, '.zshrc'))
    const result = uninstallCompletion('zsh', ctx(home, env))
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'removed' }),
      expect.objectContaining({ path: join(home, '.zshrc'), status: 'absent' }),
    ])
  })

  test.skipIf(process.getuid?.() === 0)(
    'an additional ~/.zshrc the user cannot read is reported (EACCES), the primary is still cleaned',
    () => {
      const home = mkHome()
      const zdot = mkHome()
      const env = { ZDOTDIR: zdot }
      installCompletion('zsh', SCRIPT, ctx(home, env))
      writeFileSync(join(home, '.zshrc'), '# COSPEC:START\nx\n# COSPEC:END\n')
      chmodSync(join(home, '.zshrc'), 0o000)
      try {
        const result = uninstallCompletion('zsh', ctx(home, env))
        expect(result.rc).toContainEqual(
          expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'removed' }),
        )
        expect(result.rc).toContainEqual(
          expect.objectContaining({ path: join(home, '.zshrc'), status: 'failed' }),
        )
      } finally {
        chmodSync(join(home, '.zshrc'), 0o644)
      }
    },
  )

  test('Oh My Zsh uninstall edits no rc file, as the binary does', () => {
    const home = mkHome()
    const zdot = mkHome()
    installCompletion('zsh', SCRIPT, ctx(home))
    const strayRc = readFileSync(join(home, '.zshrc'), 'utf8')
    const env = { ZSH: join(home, 'omz'), ZDOTDIR: zdot }
    const result = uninstallCompletion('zsh', ctx(home, env))
    expect(result.rc).toEqual([])
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe(strayRc)
  })
})

describe('zsh rc file that is a symbolic link', () => {
  /** `<zdot>/.zshrc` -> a file in a directory elsewhere, as a dotfile manager lays it out. */
  function linkedRc(zdot: string, body: string): { link: string; target: string } {
    const managed = mkHome()
    const target = join(managed, 'dotfiles-zshrc')
    writeFileSync(target, body)
    const link = join(zdot, '.zshrc')
    symlinkSync(target, link)
    return { link, target }
  }

  test('install writes the block into the link target and the link stays a link', () => {
    const home = mkHome()
    const zdot = mkHome()
    const { link, target } = linkedRc(zdot, 'export MANAGED=1\n')
    const result = installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    expect(result.rc).toEqual([expect.objectContaining({ path: link, status: 'configured' })])
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readlinkSync(link)).toBe(target)
    expect(hasCospecBlock(target)).toBe(true)
    expect(readFileSync(target, 'utf8').endsWith('\nexport MANAGED=1\n')).toBe(true)
  })

  test('uninstall removes the block from the link target and the link stays a link', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: zdot }
    const { link, target } = linkedRc(zdot, 'export MANAGED=1\n')
    installCompletion('zsh', SCRIPT, ctx(home, env))
    const result = uninstallCompletion('zsh', ctx(home, env))
    expect(result.rc).toContainEqual(expect.objectContaining({ path: link, status: 'removed' }))
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(target, 'utf8')).toBe('export MANAGED=1\n')
  })

  test('install and uninstall report the resolved target on the outcome', () => {
    const home = mkHome()
    const zdot = mkHome()
    const env = { ZDOTDIR: zdot }
    const { link, target } = linkedRc(zdot, 'export MANAGED=1\n')
    const resolved = realpathSync(target)
    const installed = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(installed.rc).toEqual([
      expect.objectContaining({ path: link, resolvedPath: resolved, status: 'configured' }),
    ])
    const removed = uninstallCompletion('zsh', ctx(home, env))
    expect(removed.rc).toContainEqual(
      expect.objectContaining({ path: link, resolvedPath: resolved, status: 'removed' }),
    )
  })

  test('a chain of dangling links is named by the file the write creates, and uninstall names the same', () => {
    const home = mkHome()
    const root = mkHome()
    const zdot = join(root, 'z')
    const dots = join(root, 'dots')
    mkdirSync(zdot)
    mkdirSync(dots)
    // .zshrc -> ../dots/mid -> final (missing): two hops, the last one relative.
    symlinkSync(join('..', 'dots', 'mid'), join(zdot, '.zshrc'))
    symlinkSync('final', join(dots, 'mid'))
    const final = join(realpathSync(dots), 'final')
    const env = { ZDOTDIR: zdot }

    const installed = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(installed.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), resolvedPath: final }),
    ])
    expect(hasCospecBlock(final)).toBe(true)
    expect(lstatSync(join(zdot, '.zshrc')).isSymbolicLink()).toBe(true)
    expect(lstatSync(join(dots, 'mid')).isSymbolicLink()).toBe(true)

    const removed = uninstallCompletion('zsh', ctx(home, env))
    expect(removed.rc).toContainEqual(
      expect.objectContaining({ path: join(zdot, '.zshrc'), resolvedPath: final }),
    )
  })

  test('a dangling link in a symlinked ZDOTDIR resolves `..` against the directory it physically sits in', () => {
    const home = mkHome()
    const root = mkHome()
    // zlink -> real/zdir; real/zdir/.zshrc -> ../dots/final. The kernel resolves the
    // `..` from real/zdir, so the file lands in real/dots, not in <root>/dots.
    mkdirSync(join(root, 'real', 'zdir'), { recursive: true })
    mkdirSync(join(root, 'real', 'dots'))
    symlinkSync(join('real', 'zdir'), join(root, 'zlink'))
    symlinkSync(join('..', 'dots', 'final'), join(root, 'real', 'zdir', '.zshrc'))
    const env = { ZDOTDIR: join(root, 'zlink') }
    const final = join(realpathSync(root), 'real', 'dots', 'final')

    const installed = installCompletion('zsh', SCRIPT, ctx(home, env))
    expect(installed.rc).toEqual([
      expect.objectContaining({ path: join(root, 'zlink', '.zshrc'), resolvedPath: final }),
    ])
    expect(hasCospecBlock(final)).toBe(true)

    const removed = uninstallCompletion('zsh', ctx(home, env))
    expect(removed.rc).toContainEqual(
      expect.objectContaining({ path: join(root, 'zlink', '.zshrc'), resolvedPath: final }),
    )
  })

  test('an intermediate hop inside a symlinked directory resolves `..` against its physical directory', () => {
    const root = mkHome()
    // home/.zshrc -> ../dl/mid, with dl -> real/deep and real/deep/mid -> ../final (missing).
    mkdirSync(join(root, 'home'))
    mkdirSync(join(root, 'real', 'deep'), { recursive: true })
    symlinkSync(join('real', 'deep'), join(root, 'dl'))
    symlinkSync(join('..', 'dl', 'mid'), join(root, 'home', '.zshrc'))
    symlinkSync(join('..', 'final'), join(root, 'real', 'deep', 'mid'))
    const rootHome = join(root, 'home')
    const final = join(realpathSync(root), 'real', 'final')

    const installed = installCompletion('zsh', SCRIPT, ctx(rootHome))
    expect(installed.rc).toEqual([
      expect.objectContaining({ path: join(rootHome, '.zshrc'), resolvedPath: final }),
    ])
    expect(hasCospecBlock(final)).toBe(true)

    const removed = uninstallCompletion('zsh', ctx(rootHome))
    expect(removed.rc).toContainEqual(
      expect.objectContaining({ path: join(rootHome, '.zshrc'), resolvedPath: final }),
    )
  })

  test('a hop with `..` after a symlinked directory in its own target is read by the kernel', () => {
    const root = mkHome()
    // .zshrc -> sub/../x where sub -> real/inner: `..` leaves real/inner, so x is in real.
    mkdirSync(join(root, 'home'))
    mkdirSync(join(root, 'real', 'inner'), { recursive: true })
    symlinkSync(join('..', 'real', 'inner'), join(root, 'home', 'sub'))
    // A literal string: `path.join` would fold the `..` away.
    symlinkSync('sub/../x', join(root, 'home', '.zshrc'))
    const rootHome = join(root, 'home')
    const final = join(realpathSync(root), 'real', 'x')
    const installed = installCompletion('zsh', SCRIPT, ctx(rootHome))
    expect(installed.rc[0]).toMatchObject({ resolvedPath: final })
    expect(hasCospecBlock(final)).toBe(true)
  })

  test('a link to an existing file through a symlinked directory is named by its real path', () => {
    const root = mkHome()
    mkdirSync(join(root, 'home'))
    mkdirSync(join(root, 'real'))
    writeFileSync(join(root, 'real', 'rc'), '# user\n')
    symlinkSync('real', join(root, 'alias'))
    symlinkSync(join('..', 'alias', 'rc'), join(root, 'home', '.zshrc'))
    const installed = installCompletion('zsh', SCRIPT, ctx(join(root, 'home')))
    expect(installed.rc[0]).toMatchObject({ resolvedPath: join(realpathSync(root), 'real', 'rc') })
  })

  test('a single dangling link is named by its target, resolved through a symlinked directory', () => {
    const home = mkHome()
    const root = mkHome()
    const zdot = join(root, 'z')
    mkdirSync(zdot)
    mkdirSync(join(root, 'real'))
    symlinkSync('real', join(root, 'alias'))
    symlinkSync(join(root, 'alias', 'zshrc'), join(zdot, '.zshrc'))
    const result = installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    expect(result.rc[0]).toMatchObject({
      resolvedPath: join(realpathSync(join(root, 'real')), 'zshrc'),
    })
  })

  test('a dangling link whose directory is missing fails, and the failure names the link and the missing target', () => {
    const home = mkHome()
    const zdot = mkHome()
    const missing = join(mkHome(), 'no-such-dir', 'zshrc')
    symlinkSync(missing, join(zdot, '.zshrc'))
    const result = installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
    const [rc] = result.rc
    expect(rc).toMatchObject({
      path: join(zdot, '.zshrc'),
      status: 'failed',
      resolvedPath: missing,
    })
    expect(rc!.reason).toContain(join(zdot, '.zshrc'))
    expect(rc!.reason).toContain(`symbolic link to ${missing}`)
  })

  test('NO_AUTO_CONFIG names the target of a link too, and writes nothing', () => {
    const home = mkHome()
    const zdot = mkHome()
    const { link, target } = linkedRc(zdot, 'export MANAGED=1\n')
    const result = installCompletion(
      'zsh',
      SCRIPT,
      ctx(home, { ZDOTDIR: zdot, OPENSPEC_NO_AUTO_CONFIG: '1' }),
    )
    expect(result.rc).toEqual([
      expect.objectContaining({
        path: link,
        resolvedPath: realpathSync(target),
        status: 'disabled',
      }),
    ])
    expect(readFileSync(target, 'utf8')).toBe('export MANAGED=1\n')
  })

  test('NO_AUTO_CONFIG with a link that cannot be resolved is still disabled, never failed', () => {
    const home = mkHome()
    const zdot = mkHome()
    const file = join(mkHome(), 'plain-file')
    writeFileSync(file, 'x')
    symlinkSync(join(file, 'x'), join(zdot, '.zshrc'))
    const result = installCompletion(
      'zsh',
      SCRIPT,
      ctx(home, { ZDOTDIR: zdot, OPENSPEC_NO_AUTO_CONFIG: '1' }),
    )
    expect(result.rc).toEqual([
      expect.objectContaining({ path: join(zdot, '.zshrc'), status: 'disabled' }),
    ])
    expect(result.rc[0]?.resolvedPath).toBeUndefined()
    expect(result.warnings).toEqual([])
  })

  test.skipIf(process.getuid?.() === 0)(
    'a read-only link target fails, and the failure names the link and the target (EACCES)',
    () => {
      const home = mkHome()
      const zdot = mkHome()
      const { link, target } = linkedRc(zdot, 'export MANAGED=1\n')
      chmodSync(target, 0o444)
      const result = installCompletion('zsh', SCRIPT, ctx(home, { ZDOTDIR: zdot }))
      const [rc] = result.rc
      expect(rc).toMatchObject({ path: link, status: 'failed', resolvedPath: realpathSync(target) })
      expect(rc!.reason).toContain(`symbolic link to ${realpathSync(target)}`)
      expect(readFileSync(target, 'utf8')).toBe('export MANAGED=1\n')
    },
  )

  test('bash and PowerShell name a symlinked rc file by its target as zsh does', () => {
    const home = mkHome()
    const bashTarget = join(mkHome(), 'bashrc')
    writeFileSync(bashTarget, '# user\n')
    symlinkSync(bashTarget, join(home, '.bashrc'))
    const bash = installCompletion('bash', SCRIPT, ctx(home))
    expect(bash.rc).toEqual([
      expect.objectContaining({
        path: join(home, '.bashrc'),
        resolvedPath: realpathSync(bashTarget),
        status: 'configured',
      }),
    ])
    expect(hasCospecBlock(bashTarget)).toBe(true)
    expect(uninstallCompletion('bash', ctx(home)).rc).toEqual([
      expect.objectContaining({ resolvedPath: realpathSync(bashTarget), status: 'removed' }),
    ])

    const profile = join(home, 'profile.ps1')
    const psTarget = join(mkHome(), 'profile.ps1')
    writeFileSync(psTarget, '# user\n')
    symlinkSync(psTarget, profile)
    const ps = installCompletion('powershell', SCRIPT, ctx(home, { PROFILE: profile }))
    expect(ps.rc[0]).toMatchObject({ path: profile, resolvedPath: realpathSync(psTarget) })
  })

  test('uninstall bash with ~/.bashrc a directory skips it as holding no block, as the binary does', () => {
    const home = mkHome()
    mkdirSync(join(home, '.bashrc'))
    const result = uninstallCompletion('bash', ctx(home))
    expect(result.rc).toEqual([{ path: join(home, '.bashrc'), status: 'absent' }])
  })

  test('a link inside home to a file elsewhere is written through the same way without ZDOTDIR', () => {
    const home = mkHome()
    const { link, target } = linkedRc(home, '# managed\n')
    installCompletion('zsh', SCRIPT, ctx(home))
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(hasCospecBlock(target)).toBe(true)
    expect(target.startsWith(home + sep)).toBe(false)
  })
})
