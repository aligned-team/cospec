// The findings report `validate`, `apply`, `archive` and `sync-specs` share, and `view`, are
// coloured only when the stream they are written to is a terminal. Each command makes that call
// itself, so every row runs for each of them. `cospec()` sets `NO_COLOR=1`, which turns colour off
// by itself, so every row that asks about the terminal runs without the variable.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ptyRun, terminalText } from '../contract/support/pty.ts'
import {
  cleanupAll,
  cospec,
  entryArgv,
  envWithoutColorForcing,
  mkTempRepo,
  ptyAvailable,
  writeFiles,
} from '../fixtures/support.ts'
import { authorFeat } from './support.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/apply.ts'
import '../../src/commands/archive.ts'
import '../../src/commands/init.ts'
import '../../src/commands/sync-specs.ts'
import '../../src/commands/validate.ts'
import '../../src/commands/view.ts'

afterAll(cleanupAll)

const CHANGE = 'add-widgets'
const ESC = '\x1b'
const RED_MARK = `${ESC}[31m✗${ESC}[0m ${CHANGE}`
const RED_LEVEL = `${ESC}[31mERROR  ${ESC}[0m`
const BOLD_TITLE = `${ESC}[1mcospec Dashboard${ESC}[0m`

const report = (command: string) => ({
  command,
  argv: [command, CHANGE],
  exitCode: 1,
  text: 'proposal/sections',
  coloured: [RED_MARK, RED_LEVEL],
})

/** Every command that colours: its argv, what it answers, and what a terminal shows coloured. */
const RUNS = [
  report('validate'),
  report('apply'),
  report('archive'),
  report('sync-specs'),
  {
    command: 'view',
    argv: ['view'],
    exitCode: 0,
    text: 'cospec Dashboard',
    coloured: [BOLD_TITLE],
  },
]

/** A project whose one change every report command in `RUNS` refuses with a findings report. */
let root: string

beforeAll(async () => {
  root = mkTempRepo({ git: true })
  const init = await cospec(['init', '--harness', 'none', '--no-gate', '--yes'], { cwd: root })
  expect(init.exitCode).toBe(0)
  authorFeat(root, CHANGE, 'widgets')
  writeFiles(root, { [`openspec/changes/${CHANGE}/proposal.md`]: '# change\n\n## Why\n\nshort\n' })
}, 60_000)

/** The environment of a run on a terminal: nothing forces colour on or off. */
function terminalEnv(): Record<string, string> {
  const env = envWithoutColorForcing()
  delete env.NO_COLOR
  return { ...env, OPENSPEC_NO_COMPLETIONS: '1' }
}

describe('piped output has no colour codes', () => {
  for (const { command, argv, exitCode, text } of RUNS)
    test(`${command} with stdout and stderr piped and NO_COLOR unset`, async () => {
      const res = await cospec(argv, { cwd: root, unset: ['NO_COLOR'] })
      expect(res.exitCode).toBe(exitCode)
      expect(res.stdout).toContain(text)
      expect(res.stdout).not.toContain(ESC)
      expect(res.stderr).not.toContain(ESC)
    }, 60_000)
})

describe.if(ptyAvailable())('output on a terminal', () => {
  for (const { command, argv, exitCode, text, coloured } of RUNS) {
    test(`${command} is coloured and otherwise reads as the piped output`, async () => {
      const piped = await cospec(argv, { cwd: root })
      const run = await ptyRun(entryArgv(argv), { cwd: root, env: terminalEnv() })
      expect(run.exitCode).toBe(exitCode)
      for (const mark of coloured) expect(run.output).toContain(mark)
      expect(terminalText(run.output)).toBe(piped.stdout)
    }, 60_000)

    test(`${command} is coloured with 2>file and writes a plain file with >file`, async () => {
      const file = join(mkTempRepo(), 'redirected')
      const redirected = (redirect: '>' | '2>'): string[] => [
        '/bin/sh',
        '-c',
        `file=$1; shift; "$@" ${redirect}"$file"`,
        'sh',
        file,
        ...entryArgv(argv),
      ]

      const stderrToFile = await ptyRun(redirected('2>'), { cwd: root, env: terminalEnv() })
      expect(stderrToFile.exitCode).toBe(exitCode)
      for (const mark of coloured) expect(stderrToFile.output).toContain(mark)

      const stdoutToFile = await ptyRun(redirected('>'), { cwd: root, env: terminalEnv() })
      expect(stdoutToFile.exitCode).toBe(exitCode)
      const written = readFileSync(file, 'utf8')
      expect(written).toContain(text)
      expect(written).not.toContain(ESC)
    }, 60_000)

    for (const off of ['--no-color', 'NO_COLOR=1'] as const)
      test(`${command} is plain on a terminal under ${off}`, async () => {
        const flag = off === '--no-color'
        const piped = await cospec(argv, { cwd: root })
        const run = await ptyRun(entryArgv(flag ? [...argv, off] : argv), {
          cwd: root,
          env: flag ? terminalEnv() : { ...terminalEnv(), NO_COLOR: '1' },
        })
        expect(run.exitCode).toBe(exitCode)
        expect(run.output).not.toContain(ESC)
        expect(terminalText(run.output)).toBe(piped.stdout)
      }, 60_000)
  }
})
