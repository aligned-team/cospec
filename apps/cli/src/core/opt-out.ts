// The one reader of the three opt-out switches: `NO_UPDATE_CHECK`, `NO_AUTO_CONFIG` and
// `NO_COMPLETIONS`, each accepted as `COSPEC_<NAME>` and `OPENSPEC_<NAME>`. Either spelling being
// on turns the switch on, so a value under one prefix never overrides the other.
//
// The two spellings follow different rules, on purpose:
//
// - `OPENSPEC_<NAME>` has exactly the effect the pinned OpenSpec binary gives that value, so an
//   environment a user already has for OpenSpec behaves unchanged under cospec:
//   `NO_UPDATE_CHECK` is on for any defined value (`0` and the empty string included,
//   `version-check.js`), `NO_AUTO_CONFIG` and `NO_COMPLETIONS` only for exactly `1`
//   (`bash-installer.js`, `zsh-installer.js`, `completion-tip.js`). The unit test reads each rule
//   out of the pinned dist, and the integration test runs the binary on the same values. One
//   deliberate superset: `OPENSPEC_NO_AUTO_CONFIG=1` also stops cospec editing a PowerShell
//   profile, which the binary's PowerShell installer does not check (cospec did so before this
//   reader existed, so it keeps that protection).
// - `COSPEC_<NAME>` is cospec's own rule for all three: on when set, non-empty and not `0` (no
//   trimming, no value list). It is `COSPEC_NO_UPDATE_CHECK`'s rule from before this reader
//   existed, so no value that turned a switch on then turns it off now.

type Env = Readonly<Record<string, string | undefined>>

export type OptOutName = 'NO_UPDATE_CHECK' | 'NO_AUTO_CONFIG' | 'NO_COMPLETIONS'

const cospecRule = (value: string | undefined): boolean =>
  value !== undefined && value !== '' && value !== '0'

const OPENSPEC_RULES: Readonly<Record<OptOutName, (value: string | undefined) => boolean>> = {
  NO_UPDATE_CHECK: (value) => value !== undefined,
  NO_AUTO_CONFIG: (value) => value === '1',
  NO_COMPLETIONS: (value) => value === '1',
}

/** Whether `name` is switched on in `env`, under either prefix. Never reads `process.env`. */
export function optOut(env: Env, name: OptOutName): boolean {
  if (cospecRule(env[`COSPEC_${name}`])) return true
  return OPENSPEC_RULES[name](env[`OPENSPEC_${name}`])
}
