// The container-shape checker behind test/unit/docs/admonition-containers.test.ts: see that file.

function colonRun(text: string): number {
  let n = 0
  while (text[n] === ':') n += 1
  return n
}

function isTypeWord(word: string): boolean {
  if (word === '') return false
  for (const char of word) {
    const ok = (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') || char === '-'
    if (!ok) return false
  }
  return true
}

const MAX_TITLE_WORDS = 12

/**
 * A title is a short phrase: no sentence break inside it, no trailing `.`, `!` or `:`, and at most
 * MAX_TITLE_WORDS words. A short title may end in `?`. A body sentence pulled up with no full stop
 * and few words cannot be told from a title, so this catches only the decidable cases.
 */
function titleRunsOn(title: string): boolean {
  if (title === '') return false
  if ('.!:'.includes(title.slice(-1))) return true
  if (['. ', '! ', '? '].some((stop) => title.includes(stop))) return true
  return title.split(' ').length > MAX_TITLE_WORDS
}

/** A fence marker line: the fence character, its run length, and what follows the run. */
function fenceOf(trimmed: string): { char: string; length: number; rest: string } | null {
  const char = trimmed[0]
  if (char !== '`' && char !== '~') return null
  let length = 0
  while (trimmed[length] === char) length += 1
  if (length < 3) return null
  return { char, length, rest: trimmed.slice(length) }
}

/** Every way `source` breaks the container shape, one message per defect, in line order. */
export function containerProblems(source: string): string[] {
  const lines = source.split('\n')
  const problems: string[] = []
  const open: { at: number; run: number }[] = []
  const blank = (index: number): boolean => {
    const line = lines[index]
    return line === undefined || line.trim() === ''
  }
  const isMarker = (index: number): boolean => (lines[index] ?? '').trim().startsWith(':::')
  let fence: { char: string; length: number } | null = null

  for (const [index, line] of lines.entries()) {
    const at = index + 1
    const trimmed = line.trim()
    const marker = fenceOf(trimmed)
    if (fence !== null) {
      if (
        marker?.char === fence.char &&
        marker.length >= fence.length &&
        marker.rest.trim() === ''
      ) {
        fence = null
      }
      continue
    }
    if (marker !== null && !(marker.char === '`' && marker.rest.includes('`'))) {
      fence = { char: marker.char, length: marker.length }
      continue
    }

    const run = colonRun(trimmed)
    if (run < 3) {
      if (trimmed.includes(':::')) problems.push(`line ${at}: \`:::\` after other text`)
      continue
    }
    const rest = trimmed.slice(run).trim()
    const spaced = (): void => {
      if (!blank(index - 1) && !isMarker(index - 1)) {
        problems.push(`line ${at}: a blank line must come before the marker`)
      }
      if (!blank(index + 1) && !isMarker(index + 1)) {
        problems.push(`line ${at}: a blank line must come after the marker`)
      }
    }

    if (rest === '') {
      // As markdown-it-container reads it, a closer ends the innermost opener only when its colon
      // run is at least as long as that opener's.
      const inner = open[open.length - 1]
      if (inner === undefined) problems.push(`line ${at}: closer with no opener`)
      else if (run < inner.run) problems.push(`line ${at}: closer shorter than its opener`)
      else open.pop()
      spaced()
      continue
    }
    if (rest.includes(':::')) {
      problems.push(`line ${at}: closer on the same line as other text`)
      continue
    }
    const space = rest.indexOf(' ')
    const type = space === -1 ? rest : rest.slice(0, space)
    const title = space === -1 ? '' : rest.slice(space + 1).trim()
    if (!isTypeWord(type)) problems.push(`line ${at}: opener type \`${type}\` is not a word`)
    if (titleRunsOn(title)) {
      problems.push(`line ${at}: opener title ends like a sentence, which is body text`)
    }
    open.push({ at, run })
    spaced()
  }
  for (const { at } of open) problems.push(`line ${at}: opener never closes`)
  return problems.toSorted(
    (a, b) => Number.parseInt(a.slice(5), 10) - Number.parseInt(b.slice(5), 10),
  )
}
