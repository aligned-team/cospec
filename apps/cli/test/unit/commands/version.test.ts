// `cospec version` (change openspec-1-15-parity, task 5.1) and `cospec install`:
// install-type detection, the registry endpoint rules, version comparison, the
// document shape, and the installer helpers — no network, no spawn; the real-path rows alone read
// a temporary directory.

import { describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  checkSource,
  installerEnv,
  installerUrl,
  removeCommandFor,
} from '../../../src/commands/install.ts'
import {
  buildDocument,
  checkForUpdate,
  compareVersions,
  DEFAULT_REGISTRY_URL,
  describeWrapped,
  detectChannel,
  detectInstall,
  type InstallInfo,
  type InstallProbe,
  installProbe,
  isCompiledModulePath,
  latestFromRegistry,
  NIX_UPDATE_ADVICE,
  realExecPath,
  registryUrl,
  renderText,
  upgradeAdvice,
  upgradeCommand,
} from '../../../src/commands/version.ts'
import { commandRow } from '../../../src/core/command-table.ts'
import { OPT_OUT_NAMES, optOutCases } from '../../fixtures/opt-out-matrix.ts'

const COMPILED: InstallProbe = {
  compiled: true,
  execPath: '/usr/local/bin/cospec',
  realPath: '/usr/local/bin/cospec',
  sourceDir: '/src/apps/cli',
}

describe('detectInstall', () => {
  test('a source run is source, located at the package directory', () => {
    expect(detectInstall({ ...COMPILED, compiled: false })).toEqual({
      location: '/src/apps/cli',
      packageManager: null,
      scope: 'source',
      type: 'source',
    })
  })

  test('the compiled binary with no launcher marker is standalone', () => {
    expect(detectInstall(COMPILED)).toEqual({
      location: '/usr/local/bin',
      packageManager: null,
      scope: 'standalone',
      type: 'standalone',
    })
  })

  test('a binary under a mise install dir is mise', () => {
    const execPath = '/home/u/.local/share/mise/installs/cospec/1.0.0/cospec'
    const probe = { ...COMPILED, execPath, realPath: execPath }
    expect(detectInstall(probe).type).toBe('mise')
  })

  const launched: [string, string, InstallInfo['type'], InstallInfo['scope']][] = [
    ['/usr/lib/node_modules/@aligned-team/cospec/bin/cospec.js', 'npm', 'npm-global', 'global'],
    [
      '/home/u/.npm/_npx/ab12/node_modules/@aligned-team/cospec/bin/cospec.js',
      'npm',
      'npx',
      'temporary',
    ],
    [
      '/tmp/bunx-501-@aligned-team/cospec@latest/node_modules/@aligned-team/cospec/bin/cospec.js',
      'bun',
      'bunx',
      'temporary',
    ],
    [
      'C:\\Users\\u\\AppData\\Local\\npm-cache\\_npx\\ab\\node_modules\\@aligned-team\\cospec\\bin\\cospec.js',
      'npm',
      'npx',
      'temporary',
    ],
  ]
  for (const [launcher, pm, type, scope] of launched) {
    test(`a launcher at ${launcher} is ${type}`, () => {
      const info = detectInstall({ ...COMPILED, launcher })
      expect(info.type).toBe(type)
      expect(info.packageManager).toBe(pm as InstallInfo['packageManager'])
      expect(info.scope).toBe(scope)
    })
  }

  test('a launcher inside a mise install is mise, not npm-global', () => {
    const launcher =
      '/home/u/.local/share/mise/installs/npm-aligned-team-cospec/1.0.0/node_modules/@aligned-team/cospec/bin/cospec.js'
    expect(detectInstall({ ...COMPILED, launcher }).type).toBe('mise')
  })
})

const nixAt = (location: string): InstallInfo => ({
  location,
  packageManager: null,
  scope: 'standalone',
  type: 'nix',
})

