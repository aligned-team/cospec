// Change `hard-link-realpath`: every shape of path below (link chains, `..` after a linked folder,
// leaving and re-entering the project, case and Unicode spellings, names the volume opens under a
// folding JavaScript does not model, firmlinks, folders that may be searched but not read, FIFOs,
// loops, a link whose text joined whole to its folder is longer than a path may be) is answered by
// `realPathByName` and its `.native` form, as this system runs it and as macOS runs it
// (`realPathOn('darwin')`), with the real path the tree was built with, or the runtime's errno. No
// call is faked here, and the machine may be busy: these files run beside the whole parallel
// suite, which is the load under which Bun on macOS names a file of several links by another name.
// So each answer is held to the real path known from the tree, never to one ask of the runtime;
// the runtime's answer at rest and Node's answer are second checks.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { realPathByName, realPathOn } from '../../../src/core/real-path.ts'

const POSIX = process.platform !== 'win32'
const DARWIN = process.platform === 'darwin'
// A folder the process may search but not read, and a file it may not open, need a user the mode
// bits hold back.
const CAN_LOCK = POSIX && process.getuid?.() !== 0

type Form = 'sync' | 'native'
const FORMS: readonly Form[] = ['sync', 'native']
const HELPERS = { 'this system': realPathByName, macOS: realPathOn('darwin') } as const
// `café.md` composed (`é` one code point) and decomposed (`e` and a combining accent), built so
// that no editor or formatter can change which is which.
const COMPOSED = 'café.md'.normalize('NFC')
const DECOMPOSED = COMPOSED.normalize('NFD')
/**
 * A name as stored and a spelling of it that a case-insensitive APFS volume opens, though
 * JavaScript's NFD and lower case call the two different: ß and SS both ways, σ and ς in upper
 * case, a Greek name spelled in upper case, the ligature ﬁ, the long s ſ, and the micro sign µ for
 * the Greek μ. Escaped, so that no editor or formatter can change which is which.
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
/** A folder the process may search but not read, named `Straße` and spelled `STRASSE`. */
const FOLDED_FOLDER = ['Straße', 'STRASSE'] as const

/** An answer as the rows compare it: the path, or `!` and the errno. */
function answer(call: (path: string) => string, path: string): string {
  try {
    return call(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (typeof code !== 'string') throw error
    return `!${code}`
  }
}

const runtime = (form: Form) => (form === 'sync' ? realpathSync : realpathSync.native)
const ofHelper = (helper: (typeof HELPERS)[keyof typeof HELPERS], form: Form) =>
  form === 'sync' ? helper : helper.native

/**
 * Whether the runtime's answer at rest is `want`: the answer it gives most often in nine asks, in
 * up to five rounds a few milliseconds apart. A busy machine can make Bun on macOS name a file of
 * several links by another name now and then, for a while, which is the defect itself; at rest it
 * gives one answer every round. Undefined when it agrees; else what the last round gave most.
 */
function disagreesAtRest(form: Form, path: string, want: string): string | undefined {
  let most = ''
  for (let round = 0; round < 5; round++) {
    if (round > 0) Bun.sleepSync(10)
    const seen = new Map<string, number>()
    for (let i = 0; i < 9; i++) {
      const got = answer(runtime(form), path)
      seen.set(got, (seen.get(got) ?? 0) + 1)
    }
    most = [...seen].toSorted((a, b) => b[1] - a[1])[0]![0]
    if (most === want) return undefined
  }
  return most
}

interface Tree {
  /** The real path of the temporary folder, `P` and `O` in it. */
  base: string
  P: string
  O: string
  shapes: Record<string, string>
  /** Folders and files made unreadable, opened again before removal. */
  locked: string[]
  /** Other temporary folders the shapes use. */
  extra: string[]
  /** `/tmp`'s folder on macOS, as spelled. */
  T?: string
  /** The folder about 900 bytes deep. */
  deep: string
}

function put(p: string): string {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, 'x\n')
  return p
}

/** A hard link at `name` of `existing`. */
function hard(existing: string, name: string): void {
  mkdirSync(dirname(name), { recursive: true })
  linkSync(existing, name)
}

/** A symbolic link at `path` to `target`. */
function soft(target: string, path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  symlinkSync(target, path)
}

