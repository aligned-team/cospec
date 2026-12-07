// A `:::` container in apps/docs closes only at a line that holds nothing but `:::`. The Markdown
// formatter (`proseWrap = "always"`) does not know containers: wherever a marker is not set apart
// by blank lines it re-flows the opener, the body and the closer into one paragraph, so the
// closer ends up glued to a text line and never closes, and the body's first sentence becomes the
// title. This test holds the shape the formatter leaves alone: an opener carries only its type
// and an optional title and is followed by a blank line, a closer is exactly `:::` on a line of
// its own, and every container that opens closes.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { containerProblems } from '../../fixtures/docs-containers.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
const DOCS = join(ROOT, 'apps/docs')

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (['node_modules', 'dist', 'cache', '.vitepress'].includes(name)) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return pages(path)
    return name.endsWith('.md') ? [path] : []
  })
}

describe('every container under apps/docs is shaped so the formatter leaves it closed', () => {
  const all = pages(DOCS)

  test('there are pages to check', () => {
    expect(all.length).toBeGreaterThan(10)
  })

  test.each(all.map((page) => relative(DOCS, page)))('%s', (page) => {
    expect(containerProblems(readFileSync(join(DOCS, page), 'utf8'))).toEqual([])
  })
})

describe('the checker fails on the shapes the formatter produced', () => {
  test('a closer glued to the last body line', () => {
    const source = '::: tip Diagnostics\n\nA body line. :::\n\nNext.\n'
    expect(containerProblems(source)).toContain('line 3: `:::` after other text')
    expect(containerProblems(source)).toContain('line 1: opener never closes')
  })

  test('a body pulled up onto the opener and the closer glued to it', () => {
    const source =
      '::: tip Nothing to hand-verify Because `archive` checks the filesystem itself\n' +
      'rather than trusting a clean exit code, a run means the move happened. :::\n'
    const found = containerProblems(source)
    expect(found).toContain('line 1: a blank line must come after the marker')
    expect(found).toContain('line 1: opener never closes')
    expect(found.some((problem) => problem.startsWith('line 2:'))).toBe(true)
  })

  test('a one-line opener whose title is a sentence', () => {
    const source = '::: tip `--allow-soft` only waives soft blockers.\n\nBody.\n\n:::\n'
    expect(containerProblems(source)).toEqual([
      'line 1: opener title ends like a sentence, which is body text',
    ])
  })

  test('a closer that follows text with no blank line', () => {
    const source = '::: warning Why\n\nBody text here.\n:::\n'
    expect(containerProblems(source)).toEqual(['line 4: a blank line must come before the marker'])
  })

  test('a closer with a shorter colon run than the innermost opener', () => {
    const source = ':::: details O\n\n::: tip I\n\nBody.\n\n::::\n\n:::\n'
    expect(containerProblems(source)).toEqual([
      'line 1: opener never closes',
      'line 9: closer shorter than its opener',
    ])
  })

  test('an opener whose title runs on into body text', () => {
    const long =
      '::: tip Because archive checks the filesystem itself rather than trusting a clean exit code\n\nBody.\n\n:::\n'
    expect(containerProblems(long)).toEqual([
      'line 1: opener title ends like a sentence, which is body text',
    ])
    const stop = '::: tip Title. The body starts here\n\nBody.\n\n:::\n'
    expect(containerProblems(stop)).toEqual([
      'line 1: opener title ends like a sentence, which is body text',
    ])
  })

  test('a closer with no opener', () => {
    expect(containerProblems('Text.\n\n:::\n')).toEqual(['line 3: closer with no opener'])
  })
})

describe('the checker accepts the shapes it must', () => {
  test('a container with a title, an untitled one and an indented one inside a list', () => {
    const source = [
      '::: tip Title',
      '',
      'Body.',
      '',
      ':::',
      '',
      '::: warning',
      '',
      'Body.',
      '',
      ':::',
      '',
      '- item',
      '',
      '  ::: tip Nested in a list',
      '',
      '  Body.',
      '',
      '  :::',
      '',
    ].join('\n')
    expect(containerProblems(source)).toEqual([])
  })

  test('a container inside a container', () => {
    const source = '::: details Outer\n\n:::: tip Inner\n\nBody.\n\n::::\n\n:::\n'
    expect(containerProblems(source)).toEqual([])
  })

  test('a short title that ends in a question mark', () => {
    expect(containerProblems('::: tip Why not?\n\nBody.\n\n:::\n')).toEqual([])
  })

  test('a longer closer ends a shorter opener', () => {
    expect(containerProblems('::: tip T\n\nBody.\n\n::::\n')).toEqual([])
  })

  test('markers inside a fenced code block are code', () => {
    const source = '```md\n::: tip Title Body. :::\n```\n\n````md\n```\n::: tip\n```\n````\n'
    expect(containerProblems(source)).toEqual([])
  })
})
