import { builtinModules } from 'node:module';
import { posix } from 'node:path';
import { EdgeFlag } from '../../types.ts';
import type { Binding, DefFact, ImportFact, ImportResolver, LinkedTarget, Provenance, RepoView, Target } from '../../types.ts';
import { indexModules, type Modules } from '../modules.ts';
import { hasSuffix, isExported } from '../name-index.ts';
import { keyOf } from '../targets.ts';

/** Files whose imports mean what the TypeScript compiler takes them for. An import of any other file means what Node loads. */
const isTypeScript = (path: string): boolean => /\.[mc]?tsx?$/.test(path);
/** Files that have exports by name. */
const SCRIPT = /\.[mc]?[jt]sx?$/;
/** What the compiler adds to a path, what Node adds, what only bundlers add, and what no more than a type checker reads. */
const COMPILER_ENDINGS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx'];
const NODE_ENDINGS = ['.js', '.json', '.node'];
const BUNDLER_ENDINGS = ['.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts'];
const DECLARATION_ENDINGS = ['.d.ts', '.d.mts', '.d.cts'];
/** A path may name the file that the compiler makes. It stands for the source of that file, or for its declarations, before the file itself. */
const MEANT_BY_EMITTED: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts', '.js', '.jsx'],
  '.jsx': ['.tsx', '.ts', '.d.ts', '.jsx', '.js'],
  '.mjs': ['.mts', '.d.mts', '.mjs'],
  '.cjs': ['.cts', '.d.cts', '.cjs'],
};
/** The word in front of `npm:hono@4/jsx`, `bun:test` or `https://esm.sh/x`. One letter is the name of a disk. */
const SCHEME = /^([a-z][a-z\d+.-]+):/;
/** Addresses, and what a plugin of a bundler makes up. */
const NO_MODULES = ['http', 'https', 'data', 'file', 'blob', 'virtual'];
/** A word that a package or its scope may be called. */
const NAME = /^[\w-][\w.-]*$/;
/** How deep conditions and lists are read inside each other. No package nests them so deep, and a manifest is not trusted to stop. */
const MAX_NESTING = 8;
/** Where a build puts its output, what the files there end in, and what their sources end in. */
const OUTPUT_DIRS = ['dist', 'lib', 'build', 'out'];
const OUTPUT_ENDINGS = ['.js', '.mjs', '.cjs', '.d.ts'];
const SOURCE_ENDINGS = ['.ts', '.tsx', '.mts', '.cts'];

/** What an import leads to. */
interface Found extends LinkedTarget {
  /** `to` is the file in which the search ended: it should have the name that `detail` holds, and does not. */
  partial?: true;
  /** The package that the file `to` takes the name from. The search cannot go on there: the name means the package. */
  origin?: Target;
}

type Manifest = Record<string, unknown>;

/** What a file binds or passes on from another one: a name of that file, or with none what the alias of the import stands for. */
interface Bound {
  imp: ImportFact;
  name?: string;
}

/** What a file says about its names, by name. */
interface Names {
  /** Its declarations, without those inside of others. */
  declared: Map<string, DefFact[]>;
  /** Its own names for what it exports, in the order of the text. */
  exported: Map<string, string[]>;
  bound: Map<string, Bound[]>;
  passed: Map<string, Bound[]>;
  /** The files of which it passes all names on. */
  stars: { path: string; prov: Provenance }[];
}

/** Every question about a file is answered once. */
interface State {
  modules: Modules;
  /** What a package.json says, by its path. */
  manifests: Map<string, Manifest>;
  /** The package.json that the files of a directory belong to. */
  scopes: Map<string, string | undefined>;
  commonJS: Map<string, boolean>;
  /** What a package gives for a subpath, by its root, the subpath and the way of the import. */
  offers: Map<string, Located | undefined>;
  sources: Map<string, Map<ImportFact, LinkedTarget>>;
  names: Map<string, Names>;
  /** What a file gives for a name, by both. A file that is asked on the way of another search may have less to give, and that is not kept. */
  found: Map<string, Found | null>;
}

/** The answer that is kept for a question. It is worked out when it is asked for the first time. */
function once<K, V>(kept: Map<K, V>, key: K, answer: () => V): V {
  const known = kept.get(key);
  if (known !== undefined || kept.has(key)) return known as V;
  const value = answer();
  kept.set(key, value);
  return value;
}