function fifo(path: string): void {
  const made = Bun.spawnSync(['mkfifo', path])
  if (made.exitCode !== 0) throw new Error(`mkfifo ${path}: ${made.stderr.toString()}`)
}

function build(): Tree {
  const spelledBase = mkdtempSync(join(tmpdir(), 'cospec-realpath-shapes-'))
  const base = realpathSync(spelledBase)
  const P = join(base, 'P')
  const O = join(base, 'O')
  const locked: string[] = []
  const extra: string[] = []
  let T: string | undefined
  mkdirSync(P)
  mkdirSync(O)
  // The hard-linked files: one name in the project and one outside, or both in the project.
  hard(put(join(O, 'out.md')), join(P, 'in.md'))
  put(join(P, 'single.md'))
  hard(put(join(P, 'a', 'both1.md')), join(P, 'b', 'both2.md'))
  hard(put(join(P, 's1.md')), join(P, 's2.md'))
  // Link chains, relative and absolute, leaving and re-entering the project.
  soft('in.md', join(P, 'rel'))
  soft(join(O, 'out.md'), join(P, 'abs'))
  soft(join(P, 'in.md'), join(P, 'absin'))
  soft('../O/out.md', join(P, 'dd'))
  soft('../P/in.md', join(P, 'ddin'))
  soft(join(O, 'c2'), join(P, 'c1'))
  soft(join(P, 'in.md'), join(O, 'c2'))
  soft('e2', join(P, 'e1'))
  soft(join(O, 'out.md'), join(P, 'e2'))
  // A parent that is a link to a folder outside, and a `..` after it.
  soft(O, join(P, 'sd'))
  soft('sd/out.md', join(P, 'sdl'))
  hard(put(join(O, 'deep', 'x.md')), join(P, 'xin.md'))
  soft(join(O, 'deep'), join(P, 'sub'))
  put(join(P, 'out.md'))
  soft('sub/../out.md', join(P, 'via'))
  soft('sub/../../P/in.md', join(P, 'viain'))
  // A directory, a dangling link, loops of 2 and 41, a self link, and chains near the limits.
  soft(join(O, 'deep'), join(P, 'dl'))
  soft('nope', join(P, 'dang'))
  soft('l2', join(P, 'l1'))
  soft('l1', join(P, 'l2'))
  for (let i = 0; i <= 40; i++) soft(`r${(i + 1) % 41}`, join(P, `r${i}`))
  soft('self', join(P, 'self'))
  for (let i = 0; i < 31; i++) soft(i === 30 ? join(O, 'out.md') : `m${i + 1}`, join(P, `m${i}`))
  for (let i = 0; i < 33; i++) soft(i === 32 ? 'in.md' : `k${i + 1}`, join(P, `k${i}`))
  // Spellings: another case, and a decomposed `é` for a name stored composed.
  soft('IN.MD', join(P, 'caselink'))
  hard(put(join(O, 'cafe-out.md')), join(P, COMPOSED))
  // FIFOs with a second link, in the same folder and outside.
  fifo(join(P, 'fifo'))
  hard(join(P, 'fifo'), join(P, 'fifo2'))
  fifo(join(O, 'fifo-out'))
  hard(join(O, 'fifo-out'), join(P, 'fifoin'))
  // A folder about 900 bytes deep holding a file of two links, and a link there whose relative
  // text climbs out and back down: joined whole to its folder it is longer than macOS lets a path
  // be (1023 bytes), though the kernel walks it (the confirmation's `deepLongHop`).
  let deep = join(P, 'deep')
  while (deep.length < 900) deep = join(deep, 'd'.repeat(40))
  hard(put(join(O, 'deep-out')), join(deep, 'f.md'))
  const down = deep.slice(P.length + 1)
  soft(`${'../'.repeat(down.split('/').length)}${'./'.repeat(40)}${down}/f.md`, join(deep, 'lh'))
  const shapes: Record<string, string> = {
    hardLinkedIn: join(P, 'in.md'),
    single: join(P, 'single.md'),
    bothInside: join(P, 'a', 'both1.md'),
    bothInsideOther: join(P, 'b', 'both2.md'),
    sameFolder: join(P, 's1.md'),
    sameFolderOther: join(P, 's2.md'),
    relativeLink: join(P, 'rel'),
    absoluteLinkOut: join(P, 'abs'),
    absoluteLinkIn: join(P, 'absin'),
    dotdotLinkOut: join(P, 'dd'),
    dotdotLinkIn: join(P, 'ddin'),
    leaveAndReenter: join(P, 'c1'),
    enterAndLeave: join(P, 'e1'),
    linkedParentOut: join(P, 'sd', 'out.md'),
    linkThroughLinkedParent: join(P, 'sdl'),
    linkedParentDeep: join(P, 'sd', 'deep', 'x.md'),
    dotdotAfterLinkedFolder: join(P, 'via'),
    dotdotAfterLinkedFolderIn: join(P, 'viain'),
    dotdotSpelledAfterLinkedFolder: `${P}/sub/../out.md`,
    directory: join(P, 'dl'),
    dangling: join(P, 'dang'),
    loopOf2: join(P, 'l1'),
    loopOf41: join(P, 'r0'),
    self: join(P, 'self'),
    chainOf31: join(P, 'm0'),
    chainOf33: join(P, 'k0'),
    trailingSlashFile: `${P}/in.md/`,
    trailingSlashDirectory: `${P}/dl/`,
    trailingSlashLink: `${P}/rel/`,
    dotSegment: `${P}/./in.md`,
    dotdotSegment: `${P}/a/../in.md`,
    caseVariant: join(P, 'IN.md'),
    caseVariantFolder: join(P, 'A', 'BOTH1.md'),
    caseLink: join(P, 'caselink'),
    composed: join(P, COMPOSED),
    decomposed: join(P, DECOMPOSED),
    fifo: join(P, 'fifo'),
    fifoIn: join(P, 'fifoin'),
    deepFile: join(deep, 'f.md'),
    deepLongHop: join(deep, 'lh'),
    // The folder the base was made in, as spelled (macOS: `/var`, a link to `/private/var`).
    varSpelled: join(spelledBase, 'P', 'in.md'),
    relative: 'in.md',
    relativeOut: 'abs',
    relativeDotdot: '../P/in.md',
  }
  soft(join(spelledBase, 'O', 'out.md'), join(P, 'varl'))
  shapes['varLink'] = join(P, 'varl')
  // Each folding in a folder of its own, the file's second link outside, asked by the spelling
  // directly and through a link spelled so. A volume that does not fold them refuses both alike.
  FOLDINGS.forEach(([stored, spelled], i) => {
    hard(put(join(O, `folding${i}.md`)), join(P, `folding${i}`, stored))
    soft(`folding${i}/${spelled}`, join(P, `foldingLink${i}`))
    shapes[`folding${i}`] = join(P, `folding${i}`, spelled)
    shapes[`foldingLink${i}`] = join(P, `foldingLink${i}`)
  })
  if (DARWIN) {
    // `/tmp` is a link to `/private/tmp` on macOS.
    T = mkdtempSync('/tmp/cospec-realpath-shapes-')
    extra.push(T)
    hard(put(join(O, 't-out.md')), join(T, 't.md'))
    soft(join(T, 't.md'), join(P, 'tmpl'))
    shapes['tmpSpelled'] = join(T, 't.md')
    shapes['tmpLink'] = join(P, 'tmpl')
  }
  if (CAN_LOCK) {
    // Folders the process may search but not read (111, 311), a file in each with a second
    // link, a link from one, and a link into one outside the project; a file it may not open.
    hard(put(join(O, 'h.md')), join(P, 'xo', 'h.md'))
    soft('../in.md', join(P, 'xo', 'up'))
    soft(join(O, 'out.md'), join(P, 'xo', 'lnk'))
    hard(put(join(O, 'w.md')), join(P, 'wo', 'w.md'))
    hard(put(join(O, 'xo2', 'g.md')), join(P, 'g.md'))
    soft(join(O, 'xo2', 'g.md'), join(P, 'tog'))
    hard(put(join(O, 'm000.md')), join(P, 'm000.md'))
    chmodSync(join(P, 'xo'), 0o111)
    chmodSync(join(P, 'wo'), 0o311)
    chmodSync(join(O, 'xo2'), 0o111)
    chmodSync(join(P, 'm000.md'), 0o000)
    locked.push(join(P, 'xo'), join(P, 'wo'), join(O, 'xo2'), join(P, 'm000.md'))
    // A search-only folder whose name the path spells under a folding JavaScript does not model.
    const [folder, spelledFolder] = FOLDED_FOLDER
    hard(put(join(O, 'st.md')), join(P, folder, 'f.md'))
    soft(`${spelledFolder}/f.md`, join(P, 'tofolded'))
    chmodSync(join(P, folder), 0o311)
    locked.push(join(P, folder))
    Object.assign(shapes, {
      searchOnlyFolded: join(P, spelledFolder, 'f.md'),
      searchOnlyFoldedLink: join(P, 'tofolded'),
      searchOnlyFile: join(P, 'xo', 'h.md'),
      searchOnlyRelativeLink: join(P, 'xo', 'up'),
      searchOnlyAbsoluteLink: join(P, 'xo', 'lnk'),
      writeSearchOnlyFile: join(P, 'wo', 'w.md'),
      linkIntoSearchOnlyOutside: join(P, 'tog'),
      unopenable: join(P, 'm000.md'),
    })
  }
  return { base, P, O, shapes, locked, extra, T, deep }
}

