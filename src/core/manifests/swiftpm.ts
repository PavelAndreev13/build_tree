import { posix } from 'node:path';
import type { ModuleFact } from '../types.ts';
import { isPunct, lex, matching, type Token } from './gradle.ts';
import type { ManifestReader } from './reader.ts';

const TARGET_CALLS: ReadonlySet<string> = new Set(['target', 'executableTarget', 'testTarget', 'macro']);
/** Target kinds that are not modules; their `dependencies:` still hold `.target(` references. */
const OTHER_CALLS: ReadonlySet<string> = new Set(['plugin', 'binaryTarget', 'systemLibrary']);
const ALL_CALLS: ReadonlySet<string> = new Set([...TARGET_CALLS, ...OTHER_CALLS]);
const DEPENDENCY_CALLS: ReadonlySet<string> = new Set(['product', 'target', 'byName']);

interface Target {
  test: boolean;
  /** The `path:` argument: undefined when absent, null when it cannot be known without evaluation. */
  path: string | null | undefined;
  deps: Set<string>;
}

export const readSwiftPmModules: ManifestReader = (files, readText) => {
  const modules: ModuleFact[] = [];
  for (const manifest of [...files.keys()].sort()) {
    if (posix.basename(manifest) !== 'Package.swift') continue;
    const text = readText(manifest);
    if (text === null) continue;
    for (const [name, target] of readTargets(lex(text, 'swift'))) {
      const root = rootOf(posix.dirname(manifest), name, target);
      if (root !== null) modules.push({ name, root, eco: 'swiftpm', manifest, deps: [...target.deps].sort() });
    }
  }
  return modules;
};

/**
 * Targets by name. `.target(name: "X")` also refers to a target when it is written outside its `dependencies:` array
 * (a shared variable), so calls with one name are merged: names are unique within a package.
 */
function readTargets(tokens: readonly Token[]): Map<string, Target> {
  const targets = new Map<string, Target>();
  for (let i = 0; i < tokens.length; i++) {
    const call = callAt(tokens, i, ALL_CALLS);
    if (!call) continue;
    // Whatever follows an unclosed call is inside it, where `.target(` is a reference and not a declaration.
    if (call.close < 0) break;
    i = call.close;
    if (OTHER_CALLS.has(call.name)) continue;
    const name = literalOf(call.args.get('name'));
    if (!name || call.args.has('condition')) continue;
    const target = targets.get(name) ?? { test: false, path: undefined, deps: new Set<string>() };
    targets.set(name, target);
    target.test ||= call.name === 'testTarget';
    const path = call.args.get('path');
    if (path) target.path = literalOf(path);
    addDependencies(call.args.get('dependencies') ?? [], target.deps);
  }
  return targets;
}

/** `.name(...)` at `i`, when `name` is one of `names`; `close` is -1 when the call never ends. */
function callAt(tokens: readonly Token[], i: number, names: ReadonlySet<string>) {
  const word = tokens[i + 1];
  if (!isPunct(tokens[i], '.') || word?.kind !== 'word' || !names.has(word.text) || !isPunct(tokens[i + 2], '(')) return null;
  const close = matching(tokens, i + 2);
  return { name: word.text, close, args: close < 0 ? new Map<string, Token[]>() : labeledArguments(tokens.slice(i + 3, close)) };
}

/** The labeled arguments of a call, from the tokens between its parentheses. */
function labeledArguments(tokens: readonly Token[]): Map<string, Token[]> {
  const args = new Map<string, Token[]>();
  let start = 0;
  let depth = 0;
  for (let i = 0; i <= tokens.length; i++) {
    const token = tokens[i];
    if (!token || (depth === 0 && isPunct(token, ','))) {
      const [label, colon, ...value] = tokens.slice(start, i);
      if (label?.kind === 'word' && isPunct(colon, ':')) args.set(label.text, value);
      start = i + 1;
    } else if (token.kind === 'punct') {
      if ('([{'.includes(token.text)) depth++;
      else if (')]}'.includes(token.text)) depth--;
    }
  }
  return args;
}

function literalOf(value: readonly Token[] | undefined): string | null {
  const token = value?.length === 1 ? value[0] : undefined;
  return token?.kind === 'string' && !token.interpolated ? token.text : null;
}

/** Strings that are elements of the array itself, and the names given to `.product`, `.target` and `.byName`. */
function addDependencies(value: readonly Token[], deps: Set<string>): void {
  const open: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const token = value[i]!;
    const call = callAt(value, i, DEPENDENCY_CALLS);
    if (call && call.close >= 0) {
      const name = literalOf(call.args.get('name'));
      if (name) deps.add(name);
      i = call.close;
    } else if (token.kind === 'punct') {
      if ('([{'.includes(token.text)) open.push(token.text);
      else if (')]}'.includes(token.text)) open.pop();
    } else if (token.kind === 'string' && !token.interpolated && open.join('') === '[') {
      if (!isPunct(value[i - 1], '+') && !isPunct(value[i + 1], '+')) deps.add(token.text);
    }
  }
}

/** Repo-relative root of a target, or null when it is unknown or outside the repository. */
function rootOf(packageDir: string, name: string, target: Target): string | null {
  const path = target.path === undefined ? `${target.test ? 'Tests' : 'Sources'}/${name}` : target.path;
  if (path === null || path.startsWith('/')) return null;
  const root = posix.join(packageDir, path).replace(/\/$/, '');
  if (root === '..' || root.startsWith('../')) return null;
  return root === '.' ? '' : root;
}