describe('detectInstall on a Nix store binary', () => {
  const storeBin = '/nix/store/abc-cospec-1.0.0/bin'
  const stored: InstallProbe = {
    ...COMPILED,
    execPath: `${storeBin}/cospec`,
    realPath: `${storeBin}/cospec`,
  }
  test('a store path is nix', () => {
    expect(detectInstall(stored)).toEqual(nixAt(storeBin))
  })

  test('a profile link whose real path is in the store is nix', () => {
    const probe = { ...stored, execPath: '/home/u/.nix-profile/bin/cospec' }
    expect(detectInstall(probe)).toEqual(nixAt('/home/u/.nix-profile/bin'))
  })

  test('an inherited launcher marker does not override the store', () => {
    const launcher = '/usr/lib/node_modules/@aligned-team/cospec/bin/cospec.js'
    expect(detectInstall({ ...stored, launcher })).toEqual(nixAt(storeBin))
  })

  test('a mise path whose real path is in the store is nix', () => {
    const execPath = '/home/u/.local/share/mise/installs/cospec/1.0.0/cospec'
    expect(detectInstall({ ...stored, execPath }).type).toBe('nix')
  })

  test('cospec install still sees a store binary as standalone, in its own directory', () => {
    const channel = detectChannel(stored)
    expect(channel).toEqual({ ...nixAt(storeBin), type: 'standalone' })
    expect(installerEnv(undefined, channel, stored.execPath, {}).COSPEC_INSTALL_DIR).toBe(storeBin)
  })

  test.each([
    ['mise', '/home/u/.local/share/mise/installs/cospec/1.0.0/cospec', undefined],
    ['npm-global', `${storeBin}/cospec`, '/usr/lib/node_modules/x/bin/cospec.js'],
  ] as const)('cospec install still sees a store binary from %s', (type, execPath, launcher) => {
    const probe = { ...stored, execPath, ...(launcher === undefined ? {} : { launcher }) }
    expect(detectChannel(probe).type).toBe(type)
  })

  test('a source checkout in the store is still source', () => {
    expect(detectInstall({ ...stored, compiled: false }).type).toBe('source')
  })

  test.each([
    '/home/u/nix/store/x/bin/cospec',
    '/nix/storeroom/cospec',
    '/nix/store-old/x/bin/cospec',
  ])('%s is not nix', (path) => {
    expect(detectInstall({ ...COMPILED, execPath: path, realPath: path }).type).toBe('standalone')
  })
})

