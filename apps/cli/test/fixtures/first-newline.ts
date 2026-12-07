// A mutation of exactly one place; a bare `.replace('\n', …)` reads as an incomplete escape.
export function replaceFirstNewline(text: string, replacement: string): string {
  const index = text.indexOf('\n')
  return index === -1 ? text : `${text.slice(0, index)}${replacement}${text.slice(index + 1)}`
}
