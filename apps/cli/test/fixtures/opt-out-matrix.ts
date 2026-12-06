// The inputs every opt-out switch is tested over (`NO_UPDATE_CHECK`, `NO_AUTO_CONFIG`,
// `NO_COMPLETIONS`): both prefixes, alone and together, across a spread of values. The expected
// outcome of each cell is a literal list of the values a spelling turns the switch on for, so the
// table states each rule instead of restating the reader, and a consumer that keeps its own
// comparison disagrees with it on some cell.
//
// - `OPENSPEC_<NAME>` is what the pinned OpenSpec 1.17.0 binary does with that value (its dist:
//   `version-check.js` `!== undefined`; `completion-tip.js`, `bash-installer.js` and
//   `zsh-installer.js` `=== '1'`). The integration test runs the binary over the same values.
// - `COSPEC_<NAME>` is cospec's own rule: set, non-empty and not `0`.

export const OPT_OUT_NAMES = ['NO_UPDATE_CHECK', 'NO_AUTO_CONFIG', 'NO_COMPLETIONS'] as const
export type OptOutName = (typeof OPT_OUT_NAMES)[number]

export const VALUES: readonly (string | undefined)[] = [
  undefined,
  '',
  '0',
  '1',
  '2',
  'true',
  'false',
  'yes',
  ' 1',
]

/** The values the `OPENSPEC_<name>` spelling turns the switch on for, per the 1.17.0 binary. */
export const OPENSPEC_ON: Readonly<Record<OptOutName, readonly (string | undefined)[]>> = {
  // Any defined value, `0` and the empty string included.
  NO_UPDATE_CHECK: ['', '0', '1', '2', 'true', 'false', 'yes', ' 1'],
  // Exactly `1`.
  NO_AUTO_CONFIG: ['1'],
  NO_COMPLETIONS: ['1'],
}

/** The values the `COSPEC_<name>` spelling turns the switch on for: set, non-empty, not `0`. */
export const COSPEC_ON: readonly (string | undefined)[] = ['1', '2', 'true', 'false', 'yes', ' 1']

export interface OptOutCase {
  label: string
  env: Record<string, string | undefined>
  on: boolean
}

/** Every one-prefix and two-prefix environment for `name`, with whether the switch is on. */
export function optOutCases(name: OptOutName): OptOutCase[] {
  const cases: OptOutCase[] = []
  for (const value of VALUES) {
    cases.push({
      label: `COSPEC_${name}=${JSON.stringify(value)}`,
      env: { [`COSPEC_${name}`]: value },
      on: COSPEC_ON.includes(value),
    })
    cases.push({
      label: `OPENSPEC_${name}=${JSON.stringify(value)}`,
      env: { [`OPENSPEC_${name}`]: value },
      on: OPENSPEC_ON[name].includes(value),
    })
  }
  for (const cospec of VALUES) {
    for (const openspec of VALUES) {
      cases.push({
        label: `COSPEC_${name}=${JSON.stringify(cospec)} OPENSPEC_${name}=${JSON.stringify(openspec)}`,
        env: { [`COSPEC_${name}`]: cospec, [`OPENSPEC_${name}`]: openspec },
        on: COSPEC_ON.includes(cospec) || OPENSPEC_ON[name].includes(openspec),
      })
    }
  }
  return cases
}