/**
 * The answer each shape has, from how {@link build} made it: the real path, spelled as the entries
 * are on disk, or `!` and the errno the runtime refuses it with. `opens(path)` asks the volume
 * whether it opens a spelling (a case-insensitive or Unicode-folding volume does); where it does
 * not, the runtime refuses the spelling with `ENOENT`. Bun on macOS opens a path to take its real
 * path, so it refuses a mode 000 file and stops at the kernel's 32 links; its `realpathSync` folds
 * a `..` in the path it is given first, and its `.native` form refuses a file named with a
 * trailing slash.
 */
function truth(tree: Tree, form: Form): Record<string, string> {
  const { P, O, deep } = tree
  const sync = form === 'sync'
  const opens = (shape: string, stored: string) =>
    existsSync(tree.shapes[shape]!) ? stored : '!ENOENT'
  const expected: Record<string, string> = {
    hardLinkedIn: join(P, 'in.md'),
    single: join(P, 'single.md'),
    bothInside: join(P, 'a', 'both1.md'),
    bothInsideOther: join(P, 'b', 'both2.md'),
    sameFolder: join(P, 's1.md'),
    sameFolderOther: join(P, 's2.md'),
    relativeLink: join(P, 'in.md'),
    absoluteLinkOut: join(O, 'out.md'),
    absoluteLinkIn: join(P, 'in.md'),
    dotdotLinkOut: join(O, 'out.md'),
    dotdotLinkIn: join(P, 'in.md'),
    leaveAndReenter: join(P, 'in.md'),
    enterAndLeave: join(O, 'out.md'),
    linkedParentOut: join(O, 'out.md'),
    linkThroughLinkedParent: join(O, 'out.md'),
    linkedParentDeep: join(O, 'deep', 'x.md'),
    dotdotAfterLinkedFolder: join(O, 'out.md'),
    dotdotAfterLinkedFolderIn: join(P, 'in.md'),
    dotdotSpelledAfterLinkedFolder: sync ? join(P, 'out.md') : join(O, 'out.md'),
    directory: join(O, 'deep'),
    dangling: '!ENOENT',
    loopOf2: '!ELOOP',
    loopOf41: '!ELOOP',
    self: '!ELOOP',
    chainOf31: join(O, 'out.md'),
    chainOf33: DARWIN ? '!ELOOP' : join(P, 'in.md'),
    trailingSlashFile: sync ? join(P, 'in.md') : '!ENOTDIR',
    trailingSlashDirectory: join(O, 'deep'),
    trailingSlashLink: sync ? join(P, 'in.md') : '!ENOTDIR',
    dotSegment: join(P, 'in.md'),
    dotdotSegment: join(P, 'in.md'),
    caseVariant: opens('caseVariant', join(P, 'in.md')),
    caseVariantFolder: opens('caseVariantFolder', join(P, 'a', 'both1.md')),
    caseLink: opens('caseLink', join(P, 'in.md')),
    composed: join(P, COMPOSED),
    decomposed: opens('decomposed', join(P, COMPOSED)),
    fifo: join(P, 'fifo'),
    fifoIn: join(P, 'fifoin'),
    deepFile: join(deep, 'f.md'),
    deepLongHop: join(deep, 'f.md'),
    varSpelled: join(P, 'in.md'),
    relative: join(P, 'in.md'),
    relativeOut: join(O, 'out.md'),
    relativeDotdot: join(P, 'in.md'),
    varLink: join(O, 'out.md'),
  }
  FOLDINGS.forEach(([stored], i) => {
    for (const shape of [`folding${i}`, `foldingLink${i}`]) {
      expected[shape] = opens(`folding${i}`, join(P, `folding${i}`, stored))
    }
  })
  if (tree.T !== undefined) {
    expected['tmpSpelled'] = `/private${join(tree.T, 't.md')}`
    expected['tmpLink'] = `/private${join(tree.T, 't.md')}`
  }
  if (CAN_LOCK) {
    const folded = opens('searchOnlyFolded', join(P, FOLDED_FOLDER[0], 'f.md'))
    Object.assign(expected, {
      searchOnlyFolded: folded,
      searchOnlyFoldedLink: folded,
      searchOnlyFile: join(P, 'xo', 'h.md'),
      searchOnlyRelativeLink: join(P, 'in.md'),
      searchOnlyAbsoluteLink: join(O, 'out.md'),
      writeSearchOnlyFile: join(P, 'wo', 'w.md'),
      linkIntoSearchOnlyOutside: join(O, 'xo2', 'g.md'),
      unopenable: DARWIN ? '!EACCES' : join(P, 'm000.md'),
    })
  }
  return expected
}

