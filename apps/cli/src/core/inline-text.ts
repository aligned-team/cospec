// The pinned binary's `sanitizeInline` (`dist/core/references.js`,
// `@fission-ai/openspec` 1.17.0), ported: it keeps a string read from a project
// to one line of what cospec prints.

export function sanitizeInline(value: string, maxLength = 300): string {
  const flattened = value
    // oxlint-disable-next-line no-control-regex -- the binary's own class, verbatim
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u206f]+/g, ' ')
    .trim()
  return flattened.length > maxLength ? `${flattened.slice(0, maxLength)}…` : flattened
}
