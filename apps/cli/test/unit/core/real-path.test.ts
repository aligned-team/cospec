// Change `hard-link-realpath`. Bun on macOS can answer the real path of a file with several hard
// links with another of its names, the one the kernel cached last, while the machine is busy with
// file-system work. Here `realpathSync` and `realpathSync.native` give that wrong answer on
// purpose, for the paths a row names, and every site that compares a real path of what may be a
// file must still reach the outcome the right answer gives. The check's own calls are also made to
// throw, one at a time, to hold that it never adds a failure. Every row a wrong answer or a throw
// reaches fails on the floor; the rest hold what stays as it was (a file of one link, a refusal,
// the other platforms). What the helper answers when no call is faked, on a machine at rest or
// busy, is held by `real-path-shapes.test.ts`. The runtime's real answer for a file of several
// links can itself be wrong here, under the parallel suite's load, so no row depends on it: each
// row forces the answer it needs, or accepts what a documented residual case allows.

import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'

import { releasedBlock, releasedOpsx } from '../../fixtures/released-leftovers.ts'

const real = {
  realpathSync: fs.realpathSync,
  realpathNative: fs.realpathSync.native,
  statSync: fs.statSync,
  lstatSync: fs.lstatSync,
  readlinkSync: fs.readlinkSync,
  readdirSync: fs.readdirSync,
}
/** Path asked → the other name of the same file, as the busy kernel answers it. */
const wrong = new Map<string, string>()
/** How often each `node:fs` call the helper can make was made since the last `calls.clear()`. */
const calls = new Map<string, number>()
/** The place of the last such call in the order they were made, since it was last set to 0. */
let ordinal = 0
/** When set, the call at that place in the order throws `error` instead of being made. */
let failing: { at: number; error: unknown } | undefined
function counted<F>(name: string, call: F): F {
  return ((...args: unknown[]) => {
    calls.set(name, (calls.get(name) ?? 0) + 1)
    ordinal++
    if (failing !== undefined && ordinal === failing.at) throw failing.error
    return (call as (...a: unknown[]) => unknown)(...args)
  }) as F
}
const answering = (name: string, call: (path: fs.PathLike) => string) =>
  counted(name, (path: fs.PathLike): string => wrong.get(String(path)) ?? call(path))
const fakeRealpath = Object.assign(answering('realpathSync', real.realpathSync), {
  native: answering('realpathSync.native', real.realpathNative),
})
mock.module('node:fs', () => ({
  ...fs,
  realpathSync: fakeRealpath,
  statSync: counted('statSync', real.statSync),
  lstatSync: counted('lstatSync', real.lstatSync),
  readlinkSync: counted('readlinkSync', real.readlinkSync),
  readdirSync: counted('readdirSync', real.readdirSync),
}))

const helper = await import('../../../src/core/real-path.ts')
/** This process's helper, taken before the line below swaps the module's for the macOS one. */
const processHelper = helper.realPathByName
// The check runs on macOS alone, where the defect was measured. Every site below runs it on any
// system, so a Linux run (CI's) holds what macOS does.
const realPathByName = helper.realPathOn('darwin')
mock.module('../../../src/core/real-path.ts', () => ({ ...helper, realPathByName }))

const scanWalk = await import('../../../src/harness/scan-walk.ts')
const { findLegacyConfigBlocks } = await import('../../../src/harness/legacy-config-blocks.ts')
const { linkLeadingHere } = await import('../../../src/harness/leftover-classify.ts')
const { stripReleasedBlock } = await import('../../../src/harness/leftover-remove.ts')
const { moveLegacyToolRoots } = await import('../../../src/harness/legacy-skills.ts')
const glob = await import('../../../src/core/glob.ts')
const specPaths = await import('../../../src/core/spec-paths.ts')
const { findSchema } = await import('../../../src/core/change-metadata.ts')
const { cospecSchemaInstalled } = await import('../../../src/commands/new.ts')
const { scanLinks } = await import('../../../src/core/scratch-root.ts')
const { installCompletion } = await import('../../../src/core/completions/install.ts')

// Hard links and links as the rows need them are POSIX; Windows answers its own way.
const POSIX = process.platform !== 'win32'
// A folder the process may search but not read needs a user the mode bits hold back.
const CAN_LOCK = POSIX && process.getuid?.() !== 0

// `café.md` composed (`é` one code point) and decomposed (`e` and a combining accent), built so
// that no editor or formatter can change which is which.
const COMPOSED = 'café.md'.normalize('NFC')
const DECOMPOSED = COMPOSED.normalize('NFD')

/**
 * A name as stored and a spelling of it that a case-insensitive APFS volume opens, though
 * JavaScript's NFD and lower case call the two different (ß and SS, σ and ς, ſ and s, µ and μ, ﬁ
 * and fi, a Greek name in upper case). Escaped, so that no editor can change which is which.
 */
const FOLDINGS: readonly (readonly [stored: string, spelled: string])[] = [
  ['straße.md', 'STRASSE.md'],
  ['STRASSE.md', 'straße.md'],
  ['ΟΔΟΣ.md', 'οδος.md'],
  ['λόγος.md', 'ΛΌΓΟΣ.md'],
  ['config.yaml', 'conﬁg.yaml'],
  ['SKILL.md', 'ſKILL.md'],
  ['µm.md', 'μm.md'],
]