/**
 * Shapes whose real path is not the runtime's answer at rest, so the helper does not keep it:
 * Bun on macOS names a FIFO with a second link in another folder by that other link, every time.
 * The helper names it in the folder the path reaches, as Node's `realpathSync` and Bun on Linux do.
 */
const NOT_AT_REST: readonly string[] = DARWIN ? ['fifoIn'] : []

/**
 * Shapes left out of the comparison with Node, each a difference between the runtimes that the
 * helper does not touch (it keeps Bun's own answer, as the call alone gave it).
 */
const NOT_NODE: Record<Form, Record<string, string>> = {
  sync: {
    dotdotAfterLinkedFolder: 'Node’s `realpathSync` reads a `..` in a link lexically',
    dotdotAfterLinkedFolderIn: 'Node’s `realpathSync` reads a `..` in a link lexically',
    caseVariant: 'Node’s `realpathSync` keeps a name as it is spelled',
    caseVariantFolder: 'Node’s `realpathSync` keeps a name as it is spelled',
    caseLink: 'Node’s `realpathSync` keeps a name as it is spelled',
    decomposed: 'Node’s `realpathSync` keeps a name as it is spelled',
    unopenable: 'Bun on macOS opens the file to take its real path',
    searchOnlyFolded: 'Node’s `realpathSync` keeps a name as it is spelled',
    searchOnlyFoldedLink: 'Node’s `realpathSync` keeps a name as it is spelled',
    ...Object.fromEntries(
      FOLDINGS.flatMap((_, i) => [
        [`folding${i}`, 'Node’s `realpathSync` keeps a name as it is spelled'],
        [`foldingLink${i}`, 'Node’s `realpathSync` keeps a name as it is spelled'],
      ]),
    ),
  },
  native: {
    chainOf33: 'the C library follows more links than the macOS kernel’s 32',
    trailingSlashFile: 'Bun refuses a file named with a trailing slash',
    trailingSlashLink: 'Bun refuses a file named with a trailing slash',
    fifoIn: 'the C library on macOS names the FIFO’s other link inside the folder reached',
    unopenable: 'Bun on macOS opens the file to take its real path',
  },
}

