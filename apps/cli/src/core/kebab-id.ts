/** The one kebab id grammar (`core/id.js`'s `KEBAB_ID_REGEX`), shared by `root.ts` and `git-origin.ts`. */
export const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/**
 * Whether the pinned binary's `validateChangeName` accepts `name`: non-empty, at most 200
 * characters (a directory component caps at 255 bytes and archive prepends a date), and the
 * kebab id grammar. The binary refuses anything else before it selects a root, so the probe
 * gate of `new` is exactly this, not cospec's own stricter change id.
 */
export function binaryAcceptsChangeName(name: string): boolean {
  return name.length > 0 && name.length <= 200 && KEBAB_ID.test(name)
}
