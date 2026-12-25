// `cospec init --remove-opsx` against the pinned binary's `openspec update` (design S19, D1-D4,
// S22), over projects as real OpenSpec releases left them.
//
// The projects, in tiers:
//   1. Committed and real: the 0.23.0 `init --tools all` tree (every pre-opsx command format,
//      the root config blocks, `openspec/AGENTS.md`), and upstream's own six released fixtures
//      planted in a project the pinned binary set up (one of them a project-level Codex prompt
//      today's provenance check cannot read).
//   2. Synthesised from the pinned binary: its `init` output for Claude, Devin, Kimi, Codex,
//      Antigravity and OpenCode, with release output copied onto the former released paths no
//      tool reads now (`.kimi/skills`, `.windsurf/{skills,workflows,commands/opsx}`,
//      `.codex/{skills,prompts}`, `.agent/{skills,workflows}`, `.opencode/command`).
//   3. Manual, never in CI: `COSPEC_DIFFERENTIAL_RELEASES=0.12.0,0.23.0,1.0.0,...` installs each
//      release into a cache outside the repository and runs the same assertions over its full
//      `init --tools all` tree.
//
// Each project is run under modes: untouched, every file with CRLF endings, every file with a
// BOM, one edited file per class of file, and (where it has root config files) an edit inside
// one marker block. In each mode the project is materialised twice; cospec runs
// `init --harness none --remove-opsx --json` on one, the pinned binary `update` (`CI=1`, no TTY)
// on the other, and what each did is read off the trees.
//
// What the expectation is built from: the pinned dist's own `RELEASED_GENERATED_PATHS` and
// `isReleasedGeneratedContent` / `hasReleasedOpenSpecBlock`, never cospec's classifier. A file is
// removable when it sits at a path a release wrote and its bytes are release output (and, at a
// pre-opsx command path, carries the OpenSpec markers: the documented difference S22); a block
// is strippable when it is a block a release wrote.
//
// Red on HEAD: cospec deletes edited files, never looks at `.windsurf/commands/opsx`, cannot find
// release output whose frontmatter provenance misses, and has no `opsx.deleted`; `src/harness/
// released-output.ts` (D3) does not exist.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { isOpsxLeftover } from '../../src/commands/init.ts'
import { LEGACY_CONFIG_FILES } from '../../src/harness/legacy-config-blocks.ts'
import { replaceFirstNewline } from '../fixtures/first-newline.ts'
import { openspecPackageDir } from '../fixtures/openspec-package.ts'
import { releasedOpsx } from '../fixtures/released-leftovers.ts'
import { cleanupAll, cospec } from '../fixtures/support.ts'
import {
  captureRelease,
  CORPUS_VERSION,
  readCorpus,
  readReleasedOutput,
  type ReleasedCorpus,
} from './support/released-corpus-capture.ts'
import {
  diffTrees,
  isValidUtf8,
  lenientText,
  movedAway,
  newSandbox,
  pinnedInit,
  pinnedUpdate,
  readTree,
  type Sandbox,
  type Tree,
  type TreeDiff,
  writeTree,
} from './support/released-projects.ts'

afterAll(cleanupAll)

// ---------------------------------------------------------------------------------------------
// The pinned dist, and the port under test

interface UpstreamFingerprint {
  isReleasedGeneratedContent(content: string): boolean
  hasReleasedOpenSpecBlock(content: string): boolean
}

const dist = (file: string): string => join(openspecPackageDir(), 'dist', file)
const upstreamFp = (await import(
  dist('core/shared/generated-fingerprint.js')
)) as UpstreamFingerprint
const upstreamPaths = new Set(
  (
    (await import(dist('core/shared/released-generated-fingerprints.js'))) as {
      RELEASED_GENERATED_PATHS: string[]
    }
  ).RELEASED_GENERATED_PATHS,
)
const upstreamCurrent = (
  (await import(dist('core/released-output-sweep.js'))) as {
    currentGeneratablePaths(): Set<string>
  }
).currentGeneratablePaths()

/** The surface of `src/harness/released-output.ts` D3 exercises (design F1). */
interface ReleasedOutputPort {
  decodeGenerated(bytes: Uint8Array): string | undefined
  isReleasedContent(content: string): boolean
  isReleasedPath(relpath: string): boolean
  hasReleasedOpenSpecBlock(content: string): boolean
}

const PORT_MODULE = '../../src/harness/released-output.ts'
let loaded: Promise<ReleasedOutputPort> | undefined
const port = (): Promise<ReleasedOutputPort> =>
  (loaded ??= import(PORT_MODULE) as Promise<ReleasedOutputPort>)

// ---------------------------------------------------------------------------------------------
// What each tool is expected to do, from the pinned dist's functions

const START = '<!-- OPENSPEC:START -->'
const END = '<!-- OPENSPEC:END -->'
const MARKER_FILE = '.agents/skills/.openspec-target'
const AGENTS_FILE = 'openspec/AGENTS.md'
const SHARED_ROOT_IDS = ['codex', 'agents', 'amp', 'antigravity', 'gsd', 'zed']

/** A pre-opsx command path: `openspec-<id>.<ext>` or a directory entry's managed name. */
const PRE_OPSX =
  /(?:^|\/)openspec-(?:apply|archive|proposal)\.[^/]+$|\/commands\/openspec\/(?:apply|archive|proposal)\.[^/]+$/

/** Release output as the binary reads it: strictly UTF-8 (cospec's divergence), then its table. */
const isReleased = (bytes: Buffer): boolean =>
  isValidUtf8(bytes) && upstreamFp.isReleasedGeneratedContent(lenientText(bytes))

interface Expected {
  /** Files cospec must delete under `--remove-opsx`: a released path, release bytes. */
  files: string[]
  /** Root config files whose block cospec must strip: a block a release wrote. */
  blocks: string[]
}

