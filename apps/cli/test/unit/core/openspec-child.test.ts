// The marker of the one spawn that runs the OpenSpec entry (`core/openspec-child.ts`).

import { describe, expect, test } from 'bun:test'

import {
  OPENSPEC_CALL_ENV,
  OPENSPEC_ENTRY,
  type OpenspecCall,
  type OpenspecProcess,
  takeOpenspecCall,
  TRANSPILER_CACHE_ENV,
} from '../../../src/core/openspec-child.ts'

const PARENT = 4321

const CALL: OpenspecCall = {
  parent: PARENT,
  prompts: true,
  places: { cache: '/cache/cospec', temp: '/tmp' },
}

/** A process started with `args` and `marker` in the call variable, none when undefined. */
function started(args: string[], marker: string | undefined): OpenspecProcess {
  return {
    argv: ['runtime', '/entry', ...args],
    env: { HOME: '/home/x', ...(marker === undefined ? {} : { [OPENSPEC_CALL_ENV]: marker }) },
    ppid: PARENT,
  }
}

describe('takeOpenspecCall', () => {
  test('honours the hidden word with a marker that names the parent', () => {
    const self = started([OPENSPEC_ENTRY, '--no-color', 'list'], JSON.stringify(CALL))
    expect(takeOpenspecCall(self)).toEqual(CALL)
    expect(self.argv).toEqual(['runtime', '/entry', '--no-color', 'list'])
    expect(self.env).toEqual({ HOME: '/home/x' })
  })

  test.each([
    ['no marker', [OPENSPEC_ENTRY, 'list'], undefined],
    [
      "another process's marker",
      [OPENSPEC_ENTRY, 'list'],
      JSON.stringify({ ...CALL, parent: PARENT + 1 }),
    ],
    ['a marker that is no JSON', [OPENSPEC_ENTRY, 'list'], '{'],
    ['a marker that is JSON null', [OPENSPEC_ENTRY, 'list'], 'null'],
    ['a marker that is a number', [OPENSPEC_ENTRY, 'list'], String(PARENT)],
    ['an empty marker', [OPENSPEC_ENTRY, 'list'], ''],
    ['a marker without the hidden word', ['list'], JSON.stringify(CALL)],
    ['the hidden word after a command', ['list', OPENSPEC_ENTRY], JSON.stringify(CALL)],
  ])('%s: a cospec run, its arguments kept and the variable removed', (_, args, marker) => {
    const self = started([...args], marker)
    expect(takeOpenspecCall(self)).toBeUndefined()
    expect(self.argv).toEqual(['runtime', '/entry', ...args])
    expect(self.env).toEqual({ HOME: '/home/x' })
  })

  test.each([
    ['held nothing', null, undefined],
    ['held a path', '/bun-cache', '/bun-cache'],
    ['held the value that turns it off', '0', '0'],
  ])('gives back a transpiler cache variable that %s', (_, was, expected) => {
    const self = started([OPENSPEC_ENTRY], JSON.stringify({ ...CALL, transpilerCache: was }))
    self.env[TRANSPILER_CACHE_ENV] = '0'
    takeOpenspecCall(self)
    expect<string | undefined>(self.env[TRANSPILER_CACHE_ENV]).toBe(expected)
  })

  test('leaves the transpiler cache variable of a call that names none', () => {
    const self = started([OPENSPEC_ENTRY], JSON.stringify(CALL))
    self.env[TRANSPILER_CACHE_ENV] = '/bun-cache'
    takeOpenspecCall(self)
    expect(self.env[TRANSPILER_CACHE_ENV]).toBe('/bun-cache')
  })

  test('reads this process by default, and removes the variable from its environment', () => {
    process.env[OPENSPEC_CALL_ENV] = JSON.stringify({ ...CALL, parent: process.ppid })
    expect(takeOpenspecCall()).toBeUndefined()
    expect(process.env[OPENSPEC_CALL_ENV]).toBeUndefined()
  })
})
