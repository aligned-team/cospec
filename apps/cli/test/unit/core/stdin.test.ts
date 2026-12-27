import { afterAll, describe, expect, test } from 'bun:test'
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  reportUnreadableStdin,
  stdinReadError,
  stdinStream,
  unreadableStdinMessage,
} from '../../../src/core/stdin.ts'
import { errnoShape } from '../../fixtures/errno.ts'

const dir = mkdtempSync(join(tmpdir(), 'cospec-stdin-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Runs `use` over `path` opened with `flags`, standing in for stdin. */
function opened<T>(path: string, flags: string, use: (fd: number) => T): T {
  const fd = openSync(path, flags)
  try {
    return use(fd)
  } finally {
    closeSync(fd)
  }
}

function errnoError(code: string): Error {
  return Object.assign(new Error(`${code}: a failure, read`), { code })
}

/** What `run` wrote on stderr, and what it returned. */
function captured<T>(run: () => T): { value: T; stderr: string } {
  const original = process.stderr.write
  let stderr = ''
  process.stderr.write = ((chunk: unknown) => {
    stderr += String(chunk)
    return true
  }) as typeof process.stderr.write
  try {
    return { value: run(), stderr }
  } finally {
    process.stderr.write = original
  }
}

describe('stdinReadError: what a read of an fd fails with', () => {
  test('a directory is EISDIR', () => {
    const error = opened(dir, 'r', stdinReadError)
    expect(errnoShape(error!.message).code).toBe('EISDIR')
  })

  test('a file opened for writing only is EBADF', () => {
    const file = join(dir, 'write-only')
    const error = opened(file, 'w', stdinReadError)
    expect(errnoShape(error!.message).code).toBe('EBADF')
  })

  test('a readable file is read from its start afterwards', () => {
    const file = join(dir, 'answer')
    writeFileSync(file, 'y\n')
    opened(file, 'r', (fd) => {
      expect(stdinReadError(fd)).toBeUndefined()
      expect(readFileSync(fd, 'utf8')).toBe('y\n')
    })
  })
})

describe('stdinStream', () => {
  test('fails with the error it is given', async () => {
    const error = errnoError('ECONNRESET')
    const failure = await stdinStream(error)
      .getReader()
      .read()
      .then(
        () => undefined,
        (reason: unknown) => reason,
      )
    expect(failure).toBe(error)
  })

  test('is a stream of stdin when nothing was found', () => {
    expect(stdinStream(undefined)).toBeInstanceOf(ReadableStream)
  })
})

describe('reportUnreadableStdin: one line, and the exit code', () => {
  for (const [code, exitCode] of [
    ['EISDIR', 130],
    ['EBADF', 1],
    ['ECONNRESET', 1],
  ] as const)
    test(`${code} is exit ${exitCode}`, () => {
      const error = errnoError(code)
      const { value, stderr } = captured(() => reportUnreadableStdin(error))
      expect(value).toBe(exitCode)
      expect(stderr).toBe(`cospec: ${unreadableStdinMessage(error)}\n`)
    })
})
