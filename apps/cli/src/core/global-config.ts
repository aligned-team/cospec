// Where the machine-global OpenSpec config file lies, as the pinned binary's `getGlobalConfigDir`
// and `getGlobalConfigPath` (`dist/core/global-config.js`) compute it.
// `test/contract/global-config-path.test.ts` holds it to the binary's own `config path`.

import { join } from 'node:path'

type Env = Readonly<Record<string, string | undefined>>

/** The machine-global config dir. A relative variable gives a relative path. */
export function globalConfigDir(env: Env, home: string, platform: NodeJS.Platform): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, 'openspec')
  if (platform === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'openspec')
  }
  return join(home, '.config', 'openspec')
}

/** The machine-global config file, whether or not it exists. */
export function globalConfigPath(env: Env, home: string, platform: NodeJS.Platform): string {
  return join(globalConfigDir(env, home, platform), 'config.json')
}
