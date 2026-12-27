/**
 * Whether cospec colours the text it writes to `stream`: never under `--no-color`, a non-empty
 * `NO_COLOR`, or a stream that is no terminal. The one colour rule: pass the stream the text goes to.
 */
export function colorEnabled(
  noColor: boolean,
  stream: { isTTY?: boolean },
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (noColor) return false
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false
  return stream.isTTY === true
}
