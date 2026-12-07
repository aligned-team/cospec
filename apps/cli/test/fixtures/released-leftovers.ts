// Real OpenSpec release bytes for the tests that plant "a leftover" an OpenSpec release wrote, so
// the file passes whatever proves a leftover unedited, and for the tests that plant an edit of one
// (`edited`). Every byte comes from a real release, never from a hand-written lookalike:
//
// - `releasedOpsx`: the pinned binary's own `init` output under its `core` profile, kept as the
//   `vanilla-openspec` fixture's `.claude/` and `.agents/` trees (`--tools claude,codex`; the
//   fixture's `openspec/` tree is a cospec change and not release output) and as `released-opsx`
//   (`--tools opencode,github-copilot`, the two files needed). Skills, `/opsx:*` commands and the
//   shared-root `.openspec-target` marker.
// - `releasedCodexPrompt`: upstream's own v1.0.0 Codex prompt (`released-output/`), the one prompt
//   a release wrote that is committed.
// - `corpusFile`: a file of the real 0.23.0 `init --tools all` tree (`released-corpus/`): every
//   pre-opsx legacy command, the root config block, `openspec/AGENTS.md`.
//
// A caller that needs an edit appends to or rewrites what these return; an edit of release bytes
// is not release bytes, which is the whole point of `edited`.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * A project file of the pinned binary's output, e.g. `.claude/skills/openspec-explore/SKILL.md`:
 * from the `vanilla-openspec` tree (Claude and Codex), else `released-opsx` (OpenCode, Copilot).
 */
export function releasedOpsx(rel: string): string {
  for (const tree of ['vanilla-openspec', 'released-opsx']) {
    const path = join(import.meta.dir, tree, rel)
    if (existsSync(path)) return readFileSync(path, 'utf8')
  }
  throw new Error(`released-leftovers: no ${rel} in the pinned output fixtures`)
}

/**
 * Every project path {@link releasedOpsx} answers for: the `vanilla-openspec` fixture's `.claude/`
 * and `.agents/` files (the shared-root marker included) and the two `released-opsx` files, sorted.
 */
export function releasedOpsxFiles(): string[] {
  const out: string[] = []
  const walk = (root: string, abs: string): void => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const child = join(abs, entry.name)
      if (entry.isDirectory()) walk(root, child)
      else if (entry.isFile() && entry.name !== 'SOURCE.md') out.push(relative(root, child))
    }
  }
  for (const [tree, tops] of [
    ['vanilla-openspec', ['.claude', '.agents']],
    ['released-opsx', ['.opencode', '.github']],
  ] as const) {
    const root = join(import.meta.dir, tree)
    for (const top of tops) walk(root, join(root, top))
  }
  return out.map((p) => p.split('\\').join('/')).toSorted()
}

/**
 * A release's skill as an older or newer release wrote it: the `generatedBy` stamp is the one line
 * releases differ in, and the one thing the "unedited" comparison ignores, so the result is still
 * that release's output. For the tests that must hold whatever version stamped the file.
 */
export function stampedAs(skill: string, version: string): string {
  const stamped = skill.replace(/^(\s*generatedBy:\s*)"[^"\n]*"/m, `$1"${version}"`)
  if (stamped === skill && !skill.includes(`generatedBy: "${version}"`)) {
    throw new Error('released-leftovers: no generatedBy stamp to replace')
  }
  return stamped
}

/** Upstream's v1.0.0 Codex prompt (`opsx-new`), byte for byte. */
export function releasedCodexPrompt(): string {
  return readFileSync(
    join(import.meta.dir, 'released-output/v1.0.0-codex-prompt-opsx-new.md'),
    'utf8',
  )
}

interface Corpus {
  files: Record<string, string>
  home: Record<string, string>
  blobs: Record<string, string>
}

let corpus: Corpus | undefined

function corpusBlob(tree: 'files' | 'home', rel: string): string | undefined {
  corpus ??= JSON.parse(
    readFileSync(join(import.meta.dir, 'released-corpus/v0.23.0.json'), 'utf8'),
  ) as Corpus
  const id = corpus[tree][rel]
  return id === undefined ? undefined : corpus.blobs[id]
}

/** A project file of the real 0.23.0 tree, e.g. `.claude/commands/openspec/apply.md`. */
export function corpusFile(rel: string): string {
  const text = corpusBlob('files', rel)
  if (text === undefined) throw new Error(`released-leftovers: no ${rel} in the 0.23.0 corpus`)
  return text
}

/** Every project path of the real 0.23.0 tree, sorted. */
export function corpusFiles(): string[] {
  corpusBlob('files', '')
  return Object.keys(corpus!.files).toSorted()
}

/** The same, or `undefined` when the 0.23.0 tree holds no such file. */
export const tryCorpusFile = (rel: string): string | undefined => corpusBlob('files', rel)

/** A file of the 0.23.0 throwaway HOME, e.g. `.codex/prompts/openspec-apply.md`. */
export function corpusHomeFile(rel: string): string {
  const text = corpusBlob('home', rel)
  if (text === undefined) throw new Error(`released-leftovers: no ${rel} in the 0.23.0 HOME`)
  return text
}

/**
 * The OpenSpec block 0.23.0 wrote into a root config file, markers included and without a trailing
 * newline: the span the binary's own `removeMarkerBlock` cuts.
 */
export function releasedBlock(): string {
  const text = corpusFile('CLAUDE.md')
  const end = '<!-- OPENSPEC:END -->'
  return text.slice(0, text.indexOf(end) + end.length)
}
