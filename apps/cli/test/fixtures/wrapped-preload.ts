// Preloads a script into the wrapped binary of a source run. cospec passes its children neither
// `BUN_OPTIONS` nor `BUN_INSPECT_PRELOAD`, so a test preloads this file into cospec's own process
// (`cospec`'s `preloads`) and names the script in `WRAPPED_PRELOAD_ENV`: every spawn of the
// embedded copy then gets it after cospec's preloads.

/** This file, to preload into cospec's process. */
export const WRAPPED_PRELOAD = import.meta.path

/** The variable that names the script the wrapped binary preloads. */
export const WRAPPED_PRELOAD_ENV = 'COSPEC_TEST_WRAPPED_PRELOAD'

const script = process.env[WRAPPED_PRELOAD_ENV]
if (script !== undefined) {
  const spawn = Bun.spawn
  Bun.spawn = ((argv: string[], options?: Parameters<typeof spawn>[1]) => {
    if (!argv.some((arg) => arg.endsWith('openspec.js'))) return spawn(argv, options)
    let at = 1
    while (argv[at] === '--preload') at += 2
    return spawn([...argv.slice(0, at), '--preload', script, ...argv.slice(at)], options)
  }) as typeof Bun.spawn
}
