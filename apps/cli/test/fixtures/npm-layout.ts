// The launcher as an npm install lays it out: `@aligned-team/cospec` and the host's platform
// package under one `node_modules`.

import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { hostPlatform } from './compiled-binary.ts'
import { homeSandbox, REPO_ROOT } from './support.ts'

export interface NpmLayout {
  /** The directory that holds the `node_modules`, removed by `cleanupAll`. */
  readonly root: string
  /** Where the platform package's binary goes. The caller puts one there. */
  readonly binary: string
  /** The launcher under Node. */
  readonly cmd: string[]
}

export function npmLayout(): NpmLayout {
  const { root } = homeSandbox()
  const { dir, binName } = hostPlatform()
  const packages = join(root, 'node_modules/@aligned-team')
  const cli = join(REPO_ROOT, 'apps/cli')
  mkdirSync(join(packages, `cospec-${dir}`, 'bin'), { recursive: true })
  cpSync(join(cli, 'bin'), join(packages, 'cospec/bin'), { recursive: true })
  cpSync(join(cli, 'package.json'), join(packages, 'cospec/package.json'))
  cpSync(join(cli, 'npm', dir, 'package.json'), join(packages, `cospec-${dir}`, 'package.json'))
  const node = Bun.which('node')
  if (node === null) throw new Error('no node on PATH')
  return {
    root,
    binary: join(packages, `cospec-${dir}`, 'bin', binName),
    cmd: [node, join(packages, 'cospec/bin/cospec.js')],
  }
}
