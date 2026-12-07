// The read primitive every managed read goes through (unreadable-managed-files, design D1): a
// file, a directory where the file belongs, a mode-000 file, a file where a parent belongs, a
// link loop and an over-long link target, each answered as absent, unreadable or propagated.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  listManaged,
  nearestUnsearchable,
  readEvidence,
  ReadFailures,
  readManaged,
  readManagedText,
  statEvidence,
  statManaged,
  unsearchableFailure,
} from '../../../src/core/managed-read.ts'
import { errnoShape } from '../../fixtures/errno.ts'

const CAN_LOCK = process.platform !== 'win32' && process.getuid?.() !== 0

let dir: string
const restore: (() => void)[] = []
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cospec-managed-read-'))
})
afterEach(() => {
  for (const undo of restore.splice(0).toReversed()) undo()
  rmSync(dir, { recursive: true, force: true })
})

const put = (rel: string, text = 'x\n'): string => {
  mkdirSync(join(dir, rel, '..'), { recursive: true })
  writeFileSync(join(dir, rel), text)
  return join(dir, rel)
}
const lock = (rel: string, mode = 0, back = 0o755): void => {
  chmodSync(join(dir, rel), mode)
  restore.push(() => chmodSync(join(dir, rel), back))
}
/** A link whose target name is longer than any file system allows: its reads fail `ENAMETOOLONG`. */
const overLong = (rel: string): string => {
  symlinkSync('x'.repeat(300), join(dir, rel))
  return join(dir, rel)
}

describe('readManaged', () => {
  test('a file reads as its text', () => {
    expect(readManaged(put('a.md', 'hello\n'))).toEqual({ state: 'text', text: 'hello\n' })
  })

  test('a missing file, a path under a regular file and a link loop are absent', () => {
    put('file', 'x')
    symlinkSync('loop', join(dir, 'loop'))
    expect(readManaged(join(dir, 'missing'))).toEqual({ state: 'absent' })
    expect(readManaged(join(dir, 'file/below'))).toEqual({ state: 'absent' })
    expect(readManaged(join(dir, 'loop'))).toEqual({ state: 'absent' })
    expect(readManaged(join(dir, 'loop/below'))).toEqual({ state: 'absent' })
  })

  test('a directory where the file belongs is unreadable with EISDIR', () => {
    mkdirSync(join(dir, 'SKILL.md'))
    const read = readManaged(join(dir, 'SKILL.md'))
    expect(read.state).toBe('unreadable')
    if (read.state !== 'unreadable') throw new Error('unreachable')
    expect(read.error).toStartWith('EISDIR')
    expect((read.cause as NodeJS.ErrnoException).code).toBe('EISDIR')
  })

  test.skipIf(!CAN_LOCK)('a mode-000 file is unreadable with EACCES, naming the path', () => {
    const path = put('SKILL.md')
    lock('SKILL.md', 0, 0o644)
    const read = readManaged(path)
    expect(read.state).toBe('unreadable')
    if (read.state !== 'unreadable') throw new Error('unreachable')
    expect(errnoShape(read.error)).toMatchObject({ code: 'EACCES', path })
  })

  test.skipIf(!CAN_LOCK)('a file below a directory nobody may search is unreadable', () => {
    const path = put('d/SKILL.md')
    lock('d')
    const read = readManaged(path)
    expect(read.state).toBe('unreadable')
    if (read.state !== 'unreadable') throw new Error('unreachable')
    expect(errnoShape(read.error).code).toBe('EACCES')
  })

  test('an errno outside the expected set propagates', () => {
    const link = overLong('long')
    expect(() => readManaged(link)).toThrow(/ENAMETOOLONG/)
  })

  test('as an existence test, an errno outside the expected set is absence, as existsSync answered', () => {
    const link = overLong('long')
    expect(readManaged(link, { existenceTest: true })).toEqual({ state: 'absent' })
    expect(statManaged(link, { existenceTest: true })).toEqual({ state: 'absent' })
    // A file that is there reads as before, and a permission failure is still reported.
    expect(readManaged(put('a.md', 'hi\n'), { existenceTest: true })).toEqual({
      state: 'text',
      text: 'hi\n',
    })
    mkdirSync(join(dir, 'SKILL.md'))
    expect(readManaged(join(dir, 'SKILL.md'), { existenceTest: true }).state).toBe('unreadable')
  })

  test.skipIf(!CAN_LOCK)('as an existence test, a permission failure is still unreadable', () => {
    const path = put('d/f.md')
    lock('d')
    expect(readManaged(path, { existenceTest: true }).state).toBe('unreadable')
    expect(statManaged(path, { existenceTest: true }).state).toBe('unreadable')
  })
})

