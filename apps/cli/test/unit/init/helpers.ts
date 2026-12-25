import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { CommandContext } from '../../../src/cli.ts'
import { commandRow, parseCommandArgs } from '../../../src/core/command-table.ts'
import { computeContentHash } from '../../../src/core/managed-files.ts'
import { TYPE_TABLE } from '../../../src/core/schema-compose.ts'
import { renderHarnessFiles } from '../../../src/harness/render.ts'

/** Create an isolated temp repo dir; caller cleans up via `cleanup`. */
export function makeRepo(): string {
  return mkdtempSync(join(tmpdir(), 'cospec-init-test-'))
}

export function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

/**
 * Build a CommandContext for a command's `run`, parsing `args` against its
 * table row exactly as `cli.ts`'s dispatcher would — these tests call the
 * command module directly, bypassing the dispatcher, so `ctx.parsed` has to be
 * built here instead. `command` defaults to `init`, the row every call site in
 * this suite exercises except the direct `update`/`doctor` calls.
 */
export function ctx(
  cwd: string,
  args: string[] = [],
  json = false,
  command = 'init',
): CommandContext {
  const row = commandRow(command)
  if (row === undefined || row.parse !== 'table') {
    return { args, flags: { json, noColor: true, cwd }, cwd }
  }
  const result = parseCommandArgs(row, args)
  if (!result.ok) {
    throw new Error(
      `ctx(): 'cospec ${command} ${args.join(' ')}' does not parse: ${result.refusal.message}`,
    )
  }
  return { args, flags: { json, noColor: true, cwd }, cwd, parsed: result.parsed }
}

/** Run a (sync) command entrypoint capturing stdout/stderr. */
export function capture(fn: () => number): { code: number; out: string; err: string } {
  const origOut = process.stdout.write.bind(process.stdout)
  const origErr = process.stderr.write.bind(process.stderr)
  let out = ''
  let err = ''
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    out += chunk.toString()
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    err += chunk.toString()
    return true
  }) as typeof process.stderr.write
  try {
    const code = fn()
    return { code, out, err }
  } finally {
    process.stdout.write = origOut
    process.stderr.write = origErr
  }
}

/** Run an async command entrypoint (e.g. `doctor.run`), capturing stdout/stderr. */
export async function captureAsync(
  fn: () => Promise<number>,
): Promise<{ code: number; out: string; err: string }> {
  const origOut = process.stdout.write.bind(process.stdout)
  const origErr = process.stderr.write.bind(process.stderr)
  let out = ''
  let err = ''
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    out += chunk.toString()
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    err += chunk.toString()
    return true
  }) as typeof process.stderr.write
  try {
    const code = await fn()
    return { code, out, err }
  } finally {
    process.stdout.write = origOut
    process.stderr.write = origErr
  }
}

/**
 * A cospec-managed skill cospec calls unedited: the header this version writes for the skill
 * `name` over `body`, so the write and removal layer overwrites or deletes it. A `name` this
 * version renders no skill for (a retired one) takes `cospec-propose`'s header.
 */
export function managedMarkdown(name: string, body: string): string {
  const skills = renderHarnessFiles({
    harnesses: ['claude'],
    typeTable: TYPE_TABLE,
    delivery: 'skills',
  })
  const skill = (dir: string) => skills.find((f) => f.path.endsWith(`/${dir}/SKILL.md`))
  const { content } = skill(name) ?? skill('cospec-propose')!
  const header = content.slice(0, content.indexOf('\n---\n') + '\n---\n'.length)
  const bodySection = `\n${body}\n`
  return header.replace(/(contentHash: )\S+/, `$1${computeContentHash(bodySection)}`) + bodySection
}
