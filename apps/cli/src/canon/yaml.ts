import { readFileSync } from 'node:fs'

import { parse } from 'yaml'

import { canonFile } from './embedded.ts'

const parsed = new Map<string, unknown>()

/**
 * An embedded canon YAML file, parsed once per process: harness detection reads the workflow
 * manifest several times per tool row, and the embedded canon cannot change while cospec runs.
 * Every caller gets the same object, so it is frozen.
 */
export function canonYaml<T>(rel: string): T {
  let doc = parsed.get(rel)
  if (doc === undefined) {
    doc = deepFreeze(parse(readFileSync(canonFile(rel), 'utf8')))
    parsed.set(rel, doc)
  }
  return doc as T
}

function deepFreeze(value: unknown): unknown {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}
