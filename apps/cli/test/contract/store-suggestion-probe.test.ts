// Where the origin probe runs (change `store-suggestion`, design D12). The probe is
// `git remote get-url origin`, spawned only to name a registered store in the no-root
// failure, so cospec may spawn it exactly where the pinned 1.17.0 binary does: never for a
// command that selects no root, never for an argv the binary refuses before it selects one,
// never behind a Tab press. This file walks every command path of the command table in a
// valid argv and in each kind of invalid argv (`support/probe-matrix.ts`, rendered in the
// design), in a directory with no root and stores registered, behind a logging `git`, and
// compares the number of `get-url` calls cospec makes with the binary's, measured at test
// time. A cell with no twin states the count cospec owes; a cell that diverges on purpose
// says why and still measures the binary.
//
// The last group puts a sleeping `git` on PATH: a probe behind it would stall for its 15 s
// bound, so a run that returns at once, with no `get-url` logged, never started one.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

import { cleanupAll, cospec } from '../fixtures/support.ts'
import { LONG_NAME, PROBE_CELLS, type ProbeCell, tablePaths } from './support/probe-matrix.ts'
import { makeSandbox, type Sandbox } from './support/root-sandbox.ts'
import { oracle } from './support/upstream-oracle.ts'

// Commands run as child processes, imported so `bun test --changed` selects this file.
import '../../src/commands/apply.ts'
import '../../src/commands/archive.ts'
import '../../src/commands/check-commit.ts'
import '../../src/commands/complete.ts'
import '../../src/commands/completion.ts'
import '../../src/commands/config.ts'
import '../../src/commands/context.ts'
import '../../src/commands/doctor.ts'
import '../../src/commands/experimental.ts'
import '../../src/commands/feedback.ts'
import '../../src/commands/help.ts'
import '../../src/commands/init.ts'
import '../../src/commands/install.ts'
import '../../src/commands/instructions.ts'
import '../../src/commands/list.ts'
import '../../src/commands/migrate.ts'
import '../../src/commands/new.ts'
import '../../src/commands/schema.ts'
import '../../src/commands/schemas.ts'
import '../../src/commands/show.ts'
import '../../src/commands/status.ts'
import '../../src/commands/store.ts'
import '../../src/commands/sync-blockers.ts'
import '../../src/commands/sync-specs.ts'
import '../../src/commands/templates.ts'
import '../../src/commands/update.ts'
import '../../src/commands/validate.ts'
import '../../src/commands/version.ts'
import '../../src/commands/view.ts'
import '../../src/commands/workset.ts'

afterAll(cleanupAll)

const realGit = Bun.which('git')

/** The `get-url` calls a run made, from the log the recording git appends to. */
function probeCalls(log: string): number {
  if (!existsSync(log)) return 0
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.includes('remote get-url origin')).length
}

const label = (cell: ProbeCell): string =>
  `${cell.path} ${cell.kind}: cospec ${cell.cospec.join(' ').replaceAll('a'.repeat(200), '<200 a>')}`

/** The argv with the cell's own directory and store id in place of their placeholders. */
const fill = (argv: readonly string[], dir: string, id: string): string[] =>
  argv.map((arg) => arg.replaceAll('{dir}', dir).replaceAll('{id}', id))

