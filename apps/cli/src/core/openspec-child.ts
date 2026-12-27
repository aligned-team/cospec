// The marker of the one spawn that runs the executable's second program, OpenSpec's CLI. `index.ts`
// reads it before anything else loads, so this module imports nothing.

/** The first argument of that spawn. */
export const OPENSPEC_ENTRY = '__openspec'

/** The variable that carries the `OpenspecCall`, as JSON. */
export const OPENSPEC_CALL_ENV = 'COSPEC_OPENSPEC_CALL'

/** Where Bun keeps the transpiled copies of the files it runs; `0` turns that cache off. */
export const TRANSPILER_CACHE_ENV = 'BUN_RUNTIME_TRANSPILER_CACHE_PATH'

export interface OpenspecCall {
  /** The pid of the cospec that spawns. */
  parent: number
  /** Whether OpenSpec may prompt in this run. */
  prompts: boolean
  /**
   * Set when nobody relays what this run prints, so it spells its own stderr remedies through
   * cospec (`spellConsole`).
   */
  spelled?: boolean
  /**
   * Where the schema files may be written. Both are absolute: the run may have another working
   * directory than the cospec that resolved them.
   */
  places: { cache: string; temp: string }
  /**
   * Set by a run from source, which starts this one with `TRANSPILER_CACHE_ENV` off: what the
   * variable held before, or null.
   */
  transpilerCache?: string | null
}

/** What of a process the call is read from. */
export interface OpenspecProcess {
  argv: string[]
  env: Record<string, string | undefined>
  ppid: number
}

function parseCall(marker: string): OpenspecCall | null {
  try {
    return JSON.parse(marker) as OpenspecCall | null
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

/**
 * The call `self` was started for, or undefined when it is a cospec run. The variable is removed
 * first, whatever it holds, so no program OpenSpec starts inherits it. A call is honoured only
 * with `OPENSPEC_ENTRY` as the first argument and the parent the marker names; the argument is then
 * removed, leaving OpenSpec `[runtime, script, ...args]`, and `TRANSPILER_CACHE_ENV` is given
 * back.
 */
export function takeOpenspecCall(self: OpenspecProcess = process): OpenspecCall | undefined {
  const marker = self.env[OPENSPEC_CALL_ENV]
  delete self.env[OPENSPEC_CALL_ENV]
  if (self.argv[2] !== OPENSPEC_ENTRY || marker === undefined) return undefined
  const call = parseCall(marker)
  if (call?.parent !== self.ppid) return undefined
  self.argv.splice(2, 1)
  if (call.transpilerCache === null) delete self.env[TRANSPILER_CACHE_ENV]
  else if (call.transpilerCache !== undefined) self.env[TRANSPILER_CACHE_ENV] = call.transpilerCache
  return call
}