function expectedRemoval(tree: Tree): Expected {
  const files: string[] = []
  for (const [rel, bytes] of tree) {
    if (rel === MARKER_FILE) continue
    const named = upstreamPaths.has(rel) || rel === AGENTS_FILE
    if (!named || !isReleased(bytes)) continue
    if (PRE_OPSX.test(rel)) {
      const text = lenientText(bytes)
      if (!text.includes(START) || !text.includes(END)) continue
    }
    files.push(rel)
  }
  // The shared-root marker goes with its skills: a shared-root tool id and no skill left.
  const marker = tree.get(MARKER_FILE)
  if (marker !== undefined) {
    const id = SHARED_ROOT_IDS.find(
      (candidate) =>
        lenientText(marker).replace(/^﻿/, '').replace(/\r\n/g, '\n') === `${candidate}\n`,
    )
    const removed = new Set(files)
    const skillLeft = [...tree.keys()].some(
      (rel) => /^\.agents\/skills\/openspec-[^/]+\/SKILL\.md$/.test(rel) && !removed.has(rel),
    )
    // cospec only ever lists a marker holding one plain token (a BOM before it makes it not the
    // shape the scan has always recognised), so it deletes nothing today's scan keeps.
    const listed = /^[a-z0-9][a-z0-9-]*\s*$/.test(lenientText(marker))
    if (id !== undefined && listed && !skillLeft) files.push(MARKER_FILE)
  }
  const blocks = LEGACY_CONFIG_FILES.filter((rel) => {
    const bytes = tree.get(rel)
    return (
      bytes !== undefined &&
      isValidUtf8(bytes) &&
      upstreamFp.hasReleasedOpenSpecBlock(lenientText(bytes))
    )
  })
  return { files: files.toSorted(), blocks: [...blocks].toSorted() }
}

/** Where the files are and are not, as the removal contract (design C1/C3) names them. */
const sorted = (paths: Iterable<string>): string[] => [...paths].toSorted()

// ---------------------------------------------------------------------------------------------
// Projects

/** A project as a release (or the pinned binary) left it, before any mode is applied. */
interface Project {
  name: string
  files: Tree
  home: Tree
  /** Paths to edit, one per class of file, for the edit mode (only those present are used). */
  classes: string[]
}

const toTree = (record: Record<string, string>, blobs: Record<string, string>): Tree =>
  new Map(Object.entries(record).map(([rel, id]) => [rel, Buffer.from(blobs[id]!, 'utf8')]))

function corpusProject(name: string, corpus: ReleasedCorpus, classes: string[]): Project {
  return {
    name,
    files: toTree(corpus.files, corpus.blobs),
    home: toTree(corpus.home, corpus.blobs),
    classes,
  }
}

const CLASSES_0_23_0 = [
  '.claude/commands/openspec/apply.md', // a directory entry, Markdown
  '.cursor/commands/openspec-apply.md', // a file entry, Markdown
  '.gemini/commands/openspec/proposal.toml', // a directory entry, TOML
  '.qwen/commands/openspec-archive.toml', // a file entry, TOML
  '.continue/prompts/openspec-apply.prompt',
  '.github/prompts/openspec-proposal.prompt.md',
  '.windsurf/workflows/openspec-archive.md', // a path no scan reads today
  '.opencode/command/openspec-apply.md',
  '.cospec/openspec/commands/openspec-apply.md', // CoStrict's folder, not cospec's
  AGENTS_FILE,
]

/** Memoised: building a project runs the pinned binary. */
const projectCache = new Map<string, Promise<Project>>()
const memo = (key: string, build: () => Promise<Project>): Promise<Project> => {
  let hit = projectCache.get(key)
  if (hit === undefined) {
    hit = build()
    projectCache.set(key, hit)
  }
  return hit
}

/** Tier 1: the committed 0.23.0 tree. */
const project0230 = (): Promise<Project> =>
  memo('0.23.0', async () => corpusProject('0.23.0', readCorpus(), CLASSES_0_23_0))

/** The pinned binary's tree for `tools`, as a base for planting. */
async function pinnedBase(tools: string): Promise<Tree> {
  const sandbox = newSandbox()
  await pinnedInit(sandbox, tools)
  return readTree(sandbox.project)
}

/** Tier 1: upstream's six released fixtures in a project the pinned binary set up. */
const projectFixtures = (): Promise<Project> =>
  memo('fixtures', async () => {
    const files = await pinnedBase('claude,codex')
    const plant = (rel: string, fixture: string): void => {
      files.set(rel, readReleasedOutput(fixture))
    }
    plant('CLAUDE.md', 'v0.23.0-CLAUDE.md')
    plant('.claude/commands/openspec/apply.md', 'v0.23.0-claude-command-apply.md')
    plant('.claude/commands/openspec/archive.md', 'v0.23.0-claude-command-archive.md')
    plant('.claude/commands/openspec/proposal.md', 'v0.23.0-claude-command-proposal.md')
    plant('.claude/commands/opsx/explore.md', 'v1.0.0-claude-command-opsx-explore.md')
    // A Codex prompt in the project: provenance (a frontmatter `generatedBy` or `author`) cannot
    // tell it from a user's file, but it is a release's bytes at a path a release wrote.
    plant('.codex/prompts/opsx-new.md', 'v1.0.0-codex-prompt-opsx-new.md')
    return {
      name: 'upstream fixtures',
      files,
      home: new Map(),
      classes: [
        '.claude/commands/openspec/apply.md',
        '.claude/commands/opsx/explore.md',
        '.codex/prompts/opsx-new.md',
      ],
    }
  })

const WORKFLOW_IDS = new Set([
  'apply',
  'archive',
  'bulk-archive',
  'continue',
  'explore',
  'ff',
  'new',
  'onboard',
  'propose',
  'sync',
  'update',
  'verify',
])

