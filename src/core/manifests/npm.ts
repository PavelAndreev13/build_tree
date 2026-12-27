import { posix } from 'node:path';
import type { ModuleFact } from '../types.ts';
import { dirMatcher } from './glob.ts';
import { description, type ManifestReader } from './reader.ts';

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/**
 * A package.json with no package.json in any directory above it is a root: it is a module, and so are the packages of
 * the workspaces it declares (its "workspaces" and the pnpm-workspace.yaml next to it, relative to its directory).
 * Any other package.json (examples, fixtures) is not a module.
 */
export const readNpmModules: ManifestReader = (files, readText) => {
  const read = (path: string): string | null => (files.has(path) ? readText(path) : null);
  const dirs = new Set<string>();
  for (const path of files.keys()) {
    if (path === 'package.json' || path.endsWith('/package.json')) dirs.add(path.slice(0, Math.max(path.lastIndexOf('/'), 0)));
  }

  const matchers = new Map<string, (dir: string) => boolean>();
  /** Whether the workspace lists of the directory `base` take in `dir`, which is `base` or lies below it. */
  const isMember = (base: string, dir: string): boolean => {
    let matches = matchers.get(base);
    if (!matches) {
      const json = parsePackage(read(posix.join(base, 'package.json')));
      const yaml = read(posix.join(base, 'pnpm-workspace.yaml')) ?? '';
      matchers.set(base, (matches = workspaceMatcher([...workspacePatterns(json?.['workspaces']), ...pnpmPatterns(yaml)])));
    }
    return matches(base === '' ? dir : dir.slice(base.length + 1));
  };

  const modules: ModuleFact[] = [];
  for (const dir of dirs) {
    const above = rootAbove(dir, dirs);
    // The pnpm-workspace.yaml of the repository root counts even with no package.json beside it.
    if (above !== undefined && !isMember(above, dir) && !isMember('', dir)) continue;
    const manifest = posix.join(dir, 'package.json');
    const text = read(manifest);
    const json = parsePackage(text);
    const name = json?.['name'];
    if (!isName(name)) continue;
    const about = description(json!['description'], manifest, lineOfKey(text!, 'description'));
    modules.push({ name, root: dir, eco: 'npm', manifest, deps: dependencies(json!), ...about });
  }
  return modules;
};

/** The outermost directory above `dir` that holds a package.json: the root whose workspaces may list `dir`. */
function rootAbove(dir: string, dirs: ReadonlySet<string>): string | undefined {
  if (dir === '') return undefined;
  if (dirs.has('')) return '';
  for (let slash = dir.indexOf('/'); slash >= 0; slash = dir.indexOf('/', slash + 1)) {
    if (dirs.has(dir.slice(0, slash))) return dir.slice(0, slash);
  }
  return undefined;
}

function workspaceMatcher(patterns: readonly string[]): (dir: string) => boolean {
  const included = patterns.filter((pattern) => !pattern.startsWith('!')).map(dirMatcher);
  const excluded = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => dirMatcher(pattern.slice(1)));
  return (dir) => included.some((matches) => matches(dir)) && !excluded.some((matches) => matches(dir));
}

/** A name becomes an address, which can hold neither an empty string nor an unpaired surrogate. */
const isName = (value: unknown): value is string => typeof value === 'string' && value !== '' && !/\p{Cs}/u.test(value);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function parsePackage(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const json: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    return isObject(json) ? json : null;
  } catch {
    return null;
  }
}

/** Line of a key of the outermost object. Of a key that stands twice JSON.parse keeps the last value. */
function lineOfKey(json: string, key: string): number {
  let depth = 0;
  let line = 1;
  let found = 1;
  for (const [token, colon] of json.matchAll(/"(?:\\.|[^"\\])*"(?=\s*(:)?)|[{}[\]\n]/g)) {
    if (token === '\n') line++;
    else if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (colon && depth === 1 && JSON.parse(token) === key) found = line;
  }
  return found;
}

function dependencies(json: Record<string, unknown>): string[] {
  const names = DEPENDENCY_FIELDS.flatMap((field) => {
    const block = json[field];
    return isObject(block) ? Object.keys(block) : [];
  });
  return [...new Set(names.filter(isName))].sort();
}

/** "workspaces" is a list of patterns or { packages: [...] }. */
function workspacePatterns(value: unknown): string[] {
  const list = isObject(value) ? value['packages'] : value;
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
}

/** The block list under the top-level "packages:" key, items plain or quoted. No other YAML is read. */
function pnpmPatterns(yaml: string): string[] {
  const lines = yaml.replace(/^\uFEFF/, '').split(/\r?\n/);
  const start = lines.findIndex((line) => /^packages[ \t]*:[ \t]*(#.*)?$/.test(line));
  const patterns: string[] = [];
  if (start < 0) return patterns;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    // Whatever follows the item, such as a comment, is left unread. A plain item is words, none starting with "#".
    const item = /^\s*-\s+(?:'([^']*)'|"([^"]*)"|([^\s'"#]\S*(?:[ \t]+[^\s#]\S*)*))/.exec(line);
    if (!item) break;
    patterns.push((item[1] ?? item[2] ?? item[3])!);
  }
  return patterns;
}
