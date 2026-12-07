// The vendored released-output table and the pinned supplement name the openspec release they were
// produced for (design T5). A pin bump changes `PINNED_OPENSPEC_VERSION` first, so these fail until
// `mise run vendor:openspec` has regenerated the table and the coverage test has re-taken the
// supplement; the contract drift test then proves the content against the pinned dist.

import { describe, expect, test } from 'bun:test'

import { PINNED_OPENSPEC_VERSION } from '../../../src/core/openspec.ts'
import {
  PINNED_SUPPLEMENT_FINGERPRINTS,
  PINNED_SUPPLEMENT_PATHS,
  PINNED_SUPPLEMENT_RELEASE,
} from '../../../src/harness/released-fingerprints-pinned.ts'
import {
  RELEASED_GENERATED_FINGERPRINTS,
  RELEASED_GENERATED_PATHS,
  RELEASED_TABLE_FIRST_RELEASE,
  RELEASED_TABLE_PIN,
} from '../../../src/harness/released-fingerprints.ts'

describe('the released-output table is for the pinned openspec', () => {
  test('the vendored table names the pin it was generated from', () => {
    expect(RELEASED_TABLE_PIN).toBe(PINNED_OPENSPEC_VERSION)
  })

  test('the pinned supplement names the pin it was captured at', () => {
    expect(PINNED_SUPPLEMENT_RELEASE).toBe(PINNED_OPENSPEC_VERSION)
  })

  test('the first release the table covers is 0.12.0', () => {
    expect(RELEASED_TABLE_FIRST_RELEASE).toBe('0.12.0')
  })

  test('the table is not empty and the supplement is a list', () => {
    expect(RELEASED_GENERATED_FINGERPRINTS.length).toBeGreaterThan(2000)
    expect(RELEASED_GENERATED_PATHS.length).toBeGreaterThan(1000)
    expect(Array.isArray(PINNED_SUPPLEMENT_FINGERPRINTS)).toBe(true)
    expect(Array.isArray(PINNED_SUPPLEMENT_PATHS)).toBe(true)
  })
})