describe.skipIf(process.platform === 'win32')(
  'the origin probe runs where the 1.17.0 binary spawns git',
  () => {
    let sb!: Sandbox
    let path!: string
    let made = 0

    beforeAll(async () => {
      sb = await makeSandbox(['my-project', 'other'])
      const bin = join(sb.dir, 'recording-bin')
      mkdirSync(bin, { recursive: true })
      // Logs every call, then runs the real git, so an origin that names a store still names it.
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh\necho "$@" >> "$PROBE_LOG"\nexec '${realGit}' "$@"\n`,
      )
      // `feedback` asks `gh` for a login: none, so it prints its manual form and submits nothing.
      writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n')
      chmodSync(join(bin, 'git'), 0o755)
      chmodSync(join(bin, 'gh'), 0o755)
      path = `${bin}${delimiter}${sb.env['PATH'] ?? ''}`
    })

    /** A fresh directory that is a git repository whose origin names the registered `my-project`. */
    function cellDir(): string {
      const dir = join(sb.dir, 'cells', `c${made++}`)
      mkdirSync(dir, { recursive: true })
      for (const args of [
        ['init', '-q'],
        ['remote', 'add', 'origin', 'git@github.com:team/my-project.git'],
      ])
        spawnSync(realGit!, args, { cwd: dir })
      return dir
    }

    function runEnv(
      log: string,
      extra: Readonly<Record<string, string>> = {},
    ): Record<string, string> {
      return {
        ...sb.env,
        PATH: path,
        PROBE_LOG: log,
        EDITOR: 'true',
        GH_TOKEN: '',
        GITHUB_TOKEN: '',
        ...extra,
      }
    }

    test('the matrix has a cell for every command path of the table, and a rule for every cell without a twin', () => {
      const covered = new Set(PROBE_CELLS.map((cell) => cell.path))
      expect(tablePaths().filter((p) => !covered.has(p))).toEqual([])
      for (const cell of PROBE_CELLS) {
        if (cell.binary === null) {
          expect(cell.rule).toBeTruthy()
          expect(cell.owes).toBeDefined()
        }
      }
    })

    for (const [index, cell] of PROBE_CELLS.entries())
      test(label(cell), async () => {
        const cosDir = cellDir()
        const cosLog = join(sb.dir, 'cells', `c${index}-cospec.log`)
        const co = await cospec(fill(cell.cospec, cosDir, `p${index}-cospec`), {
          cwd: cosDir,
          env: runEnv(cosLog, cell.env),
        })
        const ours = probeCalls(cosLog)
        expect(co.stderr).not.toContain('OpenSpecGitProbeWarning')

        if (cell.binary === null) {
          expect(ours).toBe(cell.owes!)
          return
        }
        const upDir = cellDir()
        const upLog = join(sb.dir, 'cells', `c${index}-binary.log`)
        await oracle(fill(cell.binary, upDir, `p${index}-binary`), sb.dir, {
          cwd: upDir,
          env: runEnv(upLog, cell.env),
        })
        const binary = probeCalls(upLog)
        if (cell.unresolved === undefined) expect(ours).toBe(binary)
        else {
          expect(ours).toBe(cell.unresolved.cospec)
          // The divergence is real: were the binary to agree, the cell would not be listed.
          expect(binary).not.toBe(cell.unresolved.cospec)
        }
      })

    // A probe behind a wedged git stalls for its bound (15 s). Each of these runs would
    // reach one if cospec probed for it: a Tab press, and an argv the binary refuses first.
    // The recording git logs before it sleeps, so an empty log proves none was started.
    describe('behind a git that never answers', () => {
      const sleeping: readonly string[][] = [
        ['__complete', 'changes'],
        ['__complete', 'specs'],
        ['__complete', 'schemas'],
        ['__complete', 'archived-changes'],
        ['new', 'feat', 'Bad_Slug'],
        ['new', 'feat', 'Bad_Slug', '--json'],
        ['new', 'change', 'Bad_Slug'],
        // Over the binary's 200-character cap: refused at once, with no git.
        ['new', 'feat', LONG_NAME],
        ['new', `feat: ${LONG_NAME}`],
        ['new', 'change', LONG_NAME],
      ]
      for (const argv of sleeping)
        test(`cospec ${argv.join(' ').replace(LONG_NAME, '<201 chars>')} returns at once and starts no git`, async () => {
          const bin = join(sb.dir, `sleeping-bin-${made++}`)
          mkdirSync(bin, { recursive: true })
          writeFileSync(join(bin, 'git'), '#!/bin/sh\necho "$@" >> "$PROBE_LOG"\nexec sleep 20\n')
          chmodSync(join(bin, 'git'), 0o755)
          const dir = cellDir()
          const log = join(sb.dir, 'cells', `sleep-${made}.log`)
          const started = Date.now()
          const res = await cospec(argv, {
            cwd: dir,
            env: { ...runEnv(log), PATH: `${bin}${delimiter}${sb.env['PATH'] ?? ''}` },
          })
          expect(Date.now() - started).toBeLessThan(10_000)
          expect(probeCalls(log)).toBe(0)
          expect(res.stderr).not.toContain('OpenSpecGitProbeWarning')
          expect(res.exitCode).toBe(1)
        })
    })
  },
)
