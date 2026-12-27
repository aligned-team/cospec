// The executable's second program (`index.ts`): OpenSpec's CLI, and of cospec only what prepares
// its run. OpenSpec prints, prompts and exits by itself.
//
// No static import here may reach `node:fs`: the directory listings are ordered before anything
// links it (`core/readdir-preload.ts`).

import type { OpenspecCall } from './core/openspec-child.ts'
import { orderNodeListings } from './core/readdir-preload.ts'

export async function runOpenspecCall({ prompts, spelled, places }: OpenspecCall): Promise<void> {
  await orderNodeListings()
  if (prompts) (await import('./core/handover-preload.ts')).answerClosedInput()
  if (spelled) (await import('./core/handover-preload.ts')).spellConsole()
  const { runCli, setPackageSchemasDir } = await import('./vendor/openspec.bundle.js')
  const { schemasDirResolver } = await import('./core/openspec-embedded.ts')
  const { PINNED_OPENSPEC_VERSION } = await import('./core/openspec.ts')
  setPackageSchemasDir(schemasDirResolver(PINNED_OPENSPEC_VERSION, places))
  runCli()
}
