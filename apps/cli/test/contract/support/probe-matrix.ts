// The probe matrix of change `store-suggestion` (design D12): every command path of the
// command table, hidden rows and aliases included, in a VALID argv and in each kind of
// INVALID argv that applies to it. A cell pairs the cospec argv with the argv of its twin in
// the pinned 1.17.0 binary, because the binary is the oracle for whether the origin probe
// (`git remote get-url origin`) runs: `store-suggestion-probe.test.ts` counts the calls a
// logging `git` receives from each side, in a directory with no root and stores registered.
//
// `{dir}` is the cell's own working directory and `{id}` a store id unique to the cell, so
// no two cells share a registry entry. A cell with no twin (`binary: null`) states the
// count cospec owes and why in `rule`.

import { COMMAND_TABLE } from '../../../src/core/command-table.ts'

export type CellKind = 'valid' | 'missing' | 'unknown-option' | 'bad-value' | 'too-many'

export interface ProbeCell {
  /** The command path as the table spells it (`store setup`, `new change`, `__complete`). */
  path: string
  kind: CellKind
  /** cospec's argv, after the program name. */
  cospec: readonly string[]
  /** The binary's argv for the same request; null when the binary has no twin. */
  binary: readonly string[] | null
  /** Set with `binary: null`: the number of probes cospec makes. */
  owes?: number
  /** Why the count is what it is, for a cell with no twin. */
  rule?: string
  /**
   * Set when the binary has a twin and cospec's count differs on purpose: the number cospec
   * makes, and why equalizing it would change which refusal a user sees. The binary's count
   * is still measured, never assumed.
   */
  unresolved?: { cospec: number; why: string }
  /** Variables set over the sandbox's for both runs of the cell. */
  env?: Readonly<Record<string, string>>
}

/** A proxy nothing listens on, so a download fails at once with no network involved. */
const NO_NETWORK = {
  HTTPS_PROXY: 'http://127.0.0.1:1',
  https_proxy: 'http://127.0.0.1:1',
  ALL_PROXY: 'http://127.0.0.1:1',
  NO_PROXY: '',
  no_proxy: '',
}

const GRAMMAR =
  "cospec's own grammar refuses the argv before any root is selected, so no root failure is printed and there is nothing to suggest"
const NEEDS_ROOT =
  'cospec-only command that selects a root: it prints the root failure, so it probes as the binary does for the commands that select one'

type Spec = {
  kind: CellKind
  cospec: readonly string[]
  /** `same` reuses the cospec argv for the binary; `null` has no twin. */
  binary?: readonly string[] | 'same' | null
  owes?: number
  rule?: string
  unresolved?: { cospec: number; why: string }
  env?: Readonly<Record<string, string>>
}

function cells(path: string, specs: readonly Spec[]): ProbeCell[] {
  return specs.map((spec): ProbeCell => {
    const binary = spec.binary === undefined || spec.binary === 'same' ? spec.cospec : spec.binary
    return {
      path,
      kind: spec.kind,
      cospec: spec.cospec,
      binary,
      ...(binary === null ? { owes: spec.owes ?? 0, rule: spec.rule ?? GRAMMAR } : {}),
      ...(spec.unresolved === undefined ? {} : { unresolved: spec.unresolved }),
      ...(spec.env === undefined ? {} : { env: spec.env }),
    }
  })
}

const BAD = 'Bad_Slug'
/** The binary's name cap is 200 characters: one past it is refused before a root is selected. */
export const LONG_NAME = 'a'.repeat(201)
const CAP_NAME = 'a'.repeat(200)
const DIGIT_NAME = '100-add-feature'

