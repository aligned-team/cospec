// Finds the module lookups a bundle leaves for run time. A lookup left for run time resolves
// against the place the program runs in. `openspec-bundle.ts` fails on one in the OpenSpec bundle,
// and `apps/cli/test/unit/bundled-modules.test.ts` on one in that bundle or in the executable's,
// which holds it.
//
// The scan reads syntax, so no string or comment can be taken for a lookup, and it reads an
// unminified bundle, where Bun's name for a builtin's `require` is its own. It refuses every use
// of a loader but a direct call that names a builtin. Out of reach: a lookup spelled only in a
// string that the program builds while it runs, as code (`new Function`, which a bundled
// dependency uses) or as a member name.

import { isBuiltin } from 'node:module'

import { type AnyNode, parse } from 'acorn'

/** Names that look a module up, as a name of their own or as a member of anything. */
const LOOKUP_NAMES = new Set([
  'createRequire',
  'Worker',
  'SharedWorker',
  '__non_webpack_require__',
  '__webpack_require__',
  'getBuiltinModule',
  'dlopen',
  'mainModule',
  '_linkedBinding',
  '_load',
])

/** Builtins that hand out a loader. */
const LOADER_MODULES = new Set(['module', 'worker_threads', 'bun', 'bun:ffi'])

/** What `import.meta` may be asked that looks nothing up. */
const META_PROPERTIES = new Set([
  'url',
  'dir',
  'dirname',
  'filename',
  'file',
  'path',
  'main',
  'env',
])

/** The name Bun gives its alias, with a number where the source holds that name already. */
const BUN_REQUIRE = /^__require\d*$/

const BUN_LOOKUPS = new Set(['resolve', 'resolveSync', 'plugin'])

interface Visit {
  readonly node: AnyNode
  readonly parent: AnyNode | undefined
  /** The field of `parent` that holds `node`. */
  readonly key: string
}

function* visits(node: AnyNode, parent?: AnyNode, key = ''): Generator<Visit> {
  yield { node, parent, key }
  for (const [field, value] of Object.entries(node))
    for (const child of Array.isArray(value) ? value : [value])
      if (typeof (child as AnyNode | null)?.type === 'string')
        yield* visits(child as AnyNode, node, field)
}

/** The value of a specifier that is one literal. */
function literal(node: AnyNode | undefined): string | undefined {
  if (node?.type === 'Literal') return typeof node.value === 'string' ? node.value : undefined
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0)
    return node.quasis[0]?.value.cooked ?? undefined
  return undefined
}

/** Whether loading `specifier` looks nothing up and hands out no loader. */
const plainBuiltin = (specifier: string | undefined): boolean =>
  specifier !== undefined &&
  isBuiltin(specifier) &&
  !LOADER_MODULES.has(specifier.replace(/^node:/, ''))

const isImportMeta = (node: AnyNode): boolean =>
  node.type === 'MetaProperty' && node.meta.name === 'import'

const isImportMetaRequire = (node: AnyNode): boolean =>
  node.type === 'MemberExpression' &&
  isImportMeta(node.object as AnyNode) &&
  !node.computed &&
  node.property.type === 'Identifier' &&
  node.property.name === 'require'

/** The name `node` gives where it stands: a reference, or the member or key it names. */
function named({ node, parent, key }: Visit): { name: string; member: boolean } | undefined {
  const computed = parent !== undefined && 'computed' in parent && parent.computed === true
  const member =
    (parent?.type === 'MemberExpression' && key === 'property') ||
    ((parent?.type === 'Property' ||
      parent?.type === 'MethodDefinition' ||
      parent?.type === 'PropertyDefinition') &&
      key === 'key')
  // `x[name]` reads the variable `name`; `x['name']` names the member.
  if (node.type === 'Identifier') return { name: node.name, member: member && !computed }
  const text = member && computed ? literal(node) : undefined
  return text === undefined ? undefined : { name: text, member: true }
}

/** The lines of `source`, an unminified bundle, that look a module up while the program runs. */
export function runtimeLookups(source: string): string[] {
  const all = [
    ...visits(
      parse(source, {
        ecmaVersion: 'latest',
        sourceType: 'module',
        allowHashBang: true,
      }) as AnyNode,
    ),
  ]
  // `var __require = import.meta.require`, Bun's own: the one place `import.meta.require` may stand.
  // In a module Bun loads on demand it is `var __require;` and then an assignment.
  const loaders = new Set(['require'])
  const definitions = new Set<AnyNode>()
  for (const { node } of all) {
    const [name, value] =
      node.type === 'VariableDeclarator'
        ? [node.id, node.init]
        : node.type === 'AssignmentExpression' && node.operator === '='
          ? [node.left, node.right]
          : []
    if (name?.type !== 'Identifier' || !BUN_REQUIRE.test(name.name)) continue
    if (!value) definitions.add(name)
    else if (isImportMetaRequire(value as AnyNode)) {
      loaders.add(name.name)
      definitions.add(name).add(value as AnyNode)
    }
  }

  const looksUp = (visit: Visit): boolean => {
    const { node, parent, key } = visit
    if (node.type === 'ImportExpression') return !plainBuiltin(literal(node.source as AnyNode))
    if (
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportNamedDeclaration' ||
      node.type === 'ExportAllDeclaration'
    )
      return !!node.source && !plainBuiltin(literal(node.source))
    if (isImportMeta(node)) {
      if (parent?.type !== 'MemberExpression' || parent.computed) return true
      if (parent.property.type !== 'Identifier') return true
      if (parent.property.name === 'require') return !definitions.has(parent)
      return !META_PROPERTIES.has(parent.property.name)
    }

    const found = named(visit)
    if (found === undefined) return false
    const { name, member } = found
    if (LOOKUP_NAMES.has(name)) return true
    const object =
      parent?.type === 'MemberExpression' && parent.object.type === 'Identifier'
        ? parent.object.name
        : undefined
    if (member)
      return (
        name === 'Bun' ||
        (name === 'require' && (object === 'module' || object === 'globalThis')) ||
        (name === 'binding' && object === 'process')
      )
    if (name === 'eval') return true
    if (name === 'Bun')
      return !(
        parent?.type === 'MemberExpression' &&
        key === 'object' &&
        !parent.computed &&
        parent.property.type === 'Identifier' &&
        !BUN_LOOKUPS.has(parent.property.name)
      )
    if (!loaders.has(name) || definitions.has(node)) return false
    return !(
      parent?.type === 'CallExpression' &&
      key === 'callee' &&
      parent.arguments.length === 1 &&
      plainBuiltin(literal(parent.arguments[0] as AnyNode))
    )
  }

  const lineStarts = all.filter(looksUp).map(({ node }) => source.lastIndexOf('\n', node.start) + 1)
  return [...new Set(lineStarts)].map((start) => {
    const end = source.indexOf('\n', start)
    return source
      .slice(start, end === -1 ? undefined : end)
      .trim()
      .slice(0, 160)
  })
}