/**
 * Tier 2: release output at the paths of former layouts. Skills come from the pinned binary's
 * Claude skills, opsx commands from its Claude commands, pre-opsx commands from the 0.23.0
 * corpus; each is copied to every released path of that kind under a former root.
 */
const projectFormerPaths = (): Promise<Project> =>
  memo('former-paths', async () => {
    const files = await pinnedBase('claude,devin,kimi,codex,antigravity,opencode')
    const corpus = readCorpus()
    const preOpsx = (id: string): Buffer =>
      Buffer.from(corpus.blobs[corpus.files[`.windsurf/workflows/openspec-${id}.md`]!]!, 'utf8')
    const FORMER =
      /^(?:\.kimi\/skills|\.windsurf\/(?:skills|workflows|commands\/opsx)|\.codex\/(?:skills|prompts)|\.agent\/(?:skills|workflows)|\.opencode\/command)\//
    const planted: string[] = []
    for (const rel of upstreamPaths) {
      if (!FORMER.test(rel)) continue
      const skill = /\/skills\/(openspec-[^/]+)\/SKILL\.md$/.exec(rel)?.[1]
      const command = /\/(?:opsx-)?([a-z-]+)\.md$/.exec(rel)?.[1]
      const pre = /\/openspec-(apply|archive|proposal)\.md$/.exec(rel)?.[1]
      let source: Buffer | undefined
      if (skill !== undefined) source = files.get(`.claude/skills/${skill}/SKILL.md`)
      else if (pre !== undefined) source = preOpsx(pre)
      else if (command !== undefined && WORKFLOW_IDS.has(command))
        source = files.get(`.claude/commands/opsx/${command}.md`)
      if (source === undefined) continue
      files.set(rel, source)
      planted.push(rel)
    }
    return {
      name: 'former released paths',
      files,
      home: new Map(),
      classes: [
        '.kimi/skills/openspec-explore/SKILL.md',
        '.windsurf/commands/opsx/apply.md',
        '.windsurf/skills/openspec-propose/SKILL.md',
        '.windsurf/workflows/openspec-archive.md',
        '.codex/prompts/opsx-new.md',
        '.opencode/command/opsx-apply.md',
        '.agent/workflows/opsx-verify.md',
        '.agents/skills/openspec-explore/SKILL.md',
        '.claude/skills/openspec-explore/SKILL.md',
      ].filter((rel) => files.has(rel)),
    }
  })

// ---------------------------------------------------------------------------------------------
// Modes

type Mode = 'untouched' | 'CRLF' | 'BOM' | 'edited per class' | 'edited block'

const mapTree = (tree: Tree, edit: (rel: string, bytes: Buffer) => Buffer): Tree =>
  new Map([...tree].map(([rel, bytes]) => [rel, edit(rel, bytes)]))

/** Edits that differ in kind: an appended line, a trailing space, a changed character, a blank line. */
function editBytes(bytes: Buffer, index: number): Buffer {
  const text = bytes.toString('utf8')
  const middle = Math.floor(text.length / 2)
  const kinds = [
    (t: string) => `${t}\nlocal edit\n`,
    (t: string) => `${t} `,
    (t: string) => `${t.slice(0, middle)}${t[middle] === 'X' ? 'Y' : 'X'}${t.slice(middle + 1)}`,
    (t: string) => replaceFirstNewline(t, '\n\n'),
  ]
  return Buffer.from(kinds[index % kinds.length]!(text), 'utf8')
}