describe('realExecPath', () => {
  test.skipIf(process.platform === 'win32')('resolves a symlink to the file it names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cospec-exec-'))
    try {
      const file = join(dir, 'cospec')
      const link = join(dir, 'link')
      writeFileSync(file, '')
      symlinkSync(file, link)
      expect(realExecPath(link)).toBe(join(realpathSync(dir), 'cospec'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('returns a path it cannot resolve unchanged', () => {
    const missing = join(tmpdir(), 'cospec-no-such-dir', 'cospec')
    expect(realExecPath(missing)).toBe(missing)
  })
})

describe('installProbe', () => {
  test.skipIf(process.platform === 'win32')(
    'the binary’s real path is read through a symlink',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'cospec-probe-'))
      try {
        const file = join(dir, 'cospec')
        const link = join(dir, 'link')
        writeFileSync(file, '')
        symlinkSync(file, link)
        const probe = installProbe(link, true, {})
        expect(probe.execPath).toBe(link)
        expect(probe.realPath).toBe(join(realpathSync(dir), 'cospec'))
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )

  test('a source run keeps its runtime’s path', () => {
    expect(installProbe('/opt/bun', false, {}).realPath).toBe('/opt/bun')
  })

  test('the launcher marker is passed on only when it is set', () => {
    const env = { COSPEC_NPM_LAUNCHER: '/x/bin/cospec.js' }
    expect(installProbe('/opt/cospec', false, env).launcher).toBe('/x/bin/cospec.js')
    expect(installProbe('/opt/cospec', false, { COSPEC_NPM_LAUNCHER: '' })).not.toHaveProperty(
      'launcher',
    )
  })
})

test('isCompiledModulePath recognises Bun’s virtual filesystem on POSIX and Windows', () => {
  expect(isCompiledModulePath('/$bunfs/root/cospec')).toBe(true)
  expect(isCompiledModulePath('B:\\~BUN\\root\\cospec.exe')).toBe(true)
  expect(isCompiledModulePath('/repo/apps/cli/src/commands/version.ts')).toBe(false)
})

describe('registryUrl', () => {
  test('defaults to the npm registry entry', () => {
    expect(registryUrl({})).toBe(DEFAULT_REGISTRY_URL)
  })
  test('COSPEC_NO_UPDATE_CHECK disables it', () => {
    expect(registryUrl({ COSPEC_NO_UPDATE_CHECK: '1' })).toBeNull()
    expect(registryUrl({ COSPEC_NO_UPDATE_CHECK: '0' })).toBe(DEFAULT_REGISTRY_URL)
  })
  // OpenSpec 1.17.0's `isCheckEnabled` turns the check off for any defined
  // OPENSPEC_NO_UPDATE_CHECK, `0` and the empty string included; cospec's own COSPEC_ spelling is
  // off for those two (core/opt-out.ts).
  test.each(['1', 'true', 'yes', '0', '', '2', ' 1'])(
    'OPENSPEC_NO_UPDATE_CHECK=%p disables it, as it does in OpenSpec',
    (value) => {
      expect(registryUrl({ OPENSPEC_NO_UPDATE_CHECK: value })).toBeNull()
    },
  )
  test.each(['0', ''])('COSPEC_NO_UPDATE_CHECK=%p leaves the check on', (value) => {
    expect(registryUrl({ COSPEC_NO_UPDATE_CHECK: value })).toBe(DEFAULT_REGISTRY_URL)
  })
  test('a value off under one prefix never overrides an on under the other', () => {
    expect(registryUrl({ COSPEC_NO_UPDATE_CHECK: '0', OPENSPEC_NO_UPDATE_CHECK: '1' })).toBeNull()
    expect(registryUrl({ COSPEC_NO_UPDATE_CHECK: '1', OPENSPEC_NO_UPDATE_CHECK: '0' })).toBeNull()
    expect(registryUrl({ COSPEC_NO_UPDATE_CHECK: '0', OPENSPEC_NO_UPDATE_CHECK: '0' })).toBeNull()
  })
  test('checkForUpdate asks nobody when OPENSPEC_NO_UPDATE_CHECK is set', async () => {
    const out = await checkForUpdate('1.0.0', {
      OPENSPEC_NO_UPDATE_CHECK: '1',
      COSPEC_REGISTRY_URL: 'http://127.0.0.1:9/never-asked',
    })
    expect(out).toEqual({ status: 'disabled', latest: null })
  })
  test('goes through the opt-out reader: every cell of the matrix agrees with it', async () => {
    const { optOut } = (await import('../../../src/core/opt-out.ts')) as {
      optOut: (env: Record<string, string | undefined>, name: string) => boolean
    }
    const wrong: string[] = []
    for (const c of optOutCases('NO_UPDATE_CHECK')) {
      const url = registryUrl(c.env)
      if ((url === null) !== c.on || (url === null) !== optOut(c.env, 'NO_UPDATE_CHECK'))
        wrong.push(
          `${c.label}: registryUrl gave ${String(url)}, wanted ${c.on ? 'null' : 'the registry'}`,
        )
    }
    expect(wrong).toEqual([])
  })
  test('the other two switches do not disable the version check', () => {
    for (const name of OPT_OUT_NAMES.filter((n) => n !== 'NO_UPDATE_CHECK'))
      expect(registryUrl({ [`COSPEC_${name}`]: '1', [`OPENSPEC_${name}`]: '1' })).toBe(
        DEFAULT_REGISTRY_URL,
      )
  })
  test('the --check description names both spellings', () => {
    const flag = commandRow('version')?.flags.find((f) => f.name === '--check')
    expect(flag?.description).toContain('COSPEC_NO_UPDATE_CHECK')
    expect(flag?.description).toContain('OPENSPEC_NO_UPDATE_CHECK')
  })
  test('an override must be https, or http to this machine, with no user part', () => {
    expect(registryUrl({ COSPEC_REGISTRY_URL: 'https://mirror.example/x' })).toBe(
      'https://mirror.example/x',
    )
    expect(registryUrl({ COSPEC_REGISTRY_URL: 'http://127.0.0.1:4873/latest' })).toBe(
      'http://127.0.0.1:4873/latest',
    )
    expect(registryUrl({ COSPEC_REGISTRY_URL: 'http://mirror.example/x' })).toBeNull()
    expect(registryUrl({ COSPEC_REGISTRY_URL: 'http://localhost:80@evil.example/' })).toBeNull()
    expect(registryUrl({ COSPEC_REGISTRY_URL: 'not a url' })).toBeNull()
  })
})

describe('compareVersions and latestFromRegistry', () => {
  test('orders by semver precedence, a prerelease below its release', () => {
    expect(compareVersions('1.2.10', '1.2.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBeLessThan(0)
    expect(compareVersions('0.9.0', '1.0.0')).toBeLessThan(0)
  })
  test('reads only a semver `version`', () => {
    expect(latestFromRegistry({ version: '1.2.3' })).toBe('1.2.3')
    expect(latestFromRegistry({ version: 'latest' })).toBeUndefined()
    expect(latestFromRegistry({})).toBeUndefined()
    expect(latestFromRegistry([1])).toBeUndefined()
  })
})

describe('the version document', () => {
  const install: InstallInfo = {
    location: '/usr/local/bin',
    packageManager: null,
    scope: 'standalone',
    type: 'standalone',
  }
  const wrapped = describeWrapped('1.15.0', 'embedded')

  test("without --check: upstream's keys, no update, the wrapped binary under openspec", () => {
    const doc = buildDocument('0.12.0', install, wrapped)
    expect(Object.keys(doc)).toEqual(['schemaVersion', 'version', 'install', 'openspec'])
    expect(doc.openspec).toEqual({
      version: '1.15.0',
      source: 'embedded',
      inRange: true,
      range: '>=1.0.0 <2.0.0',
    })
    expect(renderText(doc)).toBe(
      'cospec 0.12.0 (standalone)\nOpenSpec 1.15.0 (embedded, in range >=1.0.0 <2.0.0)\n',
    )
  })

  test('an available update names the command for the install type', () => {
    const doc = buildDocument('0.12.0', install, wrapped, { status: 'available', latest: '0.13.0' })
    expect(doc.update).toEqual({
      status: 'available',
      latest: '0.13.0',
      command: 'cospec install',
      canSelfUpgrade: false,
    })
    expect(renderText(doc)).toContain('Update available: 0.13.0\n  cospec install\n')
  })

  test('no command unless an update is available', () => {
    for (const status of ['current', 'disabled', 'offline'] as const)
      expect(
        buildDocument('1.0.0', install, wrapped, { status, latest: null }).update?.command,
      ).toBe(null)
  })

  test('an available update on a Nix install gives words and no command', () => {
    const nix: InstallInfo = { ...install, location: '/nix/store/abc/bin', type: 'nix' }
    const doc = buildDocument('0.12.0', nix, wrapped, { status: 'available', latest: '0.13.0' })
    expect(doc.update).toEqual({
      status: 'available',
      latest: '0.13.0',
      command: null,
      advice: NIX_UPDATE_ADVICE,
      canSelfUpgrade: false,
    })
    expect(renderText(doc)).toBe(
      'cospec 0.12.0 (nix)\n' +
        'OpenSpec 1.15.0 (embedded, in range >=1.0.0 <2.0.0)\n' +
        'Update available: 0.13.0\n' +
        '  Installed through Nix: update the flake input or the package that provides cospec.\n',
    )
  })

  test('advice appears only for an available update on a Nix install', () => {
    const nix: InstallInfo = { ...install, type: 'nix' }
    for (const status of ['current', 'disabled', 'offline'] as const) {
      const doc = buildDocument('1.0.0', nix, wrapped, { status, latest: null })
      expect(doc.update).not.toHaveProperty('advice')
      expect(doc.update?.command).toBeNull()
    }
    const other = buildDocument('1.0.0', install, wrapped, { status: 'available', latest: '2.0.0' })
    expect(other.update).not.toHaveProperty('advice')
  })

  test('only nix has advice, and it names no install command', () => {
    expect(upgradeCommand('nix')).toBeNull()
    expect(upgradeAdvice('nix')).toBe(NIX_UPDATE_ADVICE)
    for (const type of ['npm-global', 'npx', 'bunx', 'standalone', 'mise', 'source'] as const)
      expect(upgradeAdvice(type)).toBeNull()
    for (const command of ['cospec install', 'npm', 'npx'])
      expect(NIX_UPDATE_ADVICE).not.toContain(command)
  })

  test('each install type has its upgrade spelling; a source checkout has none', () => {
    expect(upgradeCommand('npm-global')).toBe('npm install -g @aligned-team/cospec@latest')
    expect(upgradeCommand('npx')).toBe('npx @aligned-team/cospec@latest')
    expect(upgradeCommand('bunx')).toBe('bunx @aligned-team/cospec@latest')
    expect(upgradeCommand('mise')).toBe('mise upgrade')
    expect(upgradeCommand('standalone')).toBe('cospec install')
    expect(upgradeCommand('source')).toBeNull()
  })

  test('a wrapped binary outside the range is flagged and names the remedy', () => {
    const out = describeWrapped('2.1.0', 'package')
    expect(out.inRange).toBe(false)
    expect(out.remedy).toContain('outside >=1.0.0 <2.0.0')
    expect(renderText(buildDocument('1.0.0', install, out))).toContain('OUT OF RANGE')
    expect(describeWrapped('unknown', 'package').inRange).toBe(false)
  })
})

describe('cospec install helpers', () => {
  const standalone: InstallInfo = {
    location: '/opt/bin',
    packageManager: null,
    scope: 'standalone',
    type: 'standalone',
  }
  const npm: InstallInfo = {
    ...standalone,
    packageManager: 'npm',
    scope: 'global',
    type: 'npm-global',
  }

  test('the installer comes from the latest release unless COSPEC_INSTALLER_BASE overrides it', () => {
    expect(installerUrl({}, 'darwin')).toBe(
      'https://github.com/aligned-team/cospec/releases/latest/download/install.sh',
    )
    expect(installerUrl({}, 'win32')).toBe(
      'https://github.com/aligned-team/cospec/releases/latest/download/install.ps1',
    )
    expect(installerUrl({ COSPEC_INSTALLER_BASE: 'http://localhost:8080/x/' }, 'linux')).toBe(
      'http://localhost:8080/x/install.sh',
    )
    expect(() => installerUrl({ COSPEC_INSTALLER_BASE: 'http://evil.example' }, 'linux')).toThrow(
      'must use https',
    )
  })

  test('checkSource refuses a user part and remote cleartext', () => {
    expect(() => checkSource('X', 'http://localhost:80@evil.example/')).toThrow()
    expect(() => checkSource('X', 'ftp://example.com')).toThrow()
    expect(checkSource('X', 'https://example.com/a/')).toBe('https://example.com/a')
  })

  test('a standalone cospec reinstalls where it runs; a requested version is passed bare', () => {
    const env = installerEnv('v1.2.3', standalone, '/opt/bin/cospec', {})
    expect(env.COSPEC_VERSION).toBe('1.2.3')
    expect(env.COSPEC_INSTALL_DIR).toBe('/opt/bin')
    expect(
      installerEnv(undefined, standalone, '/opt/bin/cospec', { COSPEC_INSTALL_DIR: '/x' })
        .COSPEC_INSTALL_DIR,
    ).toBe('/x')
    expect(installerEnv('latest', npm, '/opt/bin/cospec', {}).COSPEC_VERSION).toBeUndefined()
    expect(installerEnv(undefined, npm, '/opt/bin/cospec', {}).COSPEC_INSTALL_DIR).toBeUndefined()
  })

  test('only a package-manager copy has a removal command', () => {
    expect(removeCommandFor(npm)).toBe('npm uninstall -g @aligned-team/cospec')
    expect(removeCommandFor(standalone)).toBeNull()
  })
})

describe('list --archived floor', () => {
  test('a wrapped OpenSpec below 1.14.0 is refused; the pin and an unparseable version are not', async () => {
    const { listArchivedUnsupported } = await import('../../../src/commands/list.ts')
    expect(listArchivedUnsupported('1.13.2')).toContain('need OpenSpec >=1.14.0')
    expect(listArchivedUnsupported('1.14.0')).toBeUndefined()
    expect(listArchivedUnsupported('1.15.0')).toBeUndefined()
    expect(listArchivedUnsupported('garbage')).toBeUndefined()
  })
})