/** A file that a path leads to. */
interface Located {
  path: string;
  /** What found it: 0 a rule of Node or of the TypeScript compiler, 1 a rule of bundlers, 2 none that runs: the file stands for one that is not there. */
  rank: number;
  isGuess: boolean;
}

/** What the compiler takes a path for that names a file with a JavaScript ending. */
function meantBy(path: string): string[] | undefined {
  const ending = posix.extname(path);
  return MEANT_BY_EMITTED[ending]?.map((source) => path.slice(0, -ending.length) + source);
}

/** The files that a path may lead to, by rank. The index of a directory is never a file without an ending. */
function pathsOf(base: string, typescript: boolean, isIndex = false): string[][] {
  const adding = (endings: readonly string[]): string[] => endings.map((ending) => base + ending);
  const written = isIndex ? [] : [base];
  if (!typescript) return [[...written, ...adding(NODE_ENDINGS)], adding(BUNDLER_ENDINGS), [...(meantBy(base) ?? []), ...adding(DECLARATION_ENDINGS)]];
  // The compiler has no use for a file without an ending.
  const named = meantBy(base) ?? (posix.extname(base) === '' ? [] : written);
  return [[...named, ...adding(COMPILER_ENDINGS)], [...written, ...adding(['.mts', '.cts', '.mjs', '.cjs'])]];
}

/** The first file of the strongest rule. Bundlers do not agree on an order: of several files that only they find, each may take another one. */
function locate(repo: RepoView, byRank: string[][]): Located | undefined {
  for (const [rank, paths] of byRank.entries()) {
    const present = paths.filter((path) => repo.files.has(path));
    if (present.length > 0) return { path: present[0]!, rank, isGuess: rank > 1 || (rank === 1 && present.length > 1) };
  }
  return undefined;
}

