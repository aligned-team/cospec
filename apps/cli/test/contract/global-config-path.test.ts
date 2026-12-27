// cospec computes the global config file's path in code (`core/global-config.ts`). This holds it
// to the pinned binary's own `config path` over a table of environments, so a pin bump that
// changes the rule fails here. Each row also reads the path cospec's reader reports, which shows
// which environment and home the reader passes. Unset or empty HOME is left out: it resolves to
// the account's real home.

import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import '../../src/commands/update.ts'
import { globalConfigPath } from '../../src/core/global-config.ts'
import { cleanupAll, cospec, mkTempRepo } from '../fixtures/support.ts'
import { oracle, oracleEnv } from './support/upstream-oracle.ts'

afterAll(cleanupAll)

type Vars = (root: string) => Record<string, string>

const ROWS: readonly [string, Vars][] = [
  ['an absolute XDG_CONFIG_HOME', (root) => ({ XDG_CONFIG_HOME: join(root, 'cfg') })],
  ['a trailing slash', (root) => ({ XDG_CONFIG_HOME: `${root}/cfg//` })],
  ['a relative value', () => ({ XDG_CONFIG_HOME: 'cfg' })],
  ['dot segments', () => ({ XDG_CONFIG_HOME: './a/../cfg/' })],
  ['the working directory', () => ({ XDG_CONFIG_HOME: '.' })],
  ['a blank', () => ({ XDG_CONFIG_HOME: ' ' })],
  ['a tilde', () => ({ XDG_CONFIG_HOME: '~' })],
  ['an empty value', (root) => ({ XDG_CONFIG_HOME: '', HOME: join(root, 'h') })],
  ['a relative HOME', () => ({ XDG_CONFIG_HOME: '', HOME: 'h', USERPROFILE: 'h' })],
  [
    'APPDATA',
    (root) => ({
      XDG_CONFIG_HOME: '',
      HOME: join(root, 'h'),
      USERPROFILE: join(root, 'h'),
      APPDATA: join(root, 'app'),
    }),
  ],
]

describe("the global config path is the binary's", () => {
  test.each(ROWS)(
    '%s',
    async (_, vars) => {
      const root = mkTempRepo()
      const env = { ...oracleEnv(root), ...vars(root) }
      const printed = await oracle(['config', 'path'], root, { env: vars(root) })
      expect(printed.exitCode, printed.stderr).toBe(0)
      const want = printed.stdout.slice(0, -1)

      expect(globalConfigPath(env, env.HOME!, process.platform)).toBe(want)
      for (const args of [[], ['--cwd', join(root, '.oracle-home')]]) {
        const argv = ['update', 'gone', '--dry-run', '--json', ...args]
        const res = await cospec(argv, { cwd: root, env })
        const doc = JSON.parse(res.stdout) as { installation: { settings: { config: string } } }
        expect(doc.installation.settings.config).toBe(want)
      }
    },
    30_000,
  )
})
