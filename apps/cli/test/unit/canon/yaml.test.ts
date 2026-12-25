import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { parse } from 'yaml'

import { canonFile } from '../../../src/canon/embedded.ts'
import { canonYaml } from '../../../src/canon/yaml.ts'
import { composeType, COSPEC_TYPES } from '../../../src/core/schema-compose.ts'
import { readWorkflowManifest } from '../../../src/harness/render.ts'

const MANIFEST = 'workflows/harness.yaml'

describe('canonYaml', () => {
  test('answers what a fresh parse of the file answers', () => {
    expect(canonYaml<unknown>(MANIFEST)).toEqual(
      parse(readFileSync(canonFile(MANIFEST), 'utf8')) as unknown,
    )
  })

  // Harness detection reads the manifest several times per tool row, so a second parse is a
  // second and more of CPU per `init`, `update` and `doctor`.
  test('parses a file once: the manifest reader answers the same document every time', () => {
    expect(readWorkflowManifest()).toBe(readWorkflowManifest())
    expect(readWorkflowManifest()).toBe(canonYaml(MANIFEST))
  })

  test('is frozen all the way down, so no caller can change what the next one reads', () => {
    const manifest = readWorkflowManifest()
    expect(() => manifest.workflows.pop()).toThrow(TypeError)
    expect(() => {
      manifest.workflows[0]!.id = 'changed'
    }).toThrow(TypeError)
  })

  test('refuses a file the embedded registry does not hold', () => {
    expect(() => canonYaml('types/none.yaml')).toThrow('canon file not registered')
  })

  test('composing a type twice from the shared documents gives the same output', () => {
    for (const type of COSPEC_TYPES) expect(composeType(type)).toEqual(composeType(type))
  })
})