/** What a path leads to: a file, or the directory of that name, for which `directory` answers. */
function findFile(repo: RepoView, base: string, typescript: boolean, directory: () => Located | undefined): Located | undefined {
  const file = locate(repo, pathsOf(base, typescript));
  if (file?.rank === 0 && (!typescript || isTypeScript(file.path))) return file;
  const inside = directory();
  if (file === undefined || inside === undefined) return file ?? inside;
  // Before the compiler took this order it looked for TypeScript in the directory, and only then for JavaScript beside it.
  if (typescript && file.rank === 0 && isTypeScript(inside.path)) return { ...file, isGuess: true };
  return inside.rank < file.rank ? inside : file;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A manifest that is missing or cannot be read says nothing. */
function parseManifest(text: string | null): Manifest {
  try {
    const json: unknown = JSON.parse((text ?? '').replace(/^\uFEFF/, ''));
    return isObject(json) ? json : {};
  } catch {
    return {};
  }
}

const manifestOf = (repo: RepoView, state: State, path: string): Manifest => once(state.manifests, path, () => parseManifest(repo.readText(path)));

/** A path that a field of a manifest names. One from the root of the disk names nothing in the repository. */
const isPath = (value: unknown): value is string => typeof value === 'string' && value !== '' && !value.startsWith('/');

const asGuess = (found: Located | undefined): Located | undefined => found && { ...found, isGuess: true };

/** The file of a directory that is read when nothing names one. */
const indexOf = (repo: RepoView, dir: string, typescript: boolean): Located | undefined => locate(repo, pathsOf(posix.join(dir, 'index'), typescript, true));

/**
 * The file that a directory stands for: what its package.json names first, else its index. When the named file is not there,
 * all that can be found is what it may be built from, or what another tool reads.
 */
function entryOf(repo: RepoView, state: State, dir: string, typescript: boolean, inPackage: boolean): Located | undefined {
  const manifest = manifestOf(repo, state, posix.join(dir, 'package.json'));
  const at = (path: string): Located | undefined => {
    const base = posix.join(dir, path);
    return findFile(repo, base, typescript, () => indexOf(repo, base, typescript));
  };
  const typings = typescript ? [manifest['typings'], manifest['types']].filter(isPath) : [];
  const main = [manifest['main']].filter(isPath);
  const [named] = [...typings, ...main];
  const index = indexOf(repo, dir, typescript);
  const first = named === undefined ? index : at(named);
  // In what is imported by the name of a package the compiler looks for JavaScript only after it found no TypeScript, and never behind "types".
  const isTyped = (file: Located | undefined): boolean => file !== undefined && (!typescript || !inPackage || isTypeScript(file.path));
  if (isTyped(first)) return first;
  if (first && isTyped(index)) return index;
  if (first && typings.length === 0) return first;
  const sources = (paths: readonly string[]): (Located | undefined)[] => paths.flatMap((path) => [path, ...sourceTwins(path)].map(at));
  const others = [...sources(typings).filter(isTyped), ...sources([...main, manifest['module']].filter(isPath)), index];
  return asGuess(others.find(isTyped) ?? others.find((file) => file !== undefined));
}

interface Named {
  /** From the root of the package. Null where "exports" gives nothing: Node refuses the import there and looks no further. */
  path: string | null;
  isGuess: boolean;
}

/** Whether a path, joined to a directory, stays inside of it. */
const staysInside = (path: string): boolean => path !== '..' && !path.startsWith('../') && !path.startsWith('/');

/**
 * What a target of "exports" names under the conditions that hold, in the order in which it is written: the first is what the import gets. Without
 * `holds` every condition does. Which item of a list counts depends on the tool that reads it.
 */
function* namedBy(target: unknown, holds?: readonly string[], listed = false, depth = 0): Generator<Named, undefined> {
  if (Array.isArray(target)) {
    if (depth < MAX_NESTING) for (const item of target) yield* namedBy(item, holds, true, depth + 1);
  } else if (isObject(target)) {
    if (depth >= MAX_NESTING) return;
    for (const [condition, inner] of Object.entries(target)) {
      if (holds === undefined || holds.includes(condition)) yield* namedBy(inner, holds, listed, depth + 1);
    }
  } else {
    const path = typeof target === 'string' ? posix.normalize(target) : '..';
    // Node takes no target but "./" and a path without detours.
    yield staysInside(path) ? { path, isGuess: listed || target !== `./${path}` } : { path: null, isGuess: true };
  }
}

/** What "exports" holds for a subpath. Only a key equal to it is read: a pattern is not followed. */
function exportedAs(exports: unknown, sub: string): unknown {
  // "exports" without subpaths is what "." would hold.
  if (!isObject(exports) || !Object.keys(exports).some((key) => key.startsWith('.'))) return sub === '' ? exports : undefined;
  return sub.includes('*') ? undefined : exports[`.${sub}`];
}

/** `const x = require(spec)`, as the facts tell it. */
const isRequire = (imp: ImportFact): boolean => imp.alias !== undefined && imp.names.length === 0 && (imp.flags & EdgeFlag.dynamic) !== 0;
/** `import … from` and `export … from`: statements that only an ES module has. */
const isStatement = (imp: ImportFact): boolean => (imp.flags & EdgeFlag.dynamic) === 0;

/** The nearest package.json above a file: it says to which package the file belongs, and no other one does. */
function scopeOf(repo: RepoView, state: State, path: string): string | undefined {
  return once(state.scopes, posix.dirname(path), () => {
    for (let dir = posix.dirname(path); ; dir = posix.dirname(dir)) {
      const manifest = posix.join(dir, 'package.json');
      if (repo.files.has(manifest)) return manifest;
      if (dir === posix.dirname(dir)) return undefined;
    }
  });
}

/** What a package.json says that the ".js" files of its package are. */
function packageType(repo: RepoView, state: State, path: string): unknown {
  const scope = scopeOf(repo, state, path);
  return scope && manifestOf(repo, state, scope)['type'];
}

/**
 * Whether a file has a module.exports to hand out. An ES module has none: `require()` of it gives its namespace, in which "default"
 * is one name among the others. The facts do not tell `module.exports = x` from `export default x`, so the file is judged
 * as Node judges it: by the ending of its name, by its statements, by the package.json above it.
 */
function isCommonJS(repo: RepoView, state: State, path: string): boolean {
  if (path.endsWith('.cjs')) return true;
  if (!path.endsWith('.js') && !path.endsWith('.jsx')) return false;
  return once(state.commonJS, path, () => !repo.files.get(path)?.imports.some(isStatement) && packageType(repo, state, path) !== 'module');
}

/** The conditions "import" and "require" that an import may stand for, the likelier one first. */
function kindsOf(repo: RepoView, state: State, from: string, imp: ImportFact): string[] {
  // const x = require(), const { a } = require(), import x = require()
  if (imp.alias !== undefined || (!isStatement(imp) && imp.names.length > 0)) return ['require'];
  const typescript = isTypeScript(from);
  const isModule = typescript ? from.endsWith('.mts') || packageType(repo, state, from) === 'module' : isStatement(imp) || !isCommonJS(repo, state, from);
  if (isModule) return ['import'];
  // The compiler makes a call of require() of a statement, but for a bundler. A nameless import() and a nameless require() are one fact.
  if (isStatement(imp) && from.endsWith('.cts')) return ['require'];
  return typescript ? ['import', 'require'] : ['require', 'import'];
}

/** The conditions of "exports" that hold for an import of one of these kinds, once for everybody who may read it. */
const readingsOf = (kinds: readonly string[], typescript: boolean): string[][] =>
  kinds.flatMap((kind) =>
    typescript
      ? [['types', 'node', kind, 'module', 'default'], ['types', kind, 'default']]
      : [['node', kind, 'module', 'default'], ['node', 'module-sync', kind, 'default']],
  );

/** The sources that a built file may stand for: `dist/a.js` is built from `src/a.ts`. All paths are from the root of the package. */
function sourceTwins(built: string): string[] {
  const dirs = built.split('/');
  const output = dirs.findIndex((dir, i) => i < dirs.length - 1 && OUTPUT_DIRS.includes(dir));
  if (output >= 0) dirs[output] = 'src';
  const path = dirs.join('/');
  const ending = OUTPUT_ENDINGS.find((candidate) => path.endsWith(candidate));
  if (ending !== undefined) return SOURCE_ENDINGS.map((source) => path.slice(0, -ending.length) + source);
  return output >= 0 ? [path] : [];
}

/** A subpath that goes up or stays in place on its way. Where it ends is no question of the package: it may be outside of it. */
const isDetour = (sub: string): boolean => sub.split('/').some((step) => step === '.' || step === '..');

/** The file that a target of "exports" gives for an import. `readings` are the conditions that hold for it, once for everybody who may read it: the first is followed. */
function offered(repo: RepoView, root: string, target: unknown, typescript: boolean, readings: readonly string[][]): Located | undefined {
  const [followed, ...others] = readings;
  const named = [...namedBy(target, followed)];
  const first = named[0]?.path;
  // Who gets nothing has no import that works, and takes no other file.
  const isAgreed = others.every((holds) => (namedBy(target, holds).next().value?.path ?? first) === first);
  const find = (paths: readonly string[]): string | undefined => paths.map((path) => posix.join(root, path)).find((path) => repo.files.has(path));
  for (const [i, { path, isGuess }] of [...named, ...namedBy(target)].entries()) {
    if (path === null) continue;
    const file = find((typescript && meantBy(path)) || [path]);
    if (file !== undefined) return { path: file, rank: 0, isGuess: isGuess || i > 0 || named.length === 0 || !isAgreed };
    const twin = find(sourceTwins(path));
    if (twin !== undefined) return { path: twin, rank: 2, isGuess: true };
  }
  return undefined;
}

/** What a path of an import means, seen from a directory. One that ends in a slash, "." or ".." can only mean a directory. */
function atPath(repo: RepoView, state: State, dir: string, path: string, typescript: boolean, inPackage: boolean): Located | undefined {
  const base = posix.join(dir, path).replace(/\/$/, '');
  const directory = (): Located | undefined => entryOf(repo, state, base, typescript, inPackage);
  return /(^|\/)\.{0,2}$/.test(path) ? directory() : findFile(repo, base, typescript, directory);
}

/** The file that a package of the repository gives for a subpath of it: '/a' for "name/a", '' for the package itself. */
function fileOf(repo: RepoView, state: State, root: string, sub: string, from: string, imp: ImportFact): Located | undefined {
  if (isDetour(sub)) return undefined;
  const typescript = isTypeScript(from);
  const kinds = kindsOf(repo, state, from, imp);
  return once(state.offers, [root, sub, typescript, ...kinds].join('\0'), () => {
    const { exports } = manifestOf(repo, state, posix.join(root, 'package.json'));
    const isLimited = exports !== undefined && exports !== null;
    const given = isLimited ? offered(repo, root, exportedAs(exports, sub), typescript, readingsOf(kinds, typescript)) : undefined;
    if (given) return given;
    const usual = atPath(repo, state, root, sub, typescript, true);
    // What "exports" does not offer Node refuses, and nobody but this looks under src/.
    return usual && !isLimited ? usual : asGuess(usual ?? atPath(repo, state, posix.join(root, 'src'), sub, typescript, true));
  });
}

/** The package that a bare specifier names; undefined for what cannot name one: "#x", "/x", "~/x", "@/x", "@scope", "$lib/x", "_app/x", "raw-loader!./x". */
function packageName(spec: string): string | undefined {
  const [first = '', second = ''] = spec.split('/');
  if (!first.startsWith('@')) return NAME.test(first) && !first.startsWith('_') ? first : undefined;
  return NAME.test(first.slice(1)) && NAME.test(second) ? `${first}/${second}` : undefined;
}

function resolveSpec(repo: RepoView, state: State, from: string, imp: ImportFact): LinkedTarget {
  const { spec } = imp;
  const none: LinkedTarget = { to: { t: 'none' }, prov: 'syntax', detail: spec };
  const file = (path: string, prov: Provenance): LinkedTarget => ({ to: { t: 'file', path }, prov });

  if (/^\.\.?(\/|$)/.test(spec)) {
    const at = (path: string): Located | undefined => atPath(repo, state, posix.dirname(from), path, isTypeScript(from), false);
    // What stands behind "?" or "#" is for the bundler, unless a file is called so.
    const found = at(spec) ?? at(spec.replace(/[?#].*$/s, ''));
    return found === undefined ? none : file(found.path, found.isGuess ? 'heuristic' : 'resolved');
  }
  const scheme = SCHEME.exec(spec)?.[1];
  if (scheme === 'npm' || scheme === 'jsr') {
    // The specifier asks a registry for a version, which is no part of the name. Whether a package of the repository answers it is not decided here.
    const name = packageName(spec.slice(scheme.length + 1).replace(/(?!^)@[^/]*/, ''));
    return name === undefined ? none : { to: { t: 'module', name, eco: scheme }, prov: 'syntax', detail: spec };
  }
  const runtime = (name: string): LinkedTarget => ({ to: { t: 'module', name, eco: name }, prov: 'syntax', detail: spec });
  if (scheme !== undefined) return NO_MODULES.includes(scheme) ? none : runtime(scheme);
  const isBuiltin = builtinModules.includes(spec);
  const name = packageName(spec);
  if (name === undefined) return isBuiltin ? runtime('node') : none;
  const evidence = name === spec ? {} : { detail: spec };

  const listed = state.modules.named(name, 'npm', from);
  const scope = scopeOf(repo, state, from);
  const own = scope === undefined ? {} : manifestOf(repo, state, scope);
  // By "exports" Node leads a file to the package that the file itself belongs to. To any other one, and without "exports", only the links of a workspace lead.
  const isSelf = own['name'] === name && own['exports'] !== undefined && own['exports'] !== null;
  const root = isSelf ? posix.dirname(scope!) : listed?.module.root;
  // Node loads its own module of a name before any package: only a bundler gives the package of the repository.
  const isGuess = isBuiltin || (!isSelf && (listed?.isGuess === true || listed?.module.manifest === scope));
  const prov = isGuess ? 'heuristic' : 'resolved';
  const found = root === undefined ? undefined : fileOf(repo, state, root, spec.slice(name.length), from, imp);
  if (found) return file(found.path, found.isGuess ? 'heuristic' : prov);
  if (listed) return { to: { t: 'module', name, eco: 'npm' }, prov, ...evidence };
  if (isBuiltin) return runtime('node');
  // Node looks for the name nowhere else once the package that has it does not offer the path.
  return isSelf ? none : { to: { t: 'module', name, eco: 'npm' }, prov: 'syntax', ...evidence };
}

/** Where an import of a file leads. */
const sourceOf = (repo: RepoView, state: State, from: string, imp: ImportFact): LinkedTarget =>
  once(once(state.sources, from, () => new Map()), imp, () => resolveSpec(repo, state, from, imp));

function add<V>(lists: Map<string, V[]>, name: string, value: V): void {
  const list = lists.get(name);
  if (list) list.push(value);
  else lists.set(name, [value]);
}

function namesOf(repo: RepoView, state: State, path: string): Names {
  return once(state.names, path, () => {
    const names: Names = { declared: new Map(), exported: new Map(), bound: new Map(), passed: new Map(), stars: [] };
    const facts = repo.files.get(path);
    for (const def of facts?.defs ?? []) if (def.parent === -1) add(names.declared, def.name, def);
    for (const { name, local } of facts?.exports ?? []) add(names.exported, name, local);
    for (const imp of facts?.imports ?? []) {
      // An import in a function body binds nothing that the file could hand on.
      if (imp.flags & EdgeFlag.lazy) continue;
      const isReexport = (imp.flags & EdgeFlag.reexport) !== 0;
      for (const { name, alias } of imp.names) add(isReexport ? names.passed : names.bound, alias ?? name, { imp, name });
      if (!isReexport && imp.alias !== undefined) add(names.bound, imp.alias, { imp });
      if (!isReexport || !(imp.flags & EdgeFlag.star) || imp.names.length > 0) continue;
      const { to, prov } = sourceOf(repo, state, path, imp);
      // What a package has is not known.
      if (to.t === 'file') names.stars.push({ path: to.path, prov });
    }
    return names;
  });
}

const wholeFile = (path: string): Found => ({ to: { t: 'file', path }, prov: 'resolved' });
/** The search ended in a file that should have the name. */
const missingIn = (path: string, name: string): Found => ({ ...wholeFile(path), detail: name, partial: true });
/** A guess on the way makes a guess of whatever is found behind it. */
const behind = <T extends Found | null>(step: Provenance, found: T): T => (found && step === 'heuristic' ? { ...found, prov: step } : found);

/**
 * What a file exports under a name, by the name that it has for it itself. CommonJS can give one name several values: the last one in the text
 * stays, if every line runs.
 */
function given(names: Names, name: string): { local: string; prov: Provenance } | undefined {
  const locals = names.exported.get(name);
  if (locals === undefined) return undefined;
  const last = locals.at(-1)!;
  const isOnly = locals.every((local) => local === last) && (last === name || !names.declared.get(name)?.some(isExported));
  return { local: last, prov: isOnly ? 'resolved' : 'heuristic' };
}

/** `const api = require('./api'); module.exports = api`: the imports of what a CommonJS file hands on as its own exports. */
function handedOn(names: Names): ImportFact[] {
  const module = given(names, 'default');
  const bound = module && names.bound.get(module.local);
  return bound?.filter(({ imp, name }) => name === undefined && isRequire(imp)).map(({ imp }) => imp) ?? [];
}

/**
 * The names that a CommonJS file hangs on what it assigns to module.exports: `exports = module.exports = f`, `exports.a = b`.
 * Who requires the file reads them behind the name of what it got: `x.a` beside `x`.
 */
function hungOn(repo: RepoView, state: State, path: string): string[] {
  const hung = new Set<string>();
  const files = new Set([path]);
  // More files come to the set on the way.
  for (const file of files) {
    const names = namesOf(repo, state, file);
    const handedOut = names.exported.get('default') ?? [];
    for (const name of names.exported.keys()) hung.add(name);
    // `module.exports = function f() {}` marks the declaration of what is handed out, and that hangs nothing on itself.
    for (const [name, defs] of names.declared) if (defs.some(isExported) && !handedOut.includes(name)) hung.add(name);
    for (const imp of handedOn(names)) {
      const { to } = sourceOf(repo, state, file, imp);
      if (to.t === 'file') files.add(to.path);
    }
  }
  hung.delete('default');
  return [...hung];
}

/** Of several declarations of one name the one without a suffix is meant; when all have one, the first of them is a guess. */
function declaration(names: Names, file: string, name: string, counts: (def: DefFact) => boolean = () => true): Found | null {
  const all = (names.declared.get(name) ?? []).filter(counts);
  const plain = all.find((def) => !hasSuffix(def));
  const chosen = plain ?? all[0];
  if (chosen === undefined) return null;
  return { to: { t: 'sym', file, sym: chosen.sym }, prov: plain || all.length === 1 ? 'resolved' : 'heuristic' };
}

/**
 * A declaration that the file does not mark as exported, where the search for the name ended. An ES module shows it to nobody. A declaration
 * file exports what it declares without a mark, and CommonJS has more ways to export than are read.
 */
function keptBack(repo: RepoView, state: State, file: string, name: string): Found | null {
  if (!/\.d\.[mc]?ts$/.test(file) && !isCommonJS(repo, state, file)) return null;
  return behind('heuristic', declaration(namesOf(repo, state, file), file, name, (def) => !isExported(def)));
}

/** A name that is looked up in a file. */
interface Question {
  path: string;
  name: string;
}

/** What an import takes from a file: the answer to a question. When there is none, or nothing to ask, it is `otherwise`. */
interface Taken {
  ask?: Question;
  otherwise: Found | null;
}

/** Whether an import takes what a CommonJS file assigns to module.exports: `const x = require()` does, and in Node a default import. */
function takesModule(repo: RepoView, state: State, path: string, imp: ImportFact, name?: string): boolean {
  return (name === undefined ? isRequire(imp) : name === 'default' && isStatement(imp)) && isCommonJS(repo, state, path);
}

/** What an import takes from the file it names: a name of that file, '*' for the file as a whole, or with no name what its alias stands for. */
function taken(repo: RepoView, state: State, path: string, imp: ImportFact, name?: string): Taken & { otherwise: Found } {
  // The facts call it the default export. A file that assigns nothing there hands out all that it exports.
  if (takesModule(repo, state, path, imp, name)) return { ask: { path, name: 'default' }, otherwise: wholeFile(path) };
  // What is no script is its own default export.
  if (name === undefined || name === '*' || (name === 'default' && !SCRIPT.test(path))) return { otherwise: wholeFile(path) };
  return { ask: { path, name }, otherwise: keptBack(repo, state, path, name) ?? missingIn(path, name) };
}

const isAnswer = (found: Found | null): found is Found => found !== null && !found.partial;
/** Equal for candidates that say the same. */
const sayingOf = (found: Found | null): string => (found ? `${keyOf(found.origin ?? found.to)}\0${found.partial ? found.detail : ''}` : '');

/**
 * Of several candidates for one name: the first that leads somewhere, else the first that says where the name should be.
 * An import that finds nothing fails where it runs, and the next one counts. Taking one of several that differ is a guess.
 */
function choose(candidates: readonly (Found | null)[]): Found | null {
  const chosen = candidates.find(isAnswer) ?? candidates.find((found) => found !== null) ?? null;
  const differ = new Set(candidates.map(sayingOf)).size > 1;
  return chosen && differ ? { ...chosen, prov: 'heuristic' } : chosen;
}

/** The same for stars. One that ended without the name, as a cycle back into the file does, says nothing against one that found it. */
function chooseStar(candidates: readonly (Found | null)[]): Found | null {
  const answers = candidates.filter(isAnswer);
  return answers.length > 0 ? choose(answers) : (candidates.find((found) => found !== null) ?? null);
}

/** Whether a file can answer for a name. Most of those behind a barrel do not know it and lead nowhere: they are not worth a visit. */
const mayHave = (names: Names, name: string): boolean =>
  names.exported.has(name) || names.declared.has(name) || names.passed.has(name) || names.stars.length > 0 || handedOn(names).length > 0;

/** The way to what a file has under a name: the steps into other files, and what follows from what they lead to. */
interface Way {
  steps: (Taken & { prov: Provenance })[];
  sum: (found: readonly (Found | null)[]) => Found | null;
}

/** The way to what a file gives to those who import a name from it, or to null when it does not have the name. */
function wayTo(repo: RepoView, state: State, { path, name }: Question): Way {
  const names = namesOf(repo, state, path);
  const through = ({ imp, name }: Bound): Way['steps'][number] => {
    const { to, prov } = sourceOf(repo, state, path, imp);
    if (to.t === 'file') return { ...taken(repo, state, to.path, imp, name), prov };
    return { otherwise: to.t === 'none' ? null : { ...wholeFile(path), origin: to }, prov };
  };

  const value = given(names, name);
  if (value) {
    // The own name stands for a declaration, or for what the file imports under it where it is loaded.
    const declared = declaration(names, path, value.local);
    return {
      steps: (names.bound.get(value.local) ?? []).map(through),
      // The file says that it has the name. Where its own name for it leads nowhere, the name is missing here, and no namesake is meant.
      sum: (found) => behind(value.prov, choose(declared ? [declared, ...found] : found) ?? missingIn(path, name)),
    };
  }
  // Without the mark of an export a declaration is a name of the file's own scope only.
  const declared = declaration(names, path, name, isExported);
  if (declared) return { steps: [], sum: () => declared };
  const passed = names.passed.get(name);
  if (passed) return { steps: passed.map(through), sum: choose };
  // `export * from` never passes the default export on, and module.exports has no name of its own.
  if (name === 'default') return { steps: [], sum: () => null };
  const module = given(names, 'default');
  if (module && isCommonJS(repo, state, path)) return { steps: handedOn(names).map((imp) => through({ imp, name })), sum: (found) => behind(module.prov, choose(found)) };
  const stars = names.stars.filter((star) => mayHave(namesOf(repo, state, star.path), name));
  // A file without the name is no candidate.
  return { steps: stars.map((star) => ({ ask: { path: star.path, name }, otherwise: null, prov: star.prov })), sum: chooseStar };
}

/**
 * What a file gives for a name. Where the way leads back to a question that is still open it ends. The open questions are kept on a list of
 * their own: a chain of files can be longer than the stack of calls is deep.
 */
function lookup(repo: RepoView, state: State, first: Question): Found | null {
  const keyed = ({ path, name }: Question): string => `${path}\0${name}`;
  return once(state.found, keyed(first), () => {
    const answers = new Map<string, Found | null>();
    const open: (Way & { key: string; found: (Found | null)[] })[] = [];
    const visit = (question: Question): void => {
      const key = keyed(question);
      answers.set(key, null);
      open.push({ key, found: [], ...wayTo(repo, state, question) });
    };
    visit(first);
    for (let last = open.at(-1); last !== undefined; last = open.at(-1)) {
      const { key, steps, sum, found } = last;
      const step = steps[found.length];
      if (step === undefined) {
        answers.set(key, sum(found));
        open.pop();
      } else if (step.ask && !answers.has(keyed(step.ask))) {
        visit(step.ask);
      } else {
        found.push(behind(step.prov, (step.ask && answers.get(keyed(step.ask))) ?? step.otherwise));
      }
    }
    return answers.get(keyed(first))!;
  });
}

const edgeTo = ({ to, prov, detail }: Found): LinkedTarget => ({ to, prov, ...(detail !== undefined && { detail }) });

/** A name is as certain as what it leads to; only a guess has to be marked. */
const bind = (local: string, { to, prov, partial, origin }: Found): Binding => ({
  local,
  to: origin ?? to,
  ...(prov === 'heuristic' && { prov }),
  ...(partial && { partial }),
});

export const ecmascriptResolver: ImportResolver<State> = {
  id: 'ecmascript',

  prepare: (repo) => ({
    modules: indexModules(repo.modules),
    manifests: new Map(),
    scopes: new Map(),
    commonJS: new Map(),
    offers: new Map(),
    sources: new Map(),
    names: new Map(),
    found: new Map(),
  }),

  link(from, imp, repo, state) {
    const source = sourceOf(repo, state, from, imp);
    /** What the import brings: under a name of its source, or with no name under its alias. */
    const brought = (name?: string): Found => {
      if (source.to.t !== 'file') return source;
      const { ask, otherwise } = taken(repo, state, source.to.path, imp, name);
      return behind(source.prov, (ask && lookup(repo, state, ask)) ?? otherwise);
    };
    /** The names that are read behind a name of the import, when that stands for what the file hands out and not for the file. */
    const bindHung = (local: string, name?: string): void => {
      if (source.to.t !== 'file' || !takesModule(repo, state, source.to.path, imp, name)) return;
      if (lookup(repo, state, { path: source.to.path, name: 'default' }) === null) return;
      for (const hung of hungOn(repo, state, source.to.path)) bindings.push(bind(`${local}.${hung}`, brought(hung)));
    };
    const reexport = (imp.flags & EdgeFlag.reexport) !== 0;
    // What a file re-exports is a name for those who look into it, not for the file itself.
    const reach = reexport ? { reach: 'importers' as const } : {};
    const targets: LinkedTarget[] = [];
    const bindings: Binding[] = [];

    if (imp.names.length === 0) {
      targets.push(edgeTo(brought()));
      // Every name of nothing is no name.
      if (reexport && imp.flags & EdgeFlag.star && source.to.t !== 'none') bindings.push({ ...bind('*', source), ...reach });
    }
    for (const { name, alias, typeOnly } of imp.names) {
      const found = brought(name);
      targets.push(typeOnly ? { ...edgeTo(found), flags: EdgeFlag.typeOnly } : edgeTo(found));
      const local = alias ?? name;
      // '*' as a binding would mean every name of the target.
      if (local !== '*') bindings.push({ ...bind(local, found), ...reach });
      if (!reexport) bindHung(local, name);
    }
    if (imp.alias !== undefined && !reexport) {
      bindings.push(bind(imp.alias, brought()));
      bindHung(imp.alias);
    }
    return { targets, bindings };
  },
};