/**
 * `node` on PATH (the tests' `mise.toml` pin), when it is Node: where Node is not installed, Bun
 * may stand in under that name, and there is nothing to compare.
 */
const NODE = ((): string | undefined => {
  const node = Bun.which('node')
  if (node === null) return undefined
  const asked = Bun.spawnSync([node, '-e', 'process.stdout.write(String(!process.versions.bun))'])
  return asked.stdout.toString() === 'true' ? node : undefined
})()

/** Node's answers for `shapes`, both forms, asked from `cwd`. */
function nodeAnswers(
  node: string,
  cwd: string,
  shapes: Record<string, string>,
): Record<string, Record<Form, string>> {
  const script = `
    const fs = require('node:fs')
    const shapes = JSON.parse(fs.readFileSync(0, 'utf8'))
    const ask = (call, p) => { try { return call(p) } catch (e) { return '!' + e.code } }
    const out = {}
    for (const [name, p] of Object.entries(shapes))
      out[name] = { sync: ask(fs.realpathSync, p), native: ask(fs.realpathSync.native, p) }
    process.stdout.write(JSON.stringify(out))
  `
  const run = Bun.spawnSync([node, '-e', script], {
    cwd,
    stdin: Buffer.from(JSON.stringify(shapes)),
  })
  if (run.exitCode !== 0) throw new Error(`node: ${run.stderr.toString()}`)
  return JSON.parse(run.stdout.toString()) as Record<string, Record<Form, string>>
}