export const PROBE_CELLS: readonly ProbeCell[] = [
  ...cells('(global flags)', [
    { kind: 'valid', cospec: ['list', '--json'] },
    { kind: 'valid', cospec: ['status', '--change', 'my-slug', '--json'] },
    { kind: 'valid', cospec: ['validate', '--json'] },
    { kind: 'valid', cospec: ['doctor', '--json'] },
    { kind: 'valid', cospec: ['context', '--json'] },
    { kind: 'valid', cospec: ['show', 'my-slug', '--json'] },
    { kind: 'valid', cospec: ['list', '--store', 'my-project'] },
    { kind: 'valid', cospec: ['new', 'change', 'my-slug', '--json'] },
    {
      kind: 'bad-value',
      cospec: ['new', 'feat', BAD, '--json'],
      binary: ['new', 'change', BAD, '--json'],
    },
    { kind: 'bad-value', cospec: ['list', '--store-path', '/x'] },
    { kind: 'bad-value', cospec: ['show', 'x', '--store-path', '/x'] },
    { kind: 'bad-value', cospec: ['templates', '--store-path', '/x'] },
    { kind: 'bad-value', cospec: ['list', '--specs', '--archived'] },
    { kind: 'bad-value', cospec: ['validate', '--report', 'bogus'] },
    { kind: 'too-many', cospec: ['status', 'a', '--change', 'b'] },
  ]),
  ...cells('init', [
    { kind: 'valid', cospec: ['init', '--tools', 'claude'] },
    { kind: 'unknown-option', cospec: ['init', '--bogus'] },
    { kind: 'bad-value', cospec: ['init', '--tools', 'nosuch'] },
    { kind: 'too-many', cospec: ['init', 'a', 'b'] },
  ]),
  ...cells('update', [
    { kind: 'valid', cospec: ['update'] },
    { kind: 'unknown-option', cospec: ['update', '--bogus'] },
    { kind: 'too-many', cospec: ['update', 'a', 'b'] },
  ]),
  ...cells('doctor', [
    { kind: 'valid', cospec: ['doctor'] },
    { kind: 'unknown-option', cospec: ['doctor', '--bogus'] },
    { kind: 'too-many', cospec: ['doctor', 'x'] },
  ]),
  ...cells('new', [
    { kind: 'valid', cospec: ['new', 'feat', 'my-slug'], binary: ['new', 'change', 'my-slug'] },
    {
      kind: 'valid',
      cospec: ['new', 'feat: add a thing'],
      binary: ['new', 'change', 'add-a-thing'],
    },
    {
      kind: 'missing',
      cospec: ['new', 'feat'],
      binary: null,
      rule: GRAMMAR,
    },
    {
      kind: 'unknown-option',
      cospec: ['new', 'feat', 'x', '--bogus'],
      binary: ['new', 'change', 'x', '--bogus'],
    },
    { kind: 'bad-value', cospec: ['new', 'feat', BAD], binary: ['new', 'change', BAD] },
    {
      kind: 'bad-value',
      cospec: ['new', 'nosuch', 'my-slug'],
      binary: null,
      owes: 1,
      rule: 'the type is cospec vocabulary the binary has no word for; cospec refuses it after the root is selected, as it always has, and the binary twin `new change my-slug` probes',
    },
    { kind: 'too-many', cospec: ['new', 'feat', 'a', 'b'], binary: ['new', 'change', 'a', 'b'] },
    // The binary's own name check (kebab id, at most 200 characters), not cospec's change id.
    { kind: 'bad-value', cospec: ['new', 'feat', LONG_NAME], binary: ['new', 'change', LONG_NAME] },
    { kind: 'valid', cospec: ['new', 'feat', CAP_NAME], binary: ['new', 'change', CAP_NAME] },
    { kind: 'valid', cospec: ['new', 'feat', DIGIT_NAME], binary: ['new', 'change', DIGIT_NAME] },
    {
      kind: 'bad-value',
      cospec: ['new', `feat: ${LONG_NAME}`],
      binary: ['new', 'change', LONG_NAME],
    },
    {
      kind: 'valid',
      cospec: ['new', `feat: ${CAP_NAME}`],
      binary: ['new', 'change', CAP_NAME],
    },
    {
      kind: 'valid',
      cospec: ['new', `feat: ${DIGIT_NAME}`],
      binary: ['new', 'change', 'add-feature'],
    },
  ]),
  ...cells('new change', [
    { kind: 'valid', cospec: ['new', 'change', 'my-slug'] },
    { kind: 'missing', cospec: ['new', 'change'] },
    { kind: 'unknown-option', cospec: ['new', 'change', 'x', '--bogus'] },
    { kind: 'bad-value', cospec: ['new', 'change', BAD] },
    { kind: 'too-many', cospec: ['new', 'change', 'a', 'b'] },
    { kind: 'bad-value', cospec: ['new', 'change', LONG_NAME] },
    { kind: 'valid', cospec: ['new', 'change', CAP_NAME] },
    {
      kind: 'valid',
      cospec: ['new', 'change', DIGIT_NAME],
      unresolved: {
        cospec: 0,
        why: "cospec's change id starts with a letter and refuses the name before any root is selected; the binary accepts a leading digit and probes",
      },
    },
  ]),
  ...cells('migrate', [
    { kind: 'valid', cospec: ['migrate', 'my-slug'], binary: null, owes: 1, rule: NEEDS_ROOT },
    { kind: 'bad-value', cospec: ['migrate', BAD], binary: null, owes: 1, rule: NEEDS_ROOT },
    { kind: 'missing', cospec: ['migrate'], binary: null },
    { kind: 'unknown-option', cospec: ['migrate', 'x', '--bogus'], binary: null },
    { kind: 'too-many', cospec: ['migrate', 'a', 'b'], binary: null },
  ]),
  ...cells('validate', [
    { kind: 'valid', cospec: ['validate'] },
    { kind: 'valid', cospec: ['validate', 'my-slug'] },
    { kind: 'valid', cospec: ['validate', '--all'] },
    { kind: 'unknown-option', cospec: ['validate', '--bogus'] },
    { kind: 'bad-value', cospec: ['validate', '--type', 'bogus'] },
    { kind: 'bad-value', cospec: ['validate', '--concurrency', 'abc'] },
    { kind: 'bad-value', cospec: ['validate', BAD] },
    { kind: 'too-many', cospec: ['validate', 'a', 'b'] },
  ]),
  ...cells('status', [
    { kind: 'valid', cospec: ['status', '--change', 'my-slug'] },
    { kind: 'valid', cospec: ['status'] },
    { kind: 'unknown-option', cospec: ['status', '--bogus'] },
    { kind: 'bad-value', cospec: ['status', '--change', BAD] },
    { kind: 'bad-value', cospec: ['status', '--change', 'my-slug', '--schema', 'nosuch'] },
    { kind: 'too-many', cospec: ['status', 'a', 'b'] },
  ]),
  ...cells('list', [
    { kind: 'valid', cospec: ['list'] },
    { kind: 'valid', cospec: ['list', '--specs'] },
    { kind: 'unknown-option', cospec: ['list', '--bogus'] },
    { kind: 'bad-value', cospec: ['list', '--sort', 'bogus'] },
    { kind: 'too-many', cospec: ['list', 'x'] },
  ]),
  ...cells('instructions', [
    { kind: 'valid', cospec: ['instructions', 'proposal', '--change', 'my-slug'] },
    { kind: 'valid', cospec: ['instructions'] },
    { kind: 'unknown-option', cospec: ['instructions', '--bogus'] },
    { kind: 'bad-value', cospec: ['instructions', 'proposal', '--change', BAD] },
    { kind: 'too-many', cospec: ['instructions', 'a', 'b'] },
  ]),
  ...cells('apply', [
    { kind: 'valid', cospec: ['apply', 'my-slug'], binary: null, owes: 1, rule: NEEDS_ROOT },
    { kind: 'bad-value', cospec: ['apply', BAD], binary: null, owes: 1, rule: NEEDS_ROOT },
    { kind: 'missing', cospec: ['apply'], binary: null },
    { kind: 'unknown-option', cospec: ['apply', 'x', '--bogus'], binary: null },
    { kind: 'too-many', cospec: ['apply', 'a', 'b'], binary: null },
  ]),
  ...cells('archive', [
    { kind: 'valid', cospec: ['archive', 'my-slug'] },
    { kind: 'missing', cospec: ['archive'], binary: null },
    { kind: 'unknown-option', cospec: ['archive', 'x', '--bogus'] },
    { kind: 'bad-value', cospec: ['archive', BAD] },
    { kind: 'too-many', cospec: ['archive', 'a', 'b'] },
  ]),
  ...cells('sync-specs', [
    { kind: 'valid', cospec: ['sync-specs', 'my-slug'], binary: null, owes: 1, rule: NEEDS_ROOT },
    { kind: 'bad-value', cospec: ['sync-specs', BAD], binary: null, owes: 1, rule: NEEDS_ROOT },
    { kind: 'missing', cospec: ['sync-specs'], binary: null },
    { kind: 'unknown-option', cospec: ['sync-specs', 'x', '--bogus'], binary: null },
    { kind: 'too-many', cospec: ['sync-specs', 'a', 'b'], binary: null },
  ]),
  ...cells('sync-blockers', [
    { kind: 'valid', cospec: ['sync-blockers'], binary: null, owes: 1, rule: NEEDS_ROOT },
    { kind: 'unknown-option', cospec: ['sync-blockers', '--bogus'], binary: null },
    { kind: 'too-many', cospec: ['sync-blockers', 'x'], binary: null },
  ]),
  ...cells('store', [
    { kind: 'bad-value', cospec: ['store', 'bogus'] },
    { kind: 'missing', cospec: ['store'] },
  ]),
  ...cells('store setup', [
    {
      kind: 'valid',
      cospec: [
        'store',
        'setup',
        '{id}',
        '--path',
        '{dir}/{id}',
        '--no-init-git',
        '--no-cospec-init',
      ],
      binary: ['store', 'setup', '{id}', '--path', '{dir}/{id}', '--no-init-git'],
    },
    { kind: 'unknown-option', cospec: ['store', 'setup', '--bogus'] },
    { kind: 'too-many', cospec: ['store', 'setup', 'a', 'b'] },
  ]),
  ...cells('store register', [
    {
      kind: 'valid',
      cospec: ['store', 'register', '{dir}/{id}', '--id', '{id}', '--no-cospec-init'],
      binary: ['store', 'register', '{dir}/{id}', '--id', '{id}'],
    },
    { kind: 'unknown-option', cospec: ['store', 'register', '--bogus'] },
    { kind: 'too-many', cospec: ['store', 'register', 'a', 'b'] },
  ]),
  ...cells('store unregister', [
    { kind: 'valid', cospec: ['store', 'unregister', '{id}'] },
    { kind: 'missing', cospec: ['store', 'unregister'] },
    { kind: 'unknown-option', cospec: ['store', 'unregister', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['store', 'unregister', 'a', 'b'] },
  ]),
  ...cells('store remove', [
    { kind: 'valid', cospec: ['store', 'remove', '{id}', '--yes'] },
    { kind: 'missing', cospec: ['store', 'remove'] },
    { kind: 'unknown-option', cospec: ['store', 'remove', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['store', 'remove', 'a', 'b'] },
  ]),
  ...cells('store list', [
    { kind: 'valid', cospec: ['store', 'list'] },
    { kind: 'unknown-option', cospec: ['store', 'list', '--bogus'] },
    { kind: 'too-many', cospec: ['store', 'list', 'x'] },
  ]),
  ...cells('store ls', [
    { kind: 'valid', cospec: ['store', 'ls'] },
    { kind: 'unknown-option', cospec: ['store', 'ls', '--bogus'] },
    { kind: 'too-many', cospec: ['store', 'ls', 'x'] },
  ]),
  ...cells('store doctor', [
    { kind: 'valid', cospec: ['store', 'doctor'] },
    { kind: 'valid', cospec: ['store', 'doctor', 'my-project'] },
    { kind: 'unknown-option', cospec: ['store', 'doctor', '--bogus'] },
    { kind: 'too-many', cospec: ['store', 'doctor', 'a', 'b'] },
  ]),
  ...cells('context', [
    { kind: 'valid', cospec: ['context'] },
    { kind: 'unknown-option', cospec: ['context', '--bogus'] },
    { kind: 'too-many', cospec: ['context', 'x'] },
  ]),
  ...cells('workset', [
    { kind: 'bad-value', cospec: ['workset', 'bogus'] },
    { kind: 'missing', cospec: ['workset'] },
  ]),
  ...cells('workset create', [
    { kind: 'valid', cospec: ['workset', 'create', '{id}', '--member', '{dir}'] },
    { kind: 'unknown-option', cospec: ['workset', 'create', '--bogus'] },
    { kind: 'too-many', cospec: ['workset', 'create', 'a', 'b'] },
  ]),
  ...cells('workset list', [
    { kind: 'valid', cospec: ['workset', 'list'] },
    { kind: 'unknown-option', cospec: ['workset', 'list', '--bogus'] },
    { kind: 'too-many', cospec: ['workset', 'list', 'x'] },
  ]),
  ...cells('workset ls', [
    { kind: 'valid', cospec: ['workset', 'ls'] },
    { kind: 'unknown-option', cospec: ['workset', 'ls', '--bogus'] },
    { kind: 'too-many', cospec: ['workset', 'ls', 'x'] },
  ]),
  ...cells('workset open', [
    { kind: 'valid', cospec: ['workset', 'open', '{id}'] },
    { kind: 'missing', cospec: ['workset', 'open'] },
    { kind: 'unknown-option', cospec: ['workset', 'open', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['workset', 'open', 'a', 'b'] },
  ]),
  ...cells('workset remove', [
    { kind: 'valid', cospec: ['workset', 'remove', '{id}', '--yes'] },
    { kind: 'missing', cospec: ['workset', 'remove'] },
    { kind: 'unknown-option', cospec: ['workset', 'remove', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['workset', 'remove', 'a', 'b'] },
  ]),
  ...cells('show', [
    { kind: 'valid', cospec: ['show', 'my-slug'] },
    {
      kind: 'missing',
      cospec: ['show'],
      unresolved: {
        cospec: 0,
        why: 'cospec refuses a missing item itself ("an item name is required") before any root; the binary selects the root first, so it prints the root failure. Matching it would show a user the root failure where cospec shows the missing item today',
      },
    },
    { kind: 'unknown-option', cospec: ['show', 'x', '--bogus'] },
    { kind: 'bad-value', cospec: ['show', 'x', '--type', 'bogus'] },
    { kind: 'too-many', cospec: ['show', 'a', 'b'] },
  ]),
  ...cells('view', [
    { kind: 'valid', cospec: ['view'] },
    { kind: 'unknown-option', cospec: ['view', '--bogus'] },
    { kind: 'too-many', cospec: ['view', 'x'] },
  ]),
  ...cells('schemas', [
    { kind: 'valid', cospec: ['schemas'] },
    { kind: 'unknown-option', cospec: ['schemas', '--bogus'] },
    { kind: 'too-many', cospec: ['schemas', 'x'] },
  ]),
  ...cells('schema', [
    { kind: 'bad-value', cospec: ['schema', 'bogus'] },
    { kind: 'missing', cospec: ['schema'] },
  ]),
  ...cells('schema which', [
    { kind: 'valid', cospec: ['schema', 'which'] },
    { kind: 'valid', cospec: ['schema', 'which', 'spec-driven'] },
    { kind: 'unknown-option', cospec: ['schema', 'which', '--bogus'] },
    { kind: 'too-many', cospec: ['schema', 'which', 'a', 'b'] },
  ]),
  ...cells('schema validate', [
    { kind: 'valid', cospec: ['schema', 'validate'] },
    { kind: 'unknown-option', cospec: ['schema', 'validate', '--bogus'] },
    { kind: 'too-many', cospec: ['schema', 'validate', 'a', 'b'] },
  ]),
  ...cells('schema fork', [
    { kind: 'valid', cospec: ['schema', 'fork', 'spec-driven', 'my-schema'] },
    { kind: 'missing', cospec: ['schema', 'fork'] },
    { kind: 'unknown-option', cospec: ['schema', 'fork', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['schema', 'fork', 'a', 'b', 'c'] },
  ]),
  ...cells('schema init', [
    { kind: 'valid', cospec: ['schema', 'init', 'my-schema'] },
    { kind: 'missing', cospec: ['schema', 'init'] },
    { kind: 'unknown-option', cospec: ['schema', 'init', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['schema', 'init', 'a', 'b'] },
  ]),
  ...cells('templates', [
    { kind: 'valid', cospec: ['templates'] },
    { kind: 'unknown-option', cospec: ['templates', '--bogus'] },
    { kind: 'bad-value', cospec: ['templates', '--schema', 'nosuch'] },
    { kind: 'too-many', cospec: ['templates', 'x'] },
  ]),
  ...cells('config', [
    { kind: 'bad-value', cospec: ['config', 'bogus'] },
    { kind: 'unknown-option', cospec: ['config', '--bogus'] },
  ]),
  ...cells('config path', [
    { kind: 'valid', cospec: ['config', 'path'] },
    { kind: 'unknown-option', cospec: ['config', 'path', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'path', 'x'] },
  ]),
  ...cells('config list', [
    { kind: 'valid', cospec: ['config', 'list'] },
    { kind: 'unknown-option', cospec: ['config', 'list', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'list', 'x'] },
  ]),
  ...cells('config get', [
    { kind: 'valid', cospec: ['config', 'get', 'nosuchkey'] },
    { kind: 'missing', cospec: ['config', 'get'] },
    { kind: 'unknown-option', cospec: ['config', 'get', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'get', 'a', 'b'] },
  ]),
  ...cells('config set', [
    { kind: 'valid', cospec: ['config', 'set', 'probe.matrix', 'x', '--allow-unknown'] },
    { kind: 'missing', cospec: ['config', 'set', 'x'] },
    { kind: 'unknown-option', cospec: ['config', 'set', 'a', 'b', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'set', 'a', 'b', 'c'] },
  ]),
  ...cells('config unset', [
    { kind: 'valid', cospec: ['config', 'unset', 'probe.matrix'] },
    { kind: 'missing', cospec: ['config', 'unset'] },
    { kind: 'unknown-option', cospec: ['config', 'unset', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'unset', 'a', 'b'] },
  ]),
  ...cells('config reset', [
    { kind: 'valid', cospec: ['config', 'reset', '--all', '--yes'] },
    { kind: 'unknown-option', cospec: ['config', 'reset', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'reset', 'x'] },
  ]),
  ...cells('config edit', [
    { kind: 'valid', cospec: ['config', 'edit'] },
    { kind: 'unknown-option', cospec: ['config', 'edit', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'edit', 'x'] },
  ]),
  ...cells('config profile', [
    { kind: 'valid', cospec: ['config', 'profile', 'core'] },
    { kind: 'bad-value', cospec: ['config', 'profile', 'nosuch'] },
    { kind: 'unknown-option', cospec: ['config', 'profile', '--bogus'] },
    { kind: 'too-many', cospec: ['config', 'profile', 'a', 'b'] },
  ]),
  ...cells('completion', [
    { kind: 'valid', cospec: ['completion', 'zsh'], binary: ['completion', 'generate', 'zsh'] },
    {
      kind: 'bad-value',
      cospec: ['completion', 'nosuch'],
      binary: ['completion', 'generate', 'nosuch'],
    },
    {
      kind: 'unknown-option',
      cospec: ['completion', '--bogus'],
      binary: ['completion', 'generate', '--bogus'],
    },
  ]),
  ...cells('completion generate', [
    { kind: 'valid', cospec: ['completion', 'generate', 'zsh'] },
    { kind: 'bad-value', cospec: ['completion', 'generate', 'nosuch'] },
    { kind: 'unknown-option', cospec: ['completion', 'generate', '--bogus'] },
    { kind: 'too-many', cospec: ['completion', 'generate', 'a', 'b'] },
  ]),
  ...cells('completion install', [
    { kind: 'valid', cospec: ['completion', 'install', 'zsh'] },
    { kind: 'bad-value', cospec: ['completion', 'install', 'nosuch'] },
    { kind: 'unknown-option', cospec: ['completion', 'install', '--bogus'] },
    { kind: 'too-many', cospec: ['completion', 'install', 'a', 'b'] },
  ]),
  ...cells('completion uninstall', [
    { kind: 'valid', cospec: ['completion', 'uninstall', 'zsh', '--yes'] },
    { kind: 'bad-value', cospec: ['completion', 'uninstall', 'nosuch', '--yes'] },
    { kind: 'unknown-option', cospec: ['completion', 'uninstall', '--bogus'] },
    { kind: 'too-many', cospec: ['completion', 'uninstall', 'a', 'b'] },
  ]),
  ...cells('feedback', [
    { kind: 'valid', cospec: ['feedback', 'probe matrix'] },
    { kind: 'missing', cospec: ['feedback'] },
    { kind: 'unknown-option', cospec: ['feedback', 'x', '--bogus'] },
    { kind: 'too-many', cospec: ['feedback', 'a', 'b'] },
  ]),
  ...cells('version', [
    { kind: 'valid', cospec: ['version'] },
    { kind: 'unknown-option', cospec: ['version', '--bogus'] },
    { kind: 'too-many', cospec: ['version', 'x'] },
  ]),
  ...cells('install', [
    // Fails at the download in both, with no root selected and no git run.
    { kind: 'valid', cospec: ['install', '0.0.1'], env: NO_NETWORK },
    { kind: 'unknown-option', cospec: ['install', '--bogus'] },
    { kind: 'too-many', cospec: ['install', 'a', 'b'] },
  ]),
  ...cells('help', [
    { kind: 'valid', cospec: ['help'] },
    { kind: 'valid', cospec: ['help', 'list'] },
    { kind: 'bad-value', cospec: ['help', 'bogus'] },
    { kind: 'too-many', cospec: ['help', 'a', 'b'] },
  ]),
  ...cells('__complete', [
    { kind: 'valid', cospec: ['__complete', 'changes'] },
    { kind: 'valid', cospec: ['__complete', 'specs'] },
    { kind: 'valid', cospec: ['__complete', 'types'] },
    { kind: 'valid', cospec: ['__complete', 'schemas'] },
    { kind: 'valid', cospec: ['__complete', 'archived-changes'] },
    { kind: 'bad-value', cospec: ['__complete', 'nosuch'] },
    { kind: 'missing', cospec: ['__complete'] },
    { kind: 'unknown-option', cospec: ['__complete', 'changes', '--bogus'] },
    { kind: 'too-many', cospec: ['__complete', 'changes', 'x'] },
  ]),
  ...cells('check-commit', [
    { kind: 'valid', cospec: ['check-commit', '{dir}/COMMIT_MSG'], binary: null },
    { kind: 'unknown-option', cospec: ['check-commit', '--bogus'], binary: null },
    { kind: 'too-many', cospec: ['check-commit', 'a', 'b'], binary: null },
  ]),
  ...cells('experimental', [
    { kind: 'valid', cospec: ['experimental', '--tool', 'claude', '--no-interactive'] },
    { kind: 'unknown-option', cospec: ['experimental', '--bogus'] },
    { kind: 'too-many', cospec: ['experimental', 'x'] },
  ]),
]

/** Every command path of the table: each row, and each of its subcommands. */
export function tablePaths(): string[] {
  const paths: string[] = []
  for (const row of COMMAND_TABLE) {
    paths.push(row.name)
    for (const sub of row.subcommands ?? []) paths.push(`${row.name} ${sub.name}`)
  }
  return paths
}