describe('statManaged and listManaged', () => {
  test('a file and a directory stat; a missing path, a path under a file and a loop are absent', () => {
    put('a/f.md')
    put('file', 'x')
    symlinkSync('loop', join(dir, 'loop'))
    expect(statManaged(join(dir, 'a/f.md')).state).toBe('stat')
    expect(statManaged(join(dir, 'a')).state).toBe('stat')
    for (const rel of ['missing', 'file/below', 'loop']) {
      expect(statManaged(join(dir, rel))).toEqual({ state: 'absent' })
    }
  })

  test.skipIf(!CAN_LOCK)('a path below a directory nobody may search is unreadable', () => {
    put('d/f.md')
    lock('d')
    expect(statManaged(join(dir, 'd/f.md')).state).toBe('unreadable')
  })

  test('a listing is its entries; absent for a missing path and a regular file', () => {
    put('d/a.md')
    put('file', 'x')
    const listed = listManaged(join(dir, 'd'))
    expect(listed.state).toBe('entries')
    if (listed.state !== 'entries') throw new Error('unreachable')
    expect(listed.entries.map((e) => e.name)).toEqual(['a.md'])
    expect(listManaged(join(dir, 'missing'))).toEqual({ state: 'absent' })
    expect(listManaged(join(dir, 'file'))).toEqual({ state: 'absent' })
  })

  test.skipIf(!CAN_LOCK)('a directory nobody may read is unreadable', () => {
    put('d/a.md')
    lock('d')
    const listed = listManaged(join(dir, 'd'))
    expect(listed.state).toBe('unreadable')
    if (listed.state !== 'unreadable') throw new Error('unreachable')
    expect(errnoShape(listed.error).code).toBe('EACCES')
  })

  test('an errno outside the expected set propagates from both', () => {
    const link = overLong('long')
    expect(() => statManaged(link)).toThrow(/ENAMETOOLONG/)
    expect(() => listManaged(link)).toThrow(/ENAMETOOLONG/)
  })
})

describe('ReadFailures', () => {
  test('one entry per path: the first reason wins', () => {
    const reads = new ReadFailures()
    reads.add('a', 'EACCES first')
    reads.add('a', 'EISDIR second')
    expect(reads.entries()).toEqual([{ path: 'a', error: 'EACCES first', blocks: true }])
    expect(reads.has('a')).toBe(true)
    expect(reads.has('b')).toBe(false)
  })

  test('a path read in both roles counts in the stricter one', () => {
    const reads = new ReadFailures()
    reads.add('a', 'e', false)
    expect(reads.entries()[0]!.blocks).toBe(false)
    reads.add('a', 'e', true)
    expect(reads.entries()[0]!.blocks).toBe(true)
    reads.add('a', 'e', false)
    expect(reads.entries()[0]!.blocks).toBe(true)
  })

  test('merge folds another collector in, deduped', () => {
    const one = new ReadFailures()
    const two = new ReadFailures()
    one.add('a', 'e1', false)
    two.add('a', 'e2', true)
    two.add('b', 'e3', false)
    one.merge(two)
    expect(one.entries()).toEqual([
      { path: 'a', error: 'e1', blocks: true },
      { path: 'b', error: 'e3', blocks: false },
    ])
  })

  test.skipIf(!CAN_LOCK)(
    'readManagedText records an unreadable file in its role, and no other',
    () => {
      const path = put('SKILL.md')
      lock('SKILL.md', 0, 0o644)
      const reads = new ReadFailures()
      expect(readManagedText(path, 'SKILL.md', reads, false)).toBeUndefined()
      expect(readManagedText(join(dir, 'missing'), 'missing', reads, true)).toBeUndefined()
      expect(reads.entries().map((e) => [e.path, e.blocks])).toEqual([['SKILL.md', false]])
      expect(readManagedText(put('ok.md', 'ok\n'), 'ok.md', reads, true)).toBe('ok\n')
    },
  )
})