/**
 * Whether the volume the temporary folder is on opens `a` as `A`, a composed name decomposed, and
 * every name of {@link FOLDINGS} as its spelling.
 */
function probeVolume(): { caseless: boolean; formless: boolean; folds: boolean } {
  const dir = fs.mkdtempSync(join(tmpdir(), 'cospec-realpath-volume-'))
  try {
    fs.writeFileSync(join(dir, 'a'), '')
    fs.writeFileSync(join(dir, COMPOSED), '')
    const folds = FOLDINGS.every(([stored, spelled], i) => {
      fs.mkdirSync(join(dir, `f${i}`))
      fs.writeFileSync(join(dir, `f${i}`, stored), '')
      return fs.existsSync(join(dir, `f${i}`, spelled))
    })
    return {
      caseless: fs.existsSync(join(dir, 'A')),
      formless: fs.existsSync(join(dir, DECOMPOSED)),
      folds,
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
const VOLUME = probeVolume()

const temps: string[] = []
/** Folders a row made search-only, opened again before they are removed. */
const locked: string[] = []
let cwd: string
let home: string

beforeEach(() => {
  cwd = real.realpathSync(fs.mkdtempSync(join(tmpdir(), 'cospec-realpath-')))
  home = real.realpathSync(fs.mkdtempSync(join(tmpdir(), 'cospec-realpath-home-')))
  temps.push(cwd, home)
})

afterEach(() => {
  wrong.clear()
  failing = undefined
  for (const dir of locked.splice(0)) fs.chmodSync(dir, 0o755)
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function put(abs: string, text = 'x\n'): string {
  fs.mkdirSync(dirname(abs), { recursive: true })
  fs.writeFileSync(abs, text)
  return abs
}

/** A hard link at `name` of the file at `existing`, its folder made. */
function hardLink(existing: string, name: string): string {
  fs.mkdirSync(dirname(name), { recursive: true })
  fs.linkSync(existing, name)
  return name
}

/** A symbolic link at `path` to `target`, its folder made. */
function link(target: string, path: string): string {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.symlinkSync(target, path)
  return path
}

/** `dir` from now on may be searched but not read (`mode` 311 or 111). */
function lock(dir: string, mode: number): void {
  fs.chmodSync(dir, mode)
  locked.push(dir)
}

/** From now on, the real path of `asked` (either form) is answered with `other`. */
function answerWith(asked: string, other: string): void {
  wrong.set(asked, other)
  expect(fs.realpathSync(asked)).toBe(other)
  expect(fs.realpathSync.native(asked)).toBe(other)
}

/** The calls `run` made, by name. */
function callsOf(run: () => unknown): Record<string, number> {
  calls.clear()
  run()
  return Object.fromEntries(calls)
}

describe.skipIf(!POSIX)('realPathByName, as macOS runs it', () => {
  test('a file of several links in another folder is named by the path that reaches it', () => {
    const inside = hardLink(put(join(home, 'notes.md')), join(cwd, 'CLAUDE.md'))
    answerWith(inside, join(home, 'notes.md'))
    expect(realPathByName(inside)).toBe(inside)
    expect(realPathByName.native(inside)).toBe(inside)
  })

  test('the other name in the same folder is not the name the path reaches', () => {
    const one = put(join(cwd, 'proposal.md'))
    hardLink(one, join(cwd, 'design.md'))
    answerWith(one, join(cwd, 'design.md'))
    expect(realPathByName(one)).toBe(one)
    expect(realPathByName.native(one)).toBe(one)
  })

  test.skipIf(!POSIX || !VOLUME.caseless)(
    'an answer naming the right folder in another case is kept: it is the runtime’s spelling',
    () => {
      const file = hardLink(put(join(home, 'notes.md')), join(cwd, 'CLAUDE.md'))
      const spelled = join(dirname(cwd), basename(cwd).toUpperCase())
      answerWith(file, join(spelled, 'CLAUDE.md'))
      expect(realPathByName(file)).toBe(join(spelled, 'CLAUDE.md'))
      answerWith(file, join(spelled, 'other.md'))
      expect(realPathByName.native(file)).toBe(join(spelled, 'CLAUDE.md'))
    },
  )

  test('an answer naming the right folder through a link to it is replaced: the runtime never answers through a link', () => {
    const file = hardLink(put(join(home, 'notes.md')), join(cwd, 'CLAUDE.md'))
    const alias = link(cwd, join(home, 'alias'))
    answerWith(file, join(alias, 'CLAUDE.md'))
    expect(realPathByName(file)).toBe(file)
    answerWith(file, join(alias, 'other.md'))
    expect(realPathByName.native(file)).toBe(file)
  })

  test.skipIf(!POSIX || VOLUME.caseless)(
    'a link to the folder named as the folder in another case is replaced too',
    () => {
      const file = hardLink(put(join(home, 'notes.md')), join(cwd, 'sub', 'CLAUDE.md'))
      const alias = link('sub', join(cwd, 'SUB'))
      answerWith(file, join(alias, 'CLAUDE.md'))
      expect(realPathByName(file)).toBe(file)
      expect(realPathByName.native(file)).toBe(file)
    },
  )

  test('a file of one link, and a directory, keep the runtime’s answer as it is', () => {
    const file = put(join(cwd, 'one.md'))
    // A made-up answer shows the helper does not second-guess it.
    wrong.set(file, join(cwd, 'One.md'))
    expect(realPathByName(file)).toBe(join(cwd, 'One.md'))
    wrong.set(cwd, join(cwd, 'X'))
    expect(realPathByName.native(cwd)).toBe(join(cwd, 'X'))
  })

  test('a link to the file, relative and through a linked folder with `..`, goes where the kernel goes', () => {
    hardLink(put(join(home, 'far', 'f.md')), join(cwd, 'far', 'f.md'))
    fs.mkdirSync(join(cwd, 'far', 'deep'))
    fs.symlinkSync(join(cwd, 'far', 'deep'), join(cwd, 'sub'))
    // `sub/..` is `far` to the kernel, and the project root to a lexical reading.
    fs.symlinkSync('sub/../f.md', join(cwd, 'via.md'))
    answerWith(join(cwd, 'via.md'), join(home, 'far', 'f.md'))
    expect(realPathByName.native(join(cwd, 'via.md'))).toBe(join(cwd, 'far', 'f.md'))
    expect(realPathByName(join(cwd, 'via.md'))).toBe(join(cwd, 'far', 'f.md'))
  })

  test('a loop and a dangling link are refused by the runtime, as before', () => {
    fs.symlinkSync('b', join(cwd, 'a'))
    fs.symlinkSync('a', join(cwd, 'b'))
    fs.symlinkSync('missing', join(cwd, 'dangling'))
    expect(() => realPathByName(join(cwd, 'a'))).toThrow(expect.objectContaining({ code: 'ELOOP' }))
    expect(() => realPathByName.native(join(cwd, 'dangling'))).toThrow(
      expect.objectContaining({ code: 'ENOENT' }),
    )
  })

  test.skipIf(!CAN_LOCK)(
    'a file in a folder it may search but not read is named in that folder, directly and through a link',
    () => {
      for (const mode of [0o311, 0o111]) {
        const dir = join(cwd, `store-${mode.toString(8)}`)
        const file = hardLink(put(join(home, `h-${mode.toString(8)}.md`)), join(dir, 'h.md'))
        const viaLink = link(`store-${mode.toString(8)}/h.md`, join(cwd, `to-${mode.toString(8)}`))
        answerWith(file, join(home, `h-${mode.toString(8)}.md`))
        answerWith(viaLink, join(home, `h-${mode.toString(8)}.md`))
        lock(dir, mode)
        for (const asked of [file, viaLink]) {
          expect(realPathByName(asked)).toBe(file)
          expect(realPathByName.native(asked)).toBe(file)
        }
      }
    },
  )

  test.skipIf(!POSIX || !VOLUME.caseless)(
    'a link spelled in another case is named by the entry as it is on disk',
    () => {
      const config = put(join(cwd, 'openspec', 'config.yaml'))
      hardLink(config, join(cwd, 'docs', 'config.yaml'))
      const spelled = link('../../CONFIG.YAML', join(cwd, 'openspec', 'specs', 'cap', 'notes.md'))
      const skill = hardLink(put(join(home, 'explore.md')), join(cwd, 'skills', 'SKILL.md'))
      const lower = link('skills/skill.md', join(cwd, 'lower.md'))
      answerWith(spelled, join(cwd, 'docs', 'config.yaml'))
      answerWith(lower, join(home, 'explore.md'))
      expect(realPathByName(spelled)).toBe(config)
      expect(realPathByName.native(spelled)).toBe(config)
      expect(realPathByName(lower)).toBe(skill)
      expect(realPathByName.native(lower)).toBe(skill)
      // The link's own spelling in the right folder is not an entry there: the entry is the answer.
      answerWith(spelled, join(cwd, 'openspec', 'CONFIG.YAML'))
      answerWith(lower, join(cwd, 'skills', 'skill.md'))
      expect(realPathByName(spelled)).toBe(config)
      expect(realPathByName.native(spelled)).toBe(config)
      expect(realPathByName(lower)).toBe(skill)
      expect(realPathByName.native(lower)).toBe(skill)
    },
  )

  test.skipIf(!POSIX || !VOLUME.formless)(
    'a name spelled decomposed is named as it is stored, composed',
    () => {
      const stored = hardLink(put(join(home, 'cafe.md')), join(cwd, COMPOSED))
      const spelled = join(cwd, DECOMPOSED)
      answerWith(spelled, join(home, 'cafe.md'))
      expect(realPathByName(spelled)).toBe(stored)
      expect(realPathByName.native(spelled)).toBe(stored)
    },
  )

  test.skipIf(!POSIX || !VOLUME.folds)(
    'a name the volume opens under a folding JavaScript does not model is named as it is on disk',
    () => {
      FOLDINGS.forEach(([storedName, spelledName], i) => {
        const outside = put(join(home, `folding${i}.md`))
        const stored = hardLink(outside, join(cwd, `folding${i}`, storedName))
        const direct = join(cwd, `folding${i}`, spelledName)
        const viaLink = link(`folding${i}/${spelledName}`, join(cwd, `foldingLink${i}`))
        for (const asked of [direct, viaLink]) {
          const label = `${storedName} spelled ${spelledName}, ${asked === direct ? 'direct' : 'link'}`
          // Another folder's name: no entry is equal to the spelling under JavaScript's folding, so
          // the one entry that is the file is its name on disk.
          answerWith(asked, outside)
          expect(realPathByName(asked), label).toBe(stored)
          expect(realPathByName.native(asked), label).toBe(stored)
          // A name that is not there: replaced the same way.
          answerWith(asked, join(cwd, `folding${i}`, 'ghost.md'))
          expect(realPathByName.native(asked), label).toBe(stored)
          expect(direct).not.toBe(stored)
          // The right name as it is on disk: the volume opens the spelling as it, so it is kept.
          answerWith(asked, stored)
          expect(realPathByName(asked), label).toBe(stored)
          expect(realPathByName.native(asked), label).toBe(stored)
        }
      })
    },
  )

  test.skipIf(!CAN_LOCK || !VOLUME.folds)(
    'a folder it may search but not read, spelled under such a folding, is named as it is on disk',
    () => {
      const folder = join(cwd, 'Straße')
      const file = hardLink(put(join(home, 'st.md')), join(folder, 'f.md'))
      const direct = join(cwd, 'STRASSE', 'f.md')
      const viaLink = link('STRASSE/f.md', join(cwd, 'tofolded'))
      lock(folder, 0o311)
      for (const asked of [direct, viaLink]) {
        answerWith(asked, file)
        expect(realPathByName(asked)).toBe(file)
        expect(realPathByName.native(asked)).toBe(file)
        // Another folder's name: the folder is found in its parent as the entry that is it.
        answerWith(asked, join(home, 'st.md'))
        expect(realPathByName(asked)).toBe(file)
        expect(realPathByName.native(asked)).toBe(file)
        expect(direct).not.toBe(file)
      }
    },
  )

  test.skipIf(!POSIX || !VOLUME.folds)(
    'two links of one file in one folder, one opened under such a folding: the answer in that folder is kept',
    () => {
      // D1's residual: a wrong answer naming the other link here cannot be told from the volume's
      // right one, both being the file, so it is kept, as on the floor. Containment cannot change:
      // the folder is right.
      const stored = put(join(cwd, 'pair', 'straße.md'))
      const other = hardLink(stored, join(cwd, 'pair', 'µ.md'))
      const spelled = join(cwd, 'pair', 'STRASSE.md')
      for (const answered of [stored, other]) {
        answerWith(spelled, answered)
        expect(realPathByName(spelled)).toBe(answered)
        expect(realPathByName.native(spelled)).toBe(answered)
      }
      // Another folder's name is replaced by the path's spelling in the right folder.
      answerWith(spelled, join(home, 'x.md'))
      expect(realPathByName(spelled)).toBe(spelled)
    },
  )

  test.skipIf(!POSIX || !VOLUME.folds)(
    'the entry that is the file is looked for among at most 1024 entries; past that the path’s spelling stands',
    () => {
      for (const [entries, name] of [
        [1024, 'straße.md'],
        [1025, 'STRASSE.md'],
      ] as const) {
        const dir = join(cwd, `big${entries}`)
        const outside = put(join(home, `big${entries}.md`))
        hardLink(outside, join(dir, 'straße.md'))
        for (let i = 1; i < entries; i++) fs.writeFileSync(join(dir, `e${i}`), '')
        const spelled = join(dir, 'STRASSE.md')
        answerWith(spelled, outside)
        expect(realPathByName(spelled)).toBe(join(dir, name))
        expect(realPathByName.native(spelled)).toBe(join(dir, name))
      }
    },
  )

  test('a name found as spelled, or as JavaScript folds it, reads no other entry of its folder', () => {
    const made = (dir: string, name: string) => {
      const asked = join(dir, name)
      answerWith(asked, join(home, `${basename(dir)}.md`))
      return callsOf(() => expect(realPathByName.native(asked)).toBe(join(dir, 'CLAUDE.md')))
    }
    const few = join(cwd, 'few')
    const many = join(cwd, 'many')
    for (const dir of [few, many]) {
      hardLink(put(join(home, `${basename(dir)}.md`)), join(dir, 'CLAUDE.md'))
    }
    for (let i = 0; i < 50; i++) put(join(many, `e${i}.md`))
    for (const name of VOLUME.caseless ? ['CLAUDE.md', 'claude.md'] : ['CLAUDE.md']) {
      expect(made(many, name)).toEqual(made(few, name))
    }
  })

  test('a link whose text, joined to its folder, is longer than a path may be, is followed name by name', () => {
    // The second confirmation's `deepLongHop`: a folder about 900 bytes deep, and a link in it
    // whose relative text climbs out and back down. Joined whole to the folder it is over 1100
    // bytes, past macOS's 1023, though the kernel walks it.
    let deep = join(cwd, 'deep')
    while (deep.length < 900) deep = join(deep, 'd'.repeat(40))
    const file = hardLink(put(join(home, 'deep-out.md')), join(deep, 'f.md'))
    const down = relative(cwd, deep)
    const ups = '../'.repeat(down.split('/').length)
    const hop = link(`${ups}${'./'.repeat(40)}${down}/f.md`, join(deep, 'lh'))
    expect(`${deep}/${fs.readlinkSync(hop)}`.length).toBeGreaterThan(1100)
    answerWith(hop, join(home, 'deep-out.md'))
    expect(realPathByName(hop)).toBe(file)
    expect(realPathByName.native(hop)).toBe(file)
    answerWith(hop, join(deep, 'ghost.md'))
    expect(realPathByName(hop)).toBe(file)
    expect(realPathByName.native(hop)).toBe(file)
  })

  test.skipIf(process.platform !== 'darwin' || !CAN_LOCK)(
    'a link the process may not read keeps the runtime’s answer, right or wrong, as before (D1)',
    () => {
      const out = put(join(home, 'out.md'))
      const inside = hardLink(out, join(cwd, 'in.md'))
      const unreadable = link(out, join(cwd, 'lnk'))
      const readable = link(out, join(cwd, 'lnk2'))
      // The kernel follows a link of mode 000; `readlink` refuses it, so the walk cannot.
      expect(Bun.spawnSync(['chmod', '-h', '000', unreadable]).exitCode).toBe(0)
      expect(() => fs.readlinkSync(unreadable)).toThrow(expect.objectContaining({ code: 'EACCES' }))
      // Unforced, it is whatever the runtime answered: right, or, under load, the other name.
      expect([out, inside]).toContain(realPathByName(unreadable))
      answerWith(unreadable, out)
      expect(realPathByName(unreadable)).toBe(out)
      expect(realPathByName.native(unreadable)).toBe(out)
      answerWith(unreadable, inside)
      answerWith(readable, inside)
      expect(realPathByName(unreadable)).toBe(inside)
      expect(realPathByName.native(unreadable)).toBe(inside)
      expect(realPathByName(readable)).toBe(out)
      expect(realPathByName.native(readable)).toBe(out)
    },
  )
})

describe.skipIf(!POSIX)('the check never adds a failure', () => {
  interface Shape {
    asked: string
    /** The real path of `asked`, which the runtime answers when it answers right. */
    right: string
    /** What the runtime answers when it names the file by another name. */
    other: string
  }

  /**
   * Paths that take every step of the check: a relative link through a linked folder and a `..`;
   * where the volume opens a name in another case, a link spelled so and an answer naming its
   * folder so; where a folder may be searched but not read, a file in one through a link to it;
   * where the volume folds as JavaScript does not, a link so spelled and such a folder so spelled,
   * each found by the entry that is it.
   */
  function shapes(): Shape[] {
    const claude = hardLink(put(join(home, 'notes.md')), join(cwd, 'sub', 'CLAUDE.md'))
    link('sub', join(cwd, 'hop'))
    const out: Shape[] = [
      {
        asked: link('hop/../sub/CLAUDE.md', join(cwd, 'via')),
        right: claude,
        other: join(home, 'notes.md'),
      },
    ]
    if (VOLUME.caseless) {
      out.push({
        asked: link('sub/claude.md', join(cwd, 'lower')),
        right: claude,
        other: join(cwd, 'SUB', 'other.md'),
      })
    }
    if (CAN_LOCK) {
      const h = hardLink(put(join(home, 'h.md')), join(cwd, 'store', 'h.md'))
      link('store', join(cwd, 'ls'))
      out.push({
        asked: link('ls/h.md', join(cwd, 'tostore')),
        right: h,
        other: join(home, 'h.md'),
      })
      lock(join(cwd, 'store'), 0o311)
    }
    if (VOLUME.folds) {
      const st = hardLink(put(join(home, 'st.md')), join(cwd, 'fold', 'straße.md'))
      out.push({
        asked: link('fold/STRASSE.md', join(cwd, 'tofold')),
        right: st,
        other: join(home, 'st.md'),
      })
      if (CAN_LOCK) {
        const f = hardLink(put(join(home, 'sf.md')), join(cwd, 'Straße', 'f.md'))
        out.push({
          asked: link('STRASSE/f.md', join(cwd, 'tofolder')),
          right: f,
          other: join(home, 'sf.md'),
        })
        lock(join(cwd, 'Straße'), 0o311)
      }
    }
    return out
  }

  /** How many calls the helper makes after the runtime's own, for `asked`. */
  function checkCalls(call: (path: string) => string, asked: string): number {
    ordinal = 0
    call(asked)
    return ordinal - 1
  }

  const forms = () =>
    [
      ['realpathSync', realPathByName],
      ['.native', realPathByName.native],
    ] as const

  test('each call of the check in turn throwing a value with no code returns the runtime’s answer', () => {
    let rows = 0
    const seen = new Set<string>()
    for (const shape of shapes()) {
      for (const answered of ['right', 'other'] as const) {
        // Both answers are forced: the runtime's own could be either under the suite's load.
        const expected = shape[answered]
        answerWith(shape.asked, expected)
        for (const [label, call] of forms()) {
          calls.clear()
          const made = checkCalls(call, shape.asked)
          for (const name of calls.keys()) seen.add(name)
          expect(made, `${shape.asked} ${label}`).toBeGreaterThan(3)
          for (let at = 2; at <= made + 1; at++) {
            for (const error of [new Error('no code'), 'a string', undefined]) {
              ordinal = 0
              failing = { at, error }
              expect(call(shape.asked), `${shape.asked} ${label} call ${at}`).toBe(expected)
              failing = undefined
              rows++
            }
          }
        }
      }
    }
    expect(rows).toBeGreaterThan(100)
    for (const name of ['statSync', 'lstatSync', 'readlinkSync', 'readdirSync']) {
      expect(seen.has(name), name).toBe(true)
    }
    expect(seen.has('realpathSync.native')).toBe(true)
  })

  test('each call in turn failing with an errno that names no system call never throws', () => {
    // Bun's `ENAMETOOLONG` has a `code` and no `syscall`: the previous version of this helper let
    // it escape, and whole commands went from exit 0 to 1.
    for (const shape of shapes()) {
      answerWith(shape.asked, shape.other)
      for (const [label, call] of forms()) {
        failing = undefined
        const folder = real.statSync(dirname(shape.right), { bigint: true })
        const made = checkCalls(call, shape.asked)
        expect(made, `${shape.asked} ${label}`).toBeGreaterThan(3)
        for (let at = 2; at <= made + 1; at++) {
          ordinal = 0
          failing = {
            at,
            error: Object.assign(new Error('ENAMETOOLONG'), { code: 'ENAMETOOLONG' }),
          }
          let got = ''
          expect(
            () => (got = call(shape.asked)),
            `${shape.asked} ${label} call ${at}`,
          ).not.toThrow()
          failing = undefined
          if (got === shape.other) continue
          // Otherwise it names the file in the folder the path leads into.
          const there = real.statSync(dirname(got), { bigint: true })
          expect([there.dev, there.ino], `${got} call ${at}`).toEqual([folder.dev, folder.ino])
        }
      }
    }
  })
})

describe.skipIf(!POSIX)('every system but macOS keeps the runtime’s one call', () => {
  /** A file of two links, its real path answered with its other name. */
  function answeredOther(): { file: string; other: string } {
    const file = hardLink(put(join(home, 'notes.md')), join(cwd, 'CLAUDE.md'))
    answerWith(file, join(home, 'notes.md'))
    return { file, other: join(home, 'notes.md') }
  }

  test('on Linux, Windows and the BSDs the helper is that call alone, its answer untouched', () => {
    const { file, other } = answeredOther()
    for (const platform of ['linux', 'win32', 'freebsd'] as const) {
      const onIt = helper.realPathOn(platform)
      let answer = ''
      expect(callsOf(() => (answer = onIt(file)))).toEqual({ realpathSync: 1 })
      expect(answer).toBe(other)
      expect(callsOf(() => (answer = onIt.native(file)))).toEqual({ 'realpathSync.native': 1 })
      expect(answer).toBe(other)
    }
  })

  test.skipIf(process.platform === 'darwin')(
    'on this system, realPathByName is that call alone',
    () => {
      const { file, other } = answeredOther()
      let answer = ''
      expect(callsOf(() => (answer = processHelper(file)))).toEqual({ realpathSync: 1 })
      expect(answer).toBe(other)
      expect(callsOf(() => (answer = processHelper.native(file)))).toEqual({
        'realpathSync.native': 1,
      })
      expect(answer).toBe(other)
    },
  )

  test.skipIf(process.platform !== 'darwin')('on macOS, realPathByName checks the answer', () => {
    const { file } = answeredOther()
    expect(processHelper(file)).toBe(file)
    expect(processHelper.native(file)).toBe(file)
  })

  test('on macOS, a file of one link and a directory cost one `stat` after the call', () => {
    const file = put(join(cwd, 'one.md'))
    const onMac = helper.realPathOn('darwin')
    for (const asked of [file, cwd]) {
      expect(callsOf(() => onMac(asked))).toEqual({ realpathSync: 1, statSync: 1 })
      expect(callsOf(() => onMac.native(asked))).toEqual({
        'realpathSync.native': 1,
        statSync: 1,
      })
    }
  })
})

describe.skipIf(!POSIX)('containment (harness/scan-walk.ts)', () => {
  /** `CLAUDE.md` in the project, a hard link of `notes.md` outside it, answered by the outside name. */
  function insideAnsweredOutside(): string {
    const inside = hardLink(put(join(home, 'notes.md')), join(cwd, 'CLAUDE.md'))
    answerWith(inside, join(home, 'notes.md'))
    return inside
  }

  /** `QWEN.md`, a link in the project to the outside name, answered by the name in the project. */
  function linkOutAnsweredInside(): string {
    hardLink(put(join(home, 'notes.md')), join(cwd, 'CLAUDE.md'))
    fs.symlinkSync(join(home, 'notes.md'), join(cwd, 'QWEN.md'))
    answerWith(join(cwd, 'QWEN.md'), join(cwd, 'CLAUDE.md'))
    return join(cwd, 'QWEN.md')
  }

  test('isOutsideProject: a hard link in the project is inside, whichever name answers', () => {
    const inside = insideAnsweredOutside()
    expect(scanWalk.isOutsideProject(cwd, inside)).toBe(false)
    expect(scanWalk.containmentOf(cwd, inside)).toBe('inside')
  })

  test('resolveTarget: a hard link in the project is inside, whichever name answers', () => {
    const inside = insideAnsweredOutside()
    expect(scanWalk.placementOf(cwd, inside)).toBe('inside')
    expect(() => scanWalk.assertInsideProject(cwd, inside)).not.toThrow()
  })

  test('isOutsideProject: a link to an outside file is outside, though it has a name inside', () => {
    expect(scanWalk.isOutsideProject(cwd, linkOutAnsweredInside())).toBe(true)
  })

  test('resolveTarget: a link to an outside file is outside, though it has a name inside', () => {
    const out = linkOutAnsweredInside()
    expect(scanWalk.placementOf(cwd, out)).toBe('outside')
    expect(() => scanWalk.assertInsideProject(cwd, out)).toThrow(scanWalk.OutsideProjectError)
  })

  test('a link into a nested checkout is in it, though the file has a name outside', () => {
    fs.mkdirSync(join(cwd, 'nested', '.git'), { recursive: true })
    hardLink(put(join(home, 'notes.md')), join(cwd, 'nested', 'CLAUDE.md'))
    fs.symlinkSync('nested/CLAUDE.md', join(cwd, 'AGENTS.md'))
    answerWith(join(cwd, 'AGENTS.md'), join(home, 'notes.md'))
    expect(scanWalk.isInsideNestedCheckout(cwd, cwd, join(cwd, 'AGENTS.md'))).toBe(true)
  })

  test("a root config file's block is still found", () => {
    const inside = hardLink(
      put(join(home, 'notes.md'), `# Mine\n\n${releasedBlock()}\n`),
      join(cwd, 'CLAUDE.md'),
    )
    answerWith(inside, join(home, 'notes.md'))
    expect(findLegacyConfigBlocks(cwd).map((b) => b.relpath)).toEqual(['CLAUDE.md'])
  })

  test.skipIf(!CAN_LOCK)(
    'a root config file linked into a folder it may search but not read: its block is found, and it is inside',
    () => {
      const file = hardLink(
        put(join(home, 'notes.md'), `# Mine\n\n${releasedBlock()}\n`),
        join(cwd, 'cfg', 'CLAUDE.md'),
      )
      const claude = link('cfg/CLAUDE.md', join(cwd, 'CLAUDE.md'))
      answerWith(claude, join(home, 'notes.md'))
      answerWith(file, join(home, 'notes.md'))
      lock(join(cwd, 'cfg'), 0o311)
      expect(findLegacyConfigBlocks(cwd).map((b) => b.relpath)).toEqual(['CLAUDE.md'])
      expect(scanWalk.placementOf(cwd, claude)).toBe('inside')
      expect(() => scanWalk.assertInsideProject(cwd, claude)).not.toThrow()
    },
  )
})

describe.skipIf(!POSIX)('leftover classification and removal', () => {
  const COPY = '.kimi/skills/openspec-propose/SKILL.md'
  const EXPLORE = '.kimi/skills/openspec-explore/SKILL.md'
  const plan = () =>
    moveLegacyToolRoots(cwd, { timing: 'before-generation', dryRun: true, toolIds: ['kimi'] })

  test('a legacy copy its destination reaches through a link is that link’s target', () => {
    const copy = hardLink(put(join(home, 'skill.md')), join(cwd, COPY))
    fs.symlinkSync('.kimi', join(cwd, '.kimi-code'))
    answerWith(copy, join(home, 'skill.md'))
    expect(linkLeadingHere(cwd, COPY)).toBe('.kimi-code')
  })

  test('the deleter’s re-check of a root config file sees the nested checkout it is not in', () => {
    fs.mkdirSync(join(cwd, 'nested', '.git'), { recursive: true })
    const name = hardLink(
      put(join(cwd, 'nested', 'notes.md'), `# Mine\n\n${releasedBlock()}\n`),
      join(cwd, 'CLAUDE.md'),
    )
    const right = stripReleasedBlock(cwd, 'CLAUDE.md')
    answerWith(name, join(cwd, 'nested', 'notes.md'))
    expect(stripReleasedBlock(cwd, 'CLAUDE.md')).toEqual(right)
    expect(right).toEqual(expect.objectContaining({ outcome: 'failed' }))
  })

  test('a legacy move whose destination links back to the copy moves nothing', () => {
    // The copy's other name is in the project, so it still resolves inside.
    const copy = hardLink(put(join(cwd, 'elsewhere', 'SKILL.md')), join(cwd, COPY))
    fs.symlinkSync('.kimi', join(cwd, '.kimi-code'))
    const right = plan()
    answerWith(copy, join(cwd, 'elsewhere', 'SKILL.md'))
    expect(plan()).toEqual(right)
  })

  test.skipIf(!POSIX || !VOLUME.caseless)(
    'a destination linked to its copy as `skill.md` is the copy itself: nothing moves',
    () => {
      const copy = hardLink(
        put(
          join(cwd, 'docs', 'explore.md'),
          releasedOpsx('.claude/skills/openspec-explore/SKILL.md'),
        ),
        join(cwd, EXPLORE),
      )
      const dest = link(
        '../../../.kimi/skills/openspec-explore/skill.md',
        join(cwd, '.kimi-code', 'skills', 'openspec-explore', 'SKILL.md'),
      )
      answerWith(dest, join(cwd, 'docs', 'explore.md'))
      expect(plan()).toEqual([])
      expect(fs.existsSync(copy)).toBe(true)
    },
  )

  test.skipIf(!CAN_LOCK)(
    'a legacy copy of two links in a folder it may search but not read is planned without a throw',
    () => {
      const text = releasedOpsx('.claude/skills/openspec-explore/SKILL.md')
      const copy = hardLink(put(join(cwd, 'docs', 'explore.md'), text), join(cwd, EXPLORE))
      put(join(cwd, '.kimi-code', 'skills', 'openspec-explore', 'SKILL.md'), text)
      lock(dirname(copy), 0o311)
      const right = plan()
      expect(right).toEqual([expect.objectContaining({ toolId: 'kimi', from: '.kimi' })])
      answerWith(copy, join(cwd, 'docs', 'explore.md'))
      expect(plan()).toEqual(right)
    },
  )
})

describe.skipIf(!POSIX)(
  'the binary’s ports (core/glob.ts, core/spec-paths.ts), as Node answers',
  () => {
    /** `proposal.md` in the change, a hard link of a file outside it, answered by the outside name. */
    function artifactAnsweredOutside(): string {
      const file = hardLink(put(join(home, 'p.md')), join(cwd, 'proposal.md'))
      answerWith(file, join(home, 'p.md'))
      return file
    }

    /** `linked.md`, a link in the change to an outside file, answered by the file's name inside. */
    function linkOutAnsweredInside(): string {
      hardLink(put(join(home, 'y.md')), join(cwd, 'y.md'))
      fs.symlinkSync(join(home, 'y.md'), join(cwd, 'linked.md'))
      answerWith(join(cwd, 'linked.md'), join(cwd, 'y.md'))
      return join(cwd, 'linked.md')
    }

    test('canonicalizeExistingPath: a hard-linked artifact is named in its change', () => {
      const file = artifactAnsweredOutside()
      hardLink(put(join(home, 'd.md')), join(cwd, 'specs', 'a', 'spec.md'))
      answerWith(join(cwd, 'specs', 'a', 'spec.md'), join(home, 'd.md'))
      expect(glob.resolveArtifactOutputs(cwd, 'proposal.md')).toEqual([file])
      expect(glob.resolveArtifactOutputs(cwd, 'specs/**/*.md')).toEqual([
        join(cwd, 'specs', 'a', 'spec.md'),
      ])
    })

    test('canonicalizeExistingPath: an artifact answered by its other name in the same folder is itself', () => {
      const file = put(join(cwd, 'proposal.md'))
      hardLink(file, join(cwd, 'design.md'))
      answerWith(file, join(cwd, 'design.md'))
      expect(glob.resolveArtifactOutputs(cwd, 'proposal.md')).toEqual([file])
    })

    test('glob assertPathWithin: a hard-linked artifact is inside its change', () => {
      const file = artifactAnsweredOutside()
      expect(() => glob.assertPathWithin(cwd, file)).not.toThrow()
    })

    test('glob assertPathWithin: a link to an outside file is outside', () => {
      expect(() => glob.assertPathWithin(cwd, linkOutAnsweredInside())).toThrow('outside')
    })

    test('spec-paths assertPathWithin: a hard-linked spec is inside its root', () => {
      const file = artifactAnsweredOutside()
      expect(() => specPaths.assertPathWithin(cwd, file)).not.toThrow()
    })

    test('spec-paths assertPathWithin: a link to an outside file is outside', () => {
      expect(() => specPaths.assertPathWithin(cwd, linkOutAnsweredInside())).toThrow('outside')
    })
  },
)

describe.skipIf(!POSIX)('schemas, the archive scratch tree and completion', () => {
  /** A project schema whose `schema.yaml` is a hard link of a file outside, answered by that name. */
  function schemaAnsweredOutside(): string {
    const dir = join(cwd, 'openspec', 'schemas', 'mine')
    const file = hardLink(put(join(home, 'schema.yaml')), join(dir, 'schema.yaml'))
    answerWith(file, join(home, 'schema.yaml'))
    return dir
  }

  test('findSchema: a project schema whose schema.yaml is hard-linked elsewhere is the project’s', () => {
    const dir = schemaAnsweredOutside()
    expect(findSchema('mine', cwd)?.path).toBe(join(dir, 'schema.yaml'))
  })

  test('cospecSchemaInstalled: the same schema is installed', () => {
    schemaAnsweredOutside()
    expect(cospecSchemaInstalled(cwd, 'mine', {}, home)).toBe(true)
  })

  test('a link to a hard-linked config.yaml stays inside the copied paths', () => {
    const config = hardLink(put(join(home, 'config.yaml')), join(cwd, 'openspec', 'config.yaml'))
    fs.mkdirSync(join(cwd, 'openspec', 'changes', 'c1'), { recursive: true })
    fs.mkdirSync(join(cwd, 'openspec', 'specs', 'cap'), { recursive: true })
    fs.symlinkSync('../../config.yaml', join(cwd, 'openspec', 'specs', 'cap', 'notes.md'))
    answerWith(config, join(home, 'config.yaml'))
    expect(scanLinks(cwd, 'c1').escape).toBeUndefined()
  })

  test.skipIf(!POSIX || !VOLUME.caseless)(
    'a link spelled `CONFIG.YAML`, answered by the file’s name outside the copied paths, stays inside them',
    () => {
      hardLink(put(join(cwd, 'openspec', 'config.yaml')), join(cwd, 'docs', 'config.yaml'))
      fs.mkdirSync(join(cwd, 'openspec', 'changes', 'c1'), { recursive: true })
      const notes = link('../../CONFIG.YAML', join(cwd, 'openspec', 'specs', 'cap', 'notes.md'))
      answerWith(notes, join(cwd, 'docs', 'config.yaml'))
      expect(scanLinks(cwd, 'c1').escape).toBeUndefined()
    },
  )

  test('an rc file reached through a link is named by that link’s target', () => {
    const target = hardLink(
      put(join(home, 'dotfiles', 'zshrc')),
      join(home, 'dotfiles', 'zshrc.orig'),
    )
    fs.symlinkSync(join(home, 'dotfiles', 'zshrc'), join(home, '.zshrc'))
    answerWith(join(home, '.zshrc'), target)
    const result = installCompletion('zsh', '#compdef cospec\n', {
      env: {},
      home,
      platform: 'linux',
      now: () => new Date('2026-05-06T07:08:09.123Z'),
      bashCompletionDirs: [],
    })
    expect(result.rc.map((r) => r.resolvedPath)).toEqual([join(home, 'dotfiles', 'zshrc')])
  })
})
