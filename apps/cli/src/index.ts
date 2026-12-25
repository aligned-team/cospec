// The executable's one entry. It is two programs: cospec, and, for the one spawn cospec marks,
// OpenSpec's CLI. Each is loaded on demand, so neither loads the other's code.
import { takeOpenspecCall } from './core/openspec-child.ts'

const call = takeOpenspecCall()
if (call === undefined) {
  await import('./main.ts')
} else {
  const { runOpenspecCall } = await import('./openspec-entry.ts')
  await runOpenspecCall(call)
}
