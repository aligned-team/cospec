// `core/global-config.ts`: the rule of the pinned binary's `getGlobalConfigDir`, with the platform
// passed in so the Windows rows run everywhere. `test/contract/global-config-path.test.ts` holds
// the rule to the binary itself.

import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { globalConfigDir, globalConfigPath } from '../../../src/core/global-config.ts'

describe('globalConfigDir follows the binary getGlobalConfigDir', () => {
  test('XDG_CONFIG_HOME wins on every platform', () => {
    expect(globalConfigDir({ XDG_CONFIG_HOME: '/xdg', APPDATA: 'C:/app' }, '/h', 'win32')).toBe(
      join('/xdg', 'openspec'),
    )
    expect(globalConfigDir({ XDG_CONFIG_HOME: '/xdg' }, '/h', 'darwin')).toBe(
      join('/xdg', 'openspec'),
    )
  })

  test('an empty XDG_CONFIG_HOME is unset', () => {
    expect(globalConfigDir({ XDG_CONFIG_HOME: '' }, '/h', 'linux')).toBe(
      join('/h', '.config', 'openspec'),
    )
  })

  test('win32 reads APPDATA, then AppData/Roaming under the home', () => {
    expect(globalConfigDir({ APPDATA: 'C:/app' }, '/h', 'win32')).toBe(join('C:/app', 'openspec'))
    expect(globalConfigDir({}, '/h', 'win32')).toBe(join('/h', 'AppData', 'Roaming', 'openspec'))
  })

  test('other platforms default to ~/.config', () => {
    expect(globalConfigDir({ APPDATA: 'C:/app' }, '/h', 'darwin')).toBe(
      join('/h', '.config', 'openspec'),
    )
  })
})

describe('globalConfigPath is the config file in that directory', () => {
  const file = (...dir: string[]): string => join(...dir, 'openspec', 'config.json')

  test('win32 reads XDG_CONFIG_HOME, then APPDATA, then AppData/Roaming under the home', () => {
    const env = { XDG_CONFIG_HOME: '/xdg', APPDATA: 'C:/app' }
    expect(globalConfigPath(env, '/h', 'win32')).toBe(file('/xdg'))
    expect(globalConfigPath({ APPDATA: 'C:/app' }, '/h', 'win32')).toBe(file('C:/app'))
    expect(globalConfigPath({ APPDATA: '' }, '/h', 'win32')).toBe(file('/h', 'AppData', 'Roaming'))
    expect(globalConfigPath({}, '/h', 'win32')).toBe(file('/h', 'AppData', 'Roaming'))
  })

  test('an empty value is unset', () => {
    expect(globalConfigPath({ XDG_CONFIG_HOME: '' }, '/h', 'linux')).toBe(file('/h', '.config'))
  })

  test('a relative value or home gives a relative path', () => {
    expect(globalConfigPath({ XDG_CONFIG_HOME: 'rel' }, '/h', 'linux')).toBe(file('rel'))
    expect(globalConfigPath({}, 'h', 'linux')).toBe(file('h', '.config'))
  })

  test('a trailing slash is not doubled', () => {
    expect(globalConfigPath({ XDG_CONFIG_HOME: '/xdg//' }, '/h', 'linux')).toBe(file('/xdg'))
    expect(globalConfigPath({}, '/h/', 'linux')).toBe(file('/h', '.config'))
  })
})