describe.skipIf(!POSIX)('the helper names every shape by its real path, under any load', () => {
  let tree: Tree
  const home = process.cwd()

  beforeAll(() => {
    tree = build()
    // The relative shapes are read from the project.
    process.chdir(tree.P)
  })

  afterAll(() => {
    process.chdir(home)
    for (const path of tree.locked) chmodSync(path, 0o755)
    for (const dir of [tree.base, ...tree.extra]) rmSync(dir, { recursive: true, force: true })
  })

  test('every shape, both forms, as this system and as macOS run the helper, is its real path', () => {
    const differ: string[] = []
    for (const form of FORMS) {
      const expected = truth(tree, form)
      expect(Object.keys(expected).toSorted()).toEqual(Object.keys(tree.shapes).toSorted())
      for (const [shape, path] of Object.entries(tree.shapes)) {
        for (const [label, helper] of Object.entries(HELPERS)) {
          const got = answer(ofHelper(helper, form), path)
          if (got !== expected[shape]) {
            differ.push(`${shape} ${form} (${label}): ${got} != ${expected[shape]}`)
          }
        }
      }
    }
    expect(differ).toEqual([])
  })

  test('the runtime at rest gives each of those answers, but for the FIFO’s', () => {
    // The real paths above are what the runtime answers at rest, so the helper changes none of
    // its right answers. Asked again until it is at rest, never once.
    const differ: string[] = []
    for (const form of FORMS) {
      const expected = truth(tree, form)
      for (const [shape, path] of Object.entries(tree.shapes)) {
        if (NOT_AT_REST.includes(shape)) continue
        const most = disagreesAtRest(form, path, expected[shape]!)
        if (most !== undefined) differ.push(`${shape} ${form}: ${most} != ${expected[shape]}`)
      }
    }
    expect(differ).toEqual([])
  })

  test('the shapes hold what they are built for', () => {
    const hop = tree.shapes['deepLongHop']!
    expect(`${dirname(hop)}/${readlinkSync(hop)}`.length).toBeGreaterThan(1100)
    // A case-insensitive APFS volume, macOS's default, opens every folding, and the search-only
    // folder spelled under one.
    if (DARWIN && existsSync(join(tree.P, 'IN.md'))) {
      const folded = FOLDINGS.filter((_, i) => existsSync(tree.shapes[`folding${i}`]!))
      expect(folded).toHaveLength(FOLDINGS.length)
      if (CAN_LOCK) expect(existsSync(tree.shapes['searchOnlyFolded']!)).toBe(true)
    }
  })

  test.skipIf(NODE === undefined)('a sample agrees with Node’s answer on this system', () => {
    const node = nodeAnswers(NODE!, tree.P, tree.shapes)
    const differ: string[] = []
    for (const [shape, path] of Object.entries(tree.shapes)) {
      for (const form of FORMS) {
        if (NOT_NODE[form][shape] !== undefined) continue
        const got = answer(ofHelper(realPathByName, form), path)
        if (got !== node[shape]![form])
          differ.push(`${shape} ${form}: ${got} != ${node[shape]![form]}`)
      }
    }
    expect(differ).toEqual([])
  })
})
