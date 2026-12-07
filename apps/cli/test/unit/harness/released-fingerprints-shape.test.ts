// The vendored released-output table is well formed and its path universe has a safe shape (design
// S9). A table entry decides that a file is "unedited release output", and a path entry decides
// where one may be found, so a future upstream capture that adds a fingerprint of a trivial file
// (an empty or one-character file every project has) or a path outside the OpenSpec-written set
// (`.claude/settings.json`) fails the pin bump here and forces a review instead of widening what
// `--remove-opsx` may delete.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { generate } from '../../../src/commands/update.ts'
import { HARNESS_NAMES } from '../../../src/harness/adapters.ts'
import { DELIVERIES } from '../../../src/harness/delivery.ts'
import {
  classifyLeftovers,
  isLeftoverCandidate,
  isOpsxLeftover,
} from '../../../src/harness/leftover-classify.ts'
import {
  PINNED_SUPPLEMENT_FINGERPRINTS,
  PINNED_SUPPLEMENT_PATHS,
} from '../../../src/harness/released-fingerprints-pinned.ts'
import {
  RELEASED_GENERATED_FINGERPRINTS,
  RELEASED_GENERATED_PATHS,
} from '../../../src/harness/released-fingerprints.ts'
import {
  decodeGenerated,
  isReleasedContent,
  isReleasedPath,
} from '../../../src/harness/released-output.ts'
import { readWorkflowManifest } from '../../../src/harness/render.ts'

/** upstream's fingerprint: sha256 of the utf8 bytes, first sixteen hex digits. */
const fingerprint = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)

const SHARED_ROOT_MARKER = '.agents/skills/.openspec-target'
const SKILL = /^(?:[^/]+\/)+openspec-[a-z0-9-]+\/SKILL\.md$/
// An `opsx-<id>` / `openspec-<id>` command file, or `<id>` inside an `opsx/` or `openspec/`
// command directory, in any serializer a tool uses (markdown, toml, prompt).
const COMMAND =
  /^(?:[^/]+\/)+(?:(?:opsx|openspec)-[a-z-]+\.(?:md|toml|prompt|prompt\.md)|(?:opsx|openspec)\/[a-z-]+\.(?:md|toml|prompt))$/

describe('the vendored fingerprints are well formed', () => {
  for (const [name, list] of [
    ['table', RELEASED_GENERATED_FINGERPRINTS],
    ['supplement', PINNED_SUPPLEMENT_FINGERPRINTS],
  ] as const) {
    test(`the ${name}: sorted, unique, sixteen lowercase hex digits`, () => {
      expect(list.every((entry) => /^[0-9a-f]{16}$/.test(entry))).toBe(true)
      expect(list).toEqual([...list].toSorted())
      expect(new Set(list).size).toBe(list.length)
    })
  }

  test('no fingerprint of a trivial file is in the table or the supplement', () => {
    const known = new Set([...RELEASED_GENERATED_FINGERPRINTS, ...PINNED_SUPPLEMENT_FINGERPRINTS])
    for (const trivial of ['', '\n', ' ', '\n\n', '\r\n', '{}', '{}\n', '[]\n']) {
      expect(known.has(fingerprint(trivial))).toBe(false)
    }
  })
})

describe('the vendored paths are only where OpenSpec writes its own files', () => {
  for (const [name, list] of [
    ['table', RELEASED_GENERATED_PATHS],
    ['supplement', PINNED_SUPPLEMENT_PATHS],
  ] as const) {
    test(`the ${name}: sorted, unique, project-relative, forward-slashed`, () => {
      expect(list).toEqual([...list].toSorted())
      expect(new Set(list).size).toBe(list.length)
      for (const path of list) {
        expect(path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')).toBe(
          false,
        )
      }
    })

    test(`the ${name}: every path is an openspec skill, an opsx/openspec command or the marker`, () => {
      const stray = list.filter(
        (path) => path !== SHARED_ROOT_MARKER && !SKILL.test(path) && !COMMAND.test(path),
      )
      expect(stray).toEqual([])
    })
  }

  test('none is a root file or inside openspec/', () => {
    for (const path of RELEASED_GENERATED_PATHS) {
      expect(path.includes('/')).toBe(true)
      expect(path.startsWith('openspec/')).toBe(false)
    }
  })

  test('the marker is in the table, at the one shared skills root', () => {
    expect(RELEASED_GENERATED_PATHS).toContain(SHARED_ROOT_MARKER)
  })
})

// S10: cospec's own output is never a leftover, by the table alone. Every row writes every
// workflow under every delivery into a fresh project and home; no path it writes is a released
// path, no file it writes carries today's OpenSpec provenance, none but
// cospec's own shared-root marker is release output, and the classification, told nothing about
// what was written, finds nothing to list. The marker (`.agents/skills/.cospec-target`) holds a
// bare tool id, the bytes of the binary's own marker, so only the path key keeps it out: it is no
// released path and no candidate, and the test pins that.
const COSPEC_MARKER = '.agents/skills/.cospec-target'

describe("cospec's own output is never a leftover", () => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  const temps: string[] = []
  let cwd: string
  let home: string
  beforeEach(() => {
    cwd = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-own-output-')))
    home = realpathSync(mkdtempSync(join(tmpdir(), 'cospec-own-output-home-')))
    temps.push(cwd, home)
    process.env.HOME = home
    process.env.USERPROFILE = home
  })
  afterEach(() => {
    process.env.HOME = saved.HOME
    process.env.USERPROFILE = saved.USERPROFILE
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  for (const delivery of DELIVERIES) {
    test(`every row, every workflow, delivery ${delivery}`, () => {
      const workflows = new Set(readWorkflowManifest().workflows.map((w) => w.id))
      const result = generate(cwd, { harnesses: [...HARNESS_NAMES], delivery, workflows })
      expect(result.failed).toEqual([])
      const written = result.results.filter((r) => r.outcome !== 'removed')
      // Only a skills surface is home-scoped (Minimax).
      expect(written.some((r) => r.scope === 'home')).toBe(delivery !== 'commands')
      for (const r of written) {
        const abs = r.scope === 'home' ? r.path : join(cwd, r.path)
        const bytes = readFileSync(abs)
        const text = bytes.toString('utf8')
        expect({ path: r.path, releasedPath: isReleasedPath(r.path) }).toEqual({
          path: r.path,
          releasedPath: false,
        })
        const released = isReleasedContent(decodeGenerated(bytes) ?? '')
        if (r.path === COSPEC_MARKER) {
          expect(isLeftoverCandidate(r.path)).toBe(false)
          expect(text).toMatch(/^[a-z0-9-]+\n$/)
        } else {
          expect({ path: r.path, released }).toEqual({ path: r.path, released: false })
        }
        expect({ path: r.path, provenance: isOpsxLeftover(r.path, text) }).toEqual({
          path: r.path,
          provenance: false,
        })
      }
      const c = classifyLeftovers(cwd, {
        homeRows: [...HARNESS_NAMES],
        env: { CODEX_HOME: join(home, '.codex') },
      })
      expect(c).toEqual({ removable: [], kept: [], stopped: { project: false, home: false } })
    })
  }
})
