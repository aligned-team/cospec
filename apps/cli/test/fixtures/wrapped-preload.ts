// Preloads a script into the OpenSpec run of a source run. cospec passes its children neither
// `BUN_OPTIONS` nor `BUN_INSPECT_PRELOAD`, so a test preloads this file into cospec's own process
// (`cospec`'s `preloads`) and names the script in `WRAPPED_PRELOAD_ENV`: every OpenSpec run then
// preloads it. The script runs before the run orders its directory listings, so it must load
// `node:fs` through `require`: a static import of it ends the run.

import { OPENSPEC_ENTRY } from '../../src/core/openspec-child.ts'

/** This file, to preload into cospec's process. */
export const WRAPPED_PRELOAD = import.meta.path

/** The variable that names the script the OpenSpec run preloads. */
export const WRAPPED_PRELOAD_ENV = 'COSPEC_TEST_WRAPPED_PRELOAD'

const script = process.env[WRAPPED_PRELOAD_ENV]
if (script !== undefined) {
  const spawn = Bun.spawn
  Bun.spawn = ((argv: string[], options?: Parameters<typeof spawn>[1]) => {
    const word = argv.indexOf(OPENSPEC_ENTRY)
    if (word === -1) return spawn(argv, options)
    // Before the entry's path, among Bun's own arguments.
    const at = word - 1
    return spawn([...argv.slice(0, at), '--preload', script, ...argv.slice(at)], options)
  }) as typeof Bun.spawn
}
