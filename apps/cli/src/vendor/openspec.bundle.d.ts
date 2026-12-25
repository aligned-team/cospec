// The exports of the vendored bundle beside this file (`mise run vendor:openspec`), which is not
// type-checked. `bun` runs it as it is.

/** Runs OpenSpec's CLI on `argv`, `process.argv` by default. */
export function runCli(argv?: string[]): void

/** Where the built-in `schemas/` are: asked each time the CLI needs them. */
export function setPackageSchemasDir(resolveDir: () => string): void