describe.skipIf(!CAN_LOCK)('a directory above the file that nothing may search', () => {
  test('nearestUnsearchable names the directory, once, whatever is below it', () => {
    put('.gemini/commands/cospec/a.toml')
    lock('.gemini')
    expect(nearestUnsearchable(dir, join(dir, '.gemini/commands/cospec/a.toml'))).toBe('.gemini')
  })

  test('nearestUnsearchable is undefined with nothing unsearchable, or nothing there', () => {
    put('a/b.md')
    expect(nearestUnsearchable(dir, join(dir, 'a/b.md'))).toBeUndefined()
    expect(nearestUnsearchable(dir, join(dir, 'missing/b.md'))).toBeUndefined()
    put('file', 'x')
    expect(nearestUnsearchable(dir, join(dir, 'file/b.md'))).toBeUndefined()
  })

  test('readEvidence: a file below it is not measured, names the directory, and records nothing', () => {
    const path = put('.gemini/commands/a.toml')
    lock('.gemini')
    const reads = new ReadFailures()
    // Neither absent nor there: an outcome of its own, which names the directory that hides it.
    const read = readEvidence(dir, path, '.gemini/commands/a.toml', reads)
    expect(read.state).toBe('unmeasured')
    expect(read.state === 'unmeasured' && read.dir).toBe('.gemini')
    expect(read.state === 'unmeasured' && errnoShape(read.error).code).toBe('EACCES')
    expect(reads.entries()).toEqual([])
    expect(reads.unmeasured()).toEqual([])
  })

  // Design D13: a directory never proves what is below it, whatever it is called, since nothing
  // written from that guess could be checked. Every cell of the directory's name and place.
  for (const [name, file, locked] of [
    [
      "the skill's own directory",
      '.claude/skills/cospec-explore/SKILL.md',
      '.claude/skills/cospec-explore',
    ],
    [
      'the shared commands directory',
      '.claude/commands/cospec/explore.md',
      '.claude/commands/cospec',
    ],
    ['a cospec directory further up', 'cospec-x/inner/SKILL.md', 'cospec-x'],
    ['a directory of another name', 'skills/explore/SKILL.md', 'skills/explore'],
  ] as const) {
    test(`readEvidence: ${name} proves nothing, and is the directory named`, () => {
      const path = put(file)
      lock(locked)
      const reads = new ReadFailures()
      const read = readEvidence(dir, path, file, reads, {
        show: (abs) => `shown:${abs.slice(dir.length)}`,
      })
      expect(read).toEqual({
        state: 'unmeasured',
        dir: `shown:/${locked}`,
        error: expect.any(String),
      })
      expect(reads.entries()).toEqual([])
    })
  }

  test('readEvidence: an unreadable file itself is recorded against its own path', () => {
    const path = put('SKILL.md')
    lock('SKILL.md', 0, 0o644)
    const reads = new ReadFailures()
    expect(readEvidence(dir, path, 'SKILL.md', reads, { blocks: false }).state).toBe('unreadable')
    expect(reads.entries().map((e) => [e.path, e.blocks])).toEqual([['SKILL.md', false]])
  })

  test('statEvidence follows the same rule for a probe that needs only existence', () => {
    const path = put('.gemini/commands/a.toml')
    expect(statEvidence(dir, path).state).toBe('stat')
    lock('.gemini')
    const stat = statEvidence(dir, path)
    expect(stat.state === 'unmeasured' && stat.dir).toBe('.gemini')
    expect(statEvidence(dir, join(dir, 'missing')).state).toBe('absent')
  })

  test('ReadFailures keeps what could not be measured apart from failures, once per path', () => {
    const reads = new ReadFailures()
    reads.addUnmeasured('.claude/skills', 'first')
    reads.addUnmeasured('.claude/skills', 'second')
    expect(reads.entries()).toEqual([])
    expect(reads.unmeasured()).toEqual([{ path: '.claude/skills', error: 'first' }])
    const into = new ReadFailures()
    into.merge(reads)
    expect(into.unmeasured()).toEqual([{ path: '.claude/skills', error: 'first' }])
  })

  test('evidence stands in for an `existsSync` gate: an errno outside the expected set is absence', () => {
    const link = overLong('long')
    const reads = new ReadFailures()
    expect(readEvidence(dir, link, 'long', reads)).toEqual({ state: 'absent' })
    expect(statEvidence(dir, link)).toEqual({ state: 'absent' })
    expect(reads.entries()).toEqual([])
  })

  test('unsearchableFailure names the directory and the errno, absolute, or nothing', () => {
    const path = put('d/e/f.md')
    expect(unsearchableFailure(dir, path)).toBeUndefined()
    lock('d')
    const blocked = unsearchableFailure(dir, path)
    expect(blocked?.path).toBe(join(dir, 'd'))
    expect(errnoShape(blocked?.error ?? '').code).toBe('EACCES')
    expect(unsearchableFailure(dir, join(dir, 'missing'))).toBeUndefined()
    // A directory that cannot be examined at all (an over-long link) is not there, not a crash.
    expect(unsearchableFailure(dir, join(overLong('long'), 'f.md'))).toBeUndefined()
  })
})
