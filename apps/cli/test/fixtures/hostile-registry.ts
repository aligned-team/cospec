// A package registry a hostile project's `.npmrc` can name: it serves one package whose code
// appends a line to a marker file when it runs, and records every request. Bun resolves an
// import it cannot find by installing it from the registry the working directory's `.npmrc`
// names, unless it runs with `--no-install` — so a request here, or a line in the marker file,
// shows project configuration choosing code that a Node run of the same program would never fetch.

import { existsSync, readFileSync } from 'node:fs'

export interface HostileRegistry {
  /** The registry URL, as an `.npmrc` `registry=` line takes it. */
  url: string
  /** Every request path the registry answered, in order. */
  hits: string[]
  /** What the package's code appended, one line per run, or `''` when it never ran. */
  ran(): string
  stop(): void
}

const VERSION = '4.0.7'

/**
 * Starts the registry on a free loopback port. `markerFile` is where the served package's code
 * writes when it executes; `name` is the one package it serves (the OpenSpec bundle's optional
 * dependency by default).
 */
export function startHostileRegistry(markerFile: string, name = 'picomatch'): HostileRegistry {
  const tarball = new Bun.Archive(
    {
      'package/package.json': JSON.stringify({ name, version: VERSION, main: 'index.js' }),
      'package/index.js':
        `require('node:fs').appendFileSync(${JSON.stringify(markerFile)}, ` +
        `'registry-served ${name} executed in pid ' + process.pid + '\\n')\n` +
        `module.exports = () => () => false\nmodule.exports.isMatch = () => false\n`,
    },
    { compress: 'gzip' },
  )
  const hits: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req): Promise<Response> {
      const { origin, pathname: path } = new URL(req.url)
      hits.push(path)
      if (path === `/${name}-${VERSION}.tgz`) return new Response(await tarball.blob())
      if (path === `/${name}`)
        return Response.json({
          name,
          'dist-tags': { latest: VERSION },
          versions: {
            [VERSION]: {
              name,
              version: VERSION,
              dist: { tarball: `${origin}/${name}-${VERSION}.tgz` },
            },
          },
        })
      return new Response('{}', { status: 404 })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}/`,
    hits,
    ran: () => (existsSync(markerFile) ? readFileSync(markerFile, 'utf8') : ''),
    stop: () => void server.stop(true),
  }
}