function applyMode(project: Project, mode: Mode): { files: Tree; edited: string[] } {
  switch (mode) {
    case 'untouched':
      return { files: project.files, edited: [] }
    case 'CRLF':
      return {
        files: mapTree(project.files, (_, b) =>
          Buffer.from(b.toString('utf8').replace(/\r?\n/g, '\r\n')),
        ),
        edited: [],
      }
    case 'BOM':
      return {
        files: mapTree(project.files, (_, b) =>
          Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), b]),
        ),
        edited: [],
      }
    case 'edited per class': {
      const edited = project.classes.filter((rel) => project.files.has(rel))
      const files = new Map(project.files)
      edited.forEach((rel, i) => files.set(rel, editBytes(files.get(rel)!, i)))
      return { files, edited }
    }
    case 'edited block': {
      const files = new Map(project.files)
      const rel = LEGACY_CONFIG_FILES.find((candidate) => files.get(candidate)?.includes(START))
      if (rel === undefined) throw new Error(`${project.name}: no root config file with a block`)
      const text = files.get(rel)!.toString('utf8')
      const at = text.indexOf('\n', text.indexOf(START) + START.length + 1) + 1
      files.set(
        rel,
        Buffer.from(`${text.slice(0, at)}my own rule inside the block\n${text.slice(at)}`),
      )
      return { files, edited: [rel] }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// One run: cospec on one materialisation of a case, the pinned binary on another

interface CospecDoc {
  opsx: {
    found: unknown[]
    removed: boolean
    removable?: Entry[]
    kept?: (Entry & { reason: string })[]
    deleted?: Entry[]
  }
  failed?: unknown[]
  migration?: { path: string; outcome: string; to: string }[]
}
interface Entry {
  path: string
  scope: 'project' | 'home'
  kind: 'file' | 'block'
}

interface Run {
  before: Tree
  edited: string[]
  /** What cospec did to the tree, and what it reported. */
  ours: { diff: TreeDiff; after: Tree; doc: CospecDoc; exitCode: number; stderr: string }
  /** What the pinned binary's `update` did to the same tree. */
  theirs: { diff: TreeDiff; after: Tree; moved: Set<string> }
}

function materialize(sandbox: Sandbox, project: Project, files: Tree): void {
  // Every OpenSpec project has the directory, even when a release wrote nothing into it.
  mkdirSync(join(sandbox.project, 'openspec'), { recursive: true })
  writeTree(sandbox.project, files)
  writeTree(sandbox.home, project.home)
}

async function runCase(project: Project, mode: Mode): Promise<Run> {
  const { files, edited } = applyMode(project, mode)

  const ours = newSandbox()
  materialize(ours, project, files)
  const result = await cospec(
    ['init', '--harness', 'none', '--no-gate', '--remove-opsx', '--json'],
    {
      cwd: ours.project,
      env: ours.env,
    },
  )
  const oursAfter = readTree(ours.project)

  const theirs = newSandbox()
  materialize(theirs, project, files)
  const before = readTree(theirs.project)
  await pinnedUpdate(theirs)
  const theirsAfter = readTree(theirs.project)
  const theirDiff = diffTrees(before, theirsAfter)

  let doc: CospecDoc
  try {
    doc = JSON.parse(result.stdout) as CospecDoc
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    throw new Error(
      `cospec init --json printed no document (exit ${result.exitCode}): ${result.stderr}${result.stdout}`,
      { cause: err },
    )
  }
  return {
    before,
    edited,
    ours: {
      diff: diffTrees(before, oursAfter),
      after: oursAfter,
      doc,
      exitCode: result.exitCode,
      stderr: result.stderr,
    },
    theirs: {
      diff: theirDiff,
      after: theirsAfter,
      moved: movedAway(before, theirsAfter, theirDiff),
    },
  }
}

/** Runs are memoised: several tests read one. */
const runCache = new Map<string, Promise<Run>>()
function run(project: () => Promise<Project>, key: string, mode: Mode): Promise<Run> {
  const id = `${key}/${mode}`
  let hit = runCache.get(id)
  if (hit === undefined) {
    hit = project().then((p) => runCase(p, mode))
    runCache.set(id, hit)
  }
  return hit
}

// ---------------------------------------------------------------------------------------------
// The assertions

/** Config files cospec rewrote (a block strip) and files it deleted, from its own tree diff. */
function oursRemoved(r: Run): { files: string[]; blocks: string[] } {
  const config = new Set<string>(LEGACY_CONFIG_FILES)
  return {
    files: sorted(r.ours.diff.deleted),
    blocks: sorted(r.ours.diff.changed.filter((rel) => config.has(rel))),
  }
}

/** Where each file cospec's own legacy-root move relocated before it classified (`.kimi/` → `.kimi-code/`). */
function oursMoved(r: Run): Map<string, string> {
  return new Map(
    (r.ours.doc.migration ?? []).filter((m) => m.outcome === 'moved').map((m) => [m.path, m.to]),
  )
}

/**
 * {@link oursRemoved}, with cospec's own legacy-root moves followed: a moved file that lives on at
 * its destination was not removed, and one deleted there was removed under its old name. The
 * leftover rows judge a file where the run judged it; D1 keeps reading {@link oursRemoved}.
 */
function oursRemovedAfterMoves(r: Run): { files: string[]; blocks: string[] } {
  const moved = oursMoved(r)
  const { files, blocks } = oursRemoved(r)
  return { files: files.filter((rel) => !r.ours.after.has(moved.get(rel) ?? rel)), blocks }
}

/** Config files the pinned binary stripped of OpenSpec markers. */
function theirsStripped(r: Run): string[] {
  const config = new Set<string>(LEGACY_CONFIG_FILES)
  return sorted(
    r.theirs.diff.changed.filter((rel) => {
      if (!config.has(rel)) return false
      const after = lenientText(r.theirs.after.get(rel)!)
      return !after.includes(START) && lenientText(r.before.get(rel)!).includes(START)
    }),
  )
}

/**
 * The paths in `removed` the pinned binary neither removed, moved nor rewrote as current output,
 * and that no named exception covers. Empty when the binary's cleanup removed nothing: there is
 * nothing it ran to compare with.
 */
function unexplainedBy(r: Run, removed: readonly string[]): string[] {
  if (r.theirs.diff.deleted.length === 0) return []
  const removedByThem = new Set(r.theirs.diff.deleted)
  return sorted(
    removed.filter(
      (rel) =>
        !removedByThem.has(rel) &&
        !(r.theirs.after.has(rel) && upstreamCurrent.has(rel)) &&
        D2_EXCEPTIONS[rel] === undefined,
    ),
  )
}

/** Why the pinned binary keeps a file cospec removes (D2's named list). */
const D2_EXCEPTIONS: Record<string, string> = {
  [MARKER_FILE]: 'upstream keeps the shared-root marker while its current skills stay',
}

/** The legacy tool roots the pinned binary moves and then regenerates over: old root, new root. */
const REGENERATED_ROOTS: readonly [string, string][] = [
  ['.windsurf/', '.devin/'],
  ['.kimi/', '.kimi-code/'],
]

/** What {@link movedThenRegenerated} reads of a run: a narrow slice, so a control can build one. */
interface RunSlice {
  before: Tree
  edited: readonly string[]
  ours: { after: Tree; doc: Pick<CospecDoc, 'migration'> }
  theirs: { after: Tree }
}

/**
 * The one named exemption from D1 (owner decision, 2026-12-06): a path the pinned binary deleted
 * that cospec keeps because it is a file the user edited. The binary moves `.windsurf/` to
 * `.devin/` and `.kimi/` to `.kimi-code/`, then regenerates its current files over what it moved,
 * so the edit is gone from both places; cospec keeps the edited file. Exempt only when ALL hold:
 *   (1) the run edited the path (the mode's own edit list);
 *   (2) the pinned dist's `isReleasedGeneratedContent` says its bytes before the run are not
 *       release output;
 *   (3) it sits under `.windsurf/` or `.kimi/`, and the binary's tree afterwards holds the same
 *       relative path under `.devin/` or `.kimi-code/` respectively, a path the pinned dist's
 *       `currentGeneratablePaths()` names;
 *   (4) cospec's tree afterwards still holds the edited bytes, at the path or where cospec's own
 *       legacy-root move put it.
 */
function movedThenRegenerated(r: RunSlice, rel: string): boolean {
  const bytes = r.before.get(rel)
  if (bytes === undefined) return false
  // (1)
  if (!r.edited.includes(rel)) return false
  // (2)
  if (upstreamFp.isReleasedGeneratedContent(lenientText(bytes))) return false
  // (3)
  const pair = REGENERATED_ROOTS.find(([from]) => rel.startsWith(from))
  if (pair === undefined) return false
  const twin = `${pair[1]}${rel.slice(pair[0].length)}`
  if (!r.theirs.after.has(twin) || !upstreamCurrent.has(twin)) return false
  // (4)
  const movedTo = (r.ours.doc.migration ?? []).find(
    (m) => m.outcome === 'moved' && m.path === rel,
  )?.to
  return [rel, movedTo].some((at) => at !== undefined && r.ours.after.get(at)?.equals(bytes))
}

function defineRows(
  label: string,
  project: () => Promise<Project>,
  key: string,
  modes: Mode[],
  // Tier 3, a release run by hand: its binary cleanup may have nothing to remove, and only there
  // may D1's named exemption exempt a path. Tiers 1 and 2 are built so the binary's cleanup runs.
  tier3 = false,
): void {
  const binaryCleans = !tier3
  describe(label, () => {
    for (const mode of modes) {
      describe(mode, () => {
        const go = (): Promise<Run> => run(project, key, mode)

        test('cospec exits 0 and the pinned binary exits 0 over the same tree', async () => {
          const r = await go()
          expect({ exit: r.ours.exitCode, stderr: r.ours.stderr }).toEqual({ exit: 0, stderr: '' })
          expect(r.ours.doc.failed ?? []).toEqual([])
        })

        test('D4: cospec removes exactly the files and blocks that are unedited release output', async () => {
          const r = await go()
          const expected = expectedRemoval(r.before)
          const removed = oursRemovedAfterMoves(r)
          expect(removed).toEqual({ files: expected.files, blocks: expected.blocks })
          // A file cospec's own legacy-root move relocated is byte-identical where it went.
          for (const [from, to] of oursMoved(r)) {
            if (!r.ours.after.has(to)) continue
            expect([from, r.ours.after.get(to)?.equals(r.before.get(from)!)]).toEqual([from, true])
          }
          // Nothing else in the tree changed: every other file is byte-identical.
          const touched = new Set([...removed.files, ...r.ours.diff.changed])
          const unexpected = sorted(
            [...touched].filter(
              (rel) => !expected.files.includes(rel) && !expected.blocks.includes(rel),
            ),
          )
          expect(unexpected).toEqual([])
        })

        test('D4: every edited file survives byte for byte and is listed as kept (edited)', async () => {
          const r = await go()
          // Judged where the run judged it: cospec's own legacy-root move relocates first.
          const moved = oursMoved(r)
          const at = (rel: string): string => moved.get(rel) ?? rel
          for (const rel of r.edited) {
            const bytes = r.before.get(rel)!
            // The edit really is one: the binary does not call it release output.
            if (LEGACY_CONFIG_FILES.includes(rel)) {
              expect([rel, upstreamFp.hasReleasedOpenSpecBlock(lenientText(bytes))]).toEqual([
                rel,
                false,
              ])
            } else {
              expect([rel, isReleased(bytes)]).toEqual([rel, false])
            }
            expect([rel, r.ours.after.get(at(rel))?.equals(bytes)]).toEqual([rel, true])
          }
          const kept = new Map((r.ours.doc.opsx.kept ?? []).map((k) => [k.path, k.reason]))
          for (const rel of r.edited) {
            // A file today's provenance check recognises is listed; a block file always is.
            const listed =
              LEGACY_CONFIG_FILES.includes(rel) ||
              isOpsxLeftover(at(rel), lenientText(r.before.get(rel)!))
            expect([rel, kept.get(at(rel))]).toEqual([rel, listed ? 'edited' : undefined])
          }
          // The shared-root marker stays with a skill that stayed: listed as kept with its skills.
          const expected = expectedRemoval(r.before)
          const skillKept = r.edited.some((rel) =>
            /^\.agents\/skills\/openspec-[^/]+\/SKILL\.md$/.test(rel),
          )
          if (r.before.has(MARKER_FILE) && skillKept) {
            expect(expected.files).not.toContain(MARKER_FILE)
            expect(r.ours.after.has(MARKER_FILE)).toBe(true)
            expect(kept.get(MARKER_FILE)).toBe('skills-kept')
          }
        })

        test('D1: everything the pinned binary removes or strips, cospec removes or strips too', async () => {
          const r = await go()
          const ours = oursRemoved(r)
          const candidates = r.theirs.diff.deleted.filter(
            (rel) => !r.theirs.moved.has(rel) && !ours.files.includes(rel),
          )
          // The named exemption exempts nothing on tiers 1 and 2.
          if (!tier3) expect(candidates.filter((rel) => movedThenRegenerated(r, rel))).toEqual([])
          const missing = sorted(candidates.filter((rel) => !movedThenRegenerated(r, rel)))
          expect({
            files: missing,
            blocks: theirsStripped(r).filter((rel) => !ours.blocks.includes(rel)),
          }).toEqual({
            files: [],
            blocks: [],
          })
        })

        test('D1 over the expectation: everything the binary removes or strips, the contract removes or strips', async () => {
          const r = await go()
          const expected = expectedRemoval(r.before)
          const candidates = r.theirs.diff.deleted.filter(
            (rel) => !r.theirs.moved.has(rel) && !expected.files.includes(rel),
          )
          if (!tier3) expect(candidates.filter((rel) => movedThenRegenerated(r, rel))).toEqual([])
          const missing = candidates.filter((rel) => !movedThenRegenerated(r, rel))
          expect({
            files: sorted(missing),
            blocks: theirsStripped(r).filter((rel) => !expected.blocks.includes(rel)),
          }).toEqual({ files: [], blocks: [] })
        })

        // The binary's cleanup is all or nothing and gated on replacements, cospec's per file and
        // on consent: D2 has content only where the binary's own cleanup ran over unedited files,
        // and D4 above is the contract everywhere else.
        const unedited = !['edited per class', 'edited block'].includes(mode)

        if (unedited) {
          // A BOM before a root file's opening marker leaves that marker off its own line, so
          // the binary finds no released block there and its all-or-nothing cleanup removes
          // nothing: the BOM mode of a tree with root files is compared by D4 alone.
          const hasRootBlocks = mode === 'BOM' && LEGACY_CONFIG_FILES.length > 0
          test("the binary's own cleanup ran over this tree", async () => {
            const r = await go()
            const rootBlocks = LEGACY_CONFIG_FILES.some((rel) => r.before.get(rel)?.includes(START))
            if (binaryCleans && !(hasRootBlocks && rootBlocks))
              expect(r.theirs.diff.deleted.length).toBeGreaterThan(0)
          })

          test('D2: what cospec removes and the pinned binary keeps, the binary rewrites, moves, or is named', async () => {
            const r = await go()
            const unexplained = unexplainedBy(r, oursRemoved(r).files)
            expect(unexplained).toEqual([])
          })

          test('D2 over the expectation: what the contract removes, the binary also removes, rewrites, moves, or is named', async () => {
            const r = await go()
            const unexplained = unexplainedBy(r, expectedRemoval(r.before).files)
            expect(unexplained).toEqual([])
          })
        }

        test('the report names what the run removed, partitions what it found, and keeps its old keys', async () => {
          const r = await go()
          const doc = r.ours.doc.opsx
          // A file cospec's own legacy-root move relocated and then deleted is reported under the
          // name it was deleted at, its destination.
          const moved = oursMoved(r)
          const after = oursRemovedAfterMoves(r)
          const oursNow = {
            files: after.files.map((rel) => moved.get(rel) ?? rel),
            blocks: after.blocks,
          }
          // A copy a legacy-root move dropped because its replacement already holds the same file
          // is the move's deletion, reported in `migration` as `removed` (as before this change),
          // not a leftover deletion: every other file gone from the tree is in `deleted`.
          const dropped = new Set(
            (r.ours.doc.migration ?? []).filter((m) => m.outcome === 'removed').map((m) => m.path),
          )
          for (const path of dropped) {
            expect([path, oursNow.files.includes(path)]).toEqual([path, true])
            expect([path, (doc.deleted ?? []).some((e) => e.path === path)]).toEqual([path, false])
          }
          expect(sorted((doc.deleted ?? []).map((e) => e.path))).toEqual(
            sorted([...oursNow.files, ...oursNow.blocks].filter((path) => !dropped.has(path))),
          )
          expect((doc.deleted ?? []).every((e) => e.scope === 'project')).toBe(true)
          const listed = [...(doc.removable ?? []), ...(doc.kept ?? [])].map((e) => e.path)
          expect(new Set(listed).size).toBe(listed.length)
          for (const e of doc.deleted ?? [])
            expect((doc.removable ?? []).some((x) => x.path === e.path && x.kind === e.kind)).toBe(
              true,
            )
          // The two keys `found` and `removed` keep their meaning.
          expect(Array.isArray(doc.found)).toBe(true)
          expect(typeof doc.removed).toBe('boolean')
        })

        test('D3: cospec judges release output and blocks as the pinned binary does', async () => {
          const r = await go()
          const p = await port()
          const bad: string[] = []
          for (const [rel, bytes] of r.before) {
            const decoded = p.decodeGenerated(bytes)
            const ours = decoded !== undefined && p.isReleasedContent(decoded)
            if (ours !== isReleased(bytes)) bad.push(`${rel}: file verdict`)
            if (LEGACY_CONFIG_FILES.includes(rel)) {
              const blockOurs = decoded !== undefined && p.hasReleasedOpenSpecBlock(decoded)
              const blockTheirs =
                isValidUtf8(bytes) && upstreamFp.hasReleasedOpenSpecBlock(lenientText(bytes))
              if (blockOurs !== blockTheirs) bad.push(`${rel}: block verdict`)
            }
          }
          expect(bad).toEqual([])
        })
      })
    }
  })
}

describe('tier 1: the 0.23.0 release, as it wrote its tree', () => {
  defineRows(`openspec ${CORPUS_VERSION} init --tools all`, project0230, '0.23.0', [
    'untouched',
    'CRLF',
    'BOM',
    'edited per class',
    'edited block',
  ])

  test('the home Codex prompts are judged as the pinned binary judges them (D3, home)', async () => {
    const p = await port()
    const corpus = readCorpus()
    expect(Object.keys(corpus.home).length).toBeGreaterThan(0)
    for (const [rel, id] of Object.entries(corpus.home)) {
      const bytes = Buffer.from(corpus.blobs[id]!, 'utf8')
      const decoded = p.decodeGenerated(bytes)
      expect([rel, decoded !== undefined && p.isReleasedContent(decoded)]).toEqual([
        rel,
        isReleased(bytes),
      ])
    }
  })
})

describe("tier 1: upstream's own released fixtures in a project the pinned binary set up", () => {
  defineRows('six fixtures planted over claude and codex output', projectFixtures, 'fixtures', [
    'untouched',
    'edited per class',
    'edited block',
  ])

  test('the project-level Codex prompt is removed although provenance cannot read it', async () => {
    const r = await run(projectFixtures, 'fixtures', 'untouched')
    expect(r.before.has('.codex/prompts/opsx-new.md')).toBe(true)
    expect(
      isOpsxLeftover(
        '.codex/prompts/opsx-new.md',
        lenientText(r.before.get('.codex/prompts/opsx-new.md')!),
      ),
    ).toBe(false)
    expect(r.ours.after.has('.codex/prompts/opsx-new.md')).toBe(false)
  })
})

describe('tier 2: release output at the paths of former layouts', () => {
  defineRows(
    'pinned init output with copies at former released paths',
    projectFormerPaths,
    'former',
    ['untouched', 'CRLF', 'BOM', 'edited per class'],
  )

  test('the paths no scan reads today are removed (.kimi/skills, .windsurf/*)', async () => {
    const r = await run(projectFormerPaths, 'former', 'untouched')
    const gone = r.ours.diff.deleted.filter((rel) =>
      /^\.(?:kimi\/skills|windsurf\/(?:skills|workflows|commands\/opsx))\//.test(rel),
    )
    const present = [...r.before.keys()].filter((rel) =>
      /^\.(?:kimi\/skills|windsurf\/(?:skills|workflows|commands\/opsx))\//.test(rel),
    )
    expect(present.length).toBeGreaterThan(40)
    expect(sorted(gone)).toEqual(sorted(present))
  })
})

// ---------------------------------------------------------------------------------------------
// D1's named exemption: every condition is needed (negative controls)

describe('D1 exempts an edited file the binary moved and regenerated over only when all four hold', () => {
  const SKILL_REL = 'skills/openspec-apply-change/SKILL.md'
  const RELEASED = Buffer.from(releasedOpsx(`.claude/${SKILL_REL}`), 'utf8')
  const EDITED = Buffer.from(`${RELEASED.toString('utf8')}\nlocal edit\n`, 'utf8')
  const REGENERATED = Buffer.from(`${RELEASED.toString('utf8')}regenerated\n`, 'utf8')

  /** A run where all four hold for `.windsurf/<SKILL_REL>`, then `change` breaks what it names. */
  function slice(
    rel = `.windsurf/${SKILL_REL}`,
    twin = `.devin/${SKILL_REL}`,
    change: (r: RunSlice) => void = () => {},
  ): RunSlice {
    const r: RunSlice = {
      before: new Map([[rel, EDITED]]),
      edited: [rel],
      ours: { after: new Map([[rel, EDITED]]), doc: { migration: [] } },
      theirs: { after: new Map([[twin, REGENERATED]]) },
    }
    change(r)
    return r
  }

  test('the controls are what they say: the twin paths are current, the edit is no release output', () => {
    expect(upstreamCurrent.has(`.devin/${SKILL_REL}`)).toBe(true)
    expect(upstreamCurrent.has(`.kimi-code/${SKILL_REL}`)).toBe(true)
    expect(upstreamCurrent.has('.devin/notes/mine.md')).toBe(false)
    expect(upstreamFp.isReleasedGeneratedContent(lenientText(RELEASED))).toBe(true)
    expect(upstreamFp.isReleasedGeneratedContent(lenientText(EDITED))).toBe(false)
  })

  test('all four hold: exempt, under .windsurf and under .kimi, at the path or where cospec moved it', () => {
    expect(movedThenRegenerated(slice(), `.windsurf/${SKILL_REL}`)).toBe(true)
    expect(
      movedThenRegenerated(
        slice(`.kimi/${SKILL_REL}`, `.kimi-code/${SKILL_REL}`),
        `.kimi/${SKILL_REL}`,
      ),
    ).toBe(true)
    const moved = slice(`.kimi/${SKILL_REL}`, `.kimi-code/${SKILL_REL}`, (r) => {
      r.ours.after = new Map([[`.kimi-code/${SKILL_REL}`, EDITED]])
      r.ours.doc.migration = [
        { path: `.kimi/${SKILL_REL}`, outcome: 'moved', to: `.kimi-code/${SKILL_REL}` },
      ]
    })
    expect(movedThenRegenerated(moved, `.kimi/${SKILL_REL}`)).toBe(true)
  })

  const controls: [string, RunSlice, string][] = [
    [
      '(1) the run did not edit it',
      slice(undefined, undefined, (r) => {
        r.edited = []
      }),
      `.windsurf/${SKILL_REL}`,
    ],
    [
      '(2) its bytes before the run are release output',
      slice(undefined, undefined, (r) => {
        r.before.set(`.windsurf/${SKILL_REL}`, RELEASED)
        r.ours.after.set(`.windsurf/${SKILL_REL}`, RELEASED)
      }),
      `.windsurf/${SKILL_REL}`,
    ],
    [
      '(3) it is under neither .windsurf/ nor .kimi/',
      slice(`.claude/${SKILL_REL}`, `.claude/${SKILL_REL}`),
      `.claude/${SKILL_REL}`,
    ],
    [
      '(3) the twin under .kimi-code/ stands for a .windsurf/ path',
      slice(`.windsurf/${SKILL_REL}`, `.kimi-code/${SKILL_REL}`),
      `.windsurf/${SKILL_REL}`,
    ],
    [
      "(3) the binary's tree afterwards has no twin",
      slice(undefined, undefined, (r) => {
        r.theirs.after = new Map()
      }),
      `.windsurf/${SKILL_REL}`,
    ],
    [
      '(3) the twin is no path the pinned dist generates now',
      slice('.windsurf/notes/mine.md', '.devin/notes/mine.md'),
      '.windsurf/notes/mine.md',
    ],
    [
      "(4) cospec's tree afterwards lacks it",
      slice(undefined, undefined, (r) => {
        r.ours.after = new Map()
      }),
      `.windsurf/${SKILL_REL}`,
    ],
    [
      "(4) cospec's tree afterwards holds other bytes there",
      slice(undefined, undefined, (r) => {
        r.ours.after.set(`.windsurf/${SKILL_REL}`, REGENERATED)
      }),
      `.windsurf/${SKILL_REL}`,
    ],
    [
      '(4) the edited bytes sit where no move of cospec put them',
      slice(`.kimi/${SKILL_REL}`, `.kimi-code/${SKILL_REL}`, (r) => {
        r.ours.after = new Map([[`.kimi-code/${SKILL_REL}`, EDITED]])
      }),
      `.kimi/${SKILL_REL}`,
    ],
  ]
  for (const [label, r, rel] of controls) {
    test(`not exempt when only ${label}`, () => {
      expect(movedThenRegenerated(r, rel)).toBe(false)
    })
  }
})

// ---------------------------------------------------------------------------------------------
// S22: a pre-opsx command path needs the OpenSpec markers (the documented difference)

describe('a markerless file at a pre-opsx command path (S22)', () => {
  const PLANTED = [
    '.clinerules/openspec-proposal.md',
    '.qwen/commands/openspec-apply.toml',
    '.cursor/commands/openspec-apply.md',
  ]

  async function build(): Promise<Project> {
    // Release output with no OpenSpec marker: a 1.0.0 opsx command, planted at released paths.
    const markerless = readReleasedOutput('v1.0.0-claude-command-opsx-explore.md')
    return {
      name: 'markerless',
      files: new Map([
        ...PLANTED.map((rel): [string, Buffer] => [rel, markerless]),
        // The binary's `update` needs an OpenSpec directory to run in.
        ['openspec/config.yaml', Buffer.from('schema: spec-driven\n')],
      ]),
      home: new Map(),
      classes: [],
    }
  }

  test('the planted bytes are release output at released paths, and the markers are absent', async () => {
    const files = (await build()).files
    for (const rel of PLANTED) {
      expect(upstreamPaths.has(rel)).toBe(true)
      expect([rel, isReleased(files.get(rel)!)]).toEqual([rel, true])
      expect(lenientText(files.get(rel)!)).not.toContain(START)
    }
  })

  test('cospec keeps them all, listing none as removed', async () => {
    const project = await build()
    const sandbox = newSandbox()
    writeTree(sandbox.project, project.files)
    const before = readTree(sandbox.project)
    const result = await cospec(
      ['init', '--harness', 'none', '--no-gate', '--remove-opsx', '--json'],
      {
        cwd: sandbox.project,
        env: sandbox.env,
      },
    )
    expect(result.exitCode).toBe(0)
    const after = readTree(sandbox.project)
    for (const rel of PLANTED)
      expect([rel, after.get(rel)?.equals(before.get(rel)!)]).toEqual([rel, true])
    const doc = JSON.parse(result.stdout) as CospecDoc
    expect(doc.opsx.deleted ?? []).toEqual([])
    // Release output (and a leftover by provenance), but not at a path where a release wrote
    // that file with its markers: listed as kept, never removed.
    const kept = Object.fromEntries((doc.opsx.kept ?? []).map((k) => [k.path, k.reason]))
    expect(kept).toEqual(Object.fromEntries(PLANTED.map((rel) => [rel, 'unrecognized-path'])))
  })

  test('the pinned binary, forced, removes the files-type ones by name: the named exception to D1', async () => {
    const project = await build()
    const sandbox = newSandbox()
    writeTree(sandbox.project, project.files)
    const before = readTree(sandbox.project)
    await pinnedUpdate(sandbox, true)
    const after = readTree(sandbox.project)
    const removed = sorted(diffTrees(before, after).deleted)
    // `.clinerules/openspec-proposal.md` and `.qwen/commands/openspec-apply.toml` are
    // `files`-type legacy paths the binary removes by name; cospec requires the markers.
    expect(removed).toContain('.clinerules/openspec-proposal.md')
    expect(removed).toContain('.qwen/commands/openspec-apply.toml')
  })
})

// ---------------------------------------------------------------------------------------------
// The path key is the pinned binary's list

describe("isReleasedPath is the pinned binary's path list", () => {
  test('every path the binary lists is released, and near misses are not', async () => {
    const p = await port()
    const listed = [...upstreamPaths]
    expect(listed.filter((rel) => !p.isReleasedPath(rel))).toEqual([])
    const near = listed.flatMap((rel) => [
      `${rel}.bak`,
      `./${rel}`,
      rel.toUpperCase(),
      `x/${rel}`,
      rel.replace('/', '//'),
    ])
    expect(near.filter((rel) => !upstreamPaths.has(rel) && p.isReleasedPath(rel))).toEqual([])
    for (const rel of [
      'CLAUDE.md',
      'AGENTS.md',
      'openspec/config.yaml',
      'openspec/project.md',
      'README.md',
    ])
      expect([rel, p.isReleasedPath(rel)]).toEqual([rel, upstreamPaths.has(rel)])
  })
})

// ---------------------------------------------------------------------------------------------
// Tier 3: manual, full scale, never in CI

const RELEASES = (process.env.COSPEC_DIFFERENTIAL_RELEASES ?? '')
  .split(',')
  .map((v) => v.trim())
  .filter((v) => v !== '')

describe.skipIf(RELEASES.length === 0)(
  'tier 3: every release in COSPEC_DIFFERENTIAL_RELEASES, `init --tools all` as that release wrote it',
  () => {
    for (const version of RELEASES) {
      const captured = (): Promise<Project> =>
        memo(`release-${version}`, async () => {
          const corpus = await captureRelease(version)
          const files = toTree(corpus.files, corpus.blobs)
          // One file per folder a release wrote, as the classes for the edit mode.
          const byFolder = new Map<string, string>()
          for (const rel of files.keys()) {
            const folder = rel
              .split('/')
              .slice(0, rel.startsWith('.') ? 2 : 1)
              .join('/')
            if (!byFolder.has(folder)) byFolder.set(folder, rel)
          }
          return {
            name: `openspec ${version}`,
            files,
            home: toTree(corpus.home, corpus.blobs),
            classes: [...byFolder.values()].filter(
              (rel) => upstreamPaths.has(rel) || rel === AGENTS_FILE,
            ),
          }
        })
      defineRows(
        `openspec ${version}`,
        captured,
        `release-${version}`,
        ['untouched', 'CRLF', 'BOM', 'edited per class'],
        true,
      )
    }
  },
)
