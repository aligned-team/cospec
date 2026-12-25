// Preloaded ahead of the installed OpenSpec package (`--preload`), so a test run of it under Bun
// lists directories in the order cospec's OpenSpec run does (`core/readdir-preload.ts`). It runs
// before the package's first `node:fs` import.

import { orderListings } from '../../src/core/readdir-preload.ts'

orderListings(require('node:fs'), require('node:fs/promises'))
