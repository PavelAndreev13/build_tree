import { posix } from 'node:path';
import { declaredName } from '../../manifests/index.ts';
import type { ImportResolver, LinkedTarget, RepoView } from '../../types.ts';

/** `v2` and up: semantic import versioning never puts `v0` or `v1` into a path, so those are package directories. */
const MAJOR_VERSION = /^v([2-9]|[1-9]\d+)$/;
/** Go forbids these in an import path inside a module: empty, relative and rooted. */
const NOT_A_PACKAGE_PATH = /^(\.\.?)?(\/|$)/;
/** Package names a directory may hold beside the one that importers get. */
const NOT_IMPORTABLE = new Set(['main', 'documentation']);

interface GoModule {
  /** Module path: what import specifiers of its packages start with. */
  path: string;
  root: string;
  requires: string[];
}

interface State {
  modules: GoModule[];
  /** Directories with .go files of their own -> the package name those declare, if any does. */
  packages: Map<string, string | undefined>;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Whether the import path `spec` is `path` itself or lies below it. */
const isWithin = (spec: string, path: string): boolean => spec === path || spec.startsWith(`${path}/`);

function parseGoMod(text: string): { module: string | undefined; requires: string[] } {
  let module: string | undefined;
  const requires: string[] = [];
  let block = '';
  for (const raw of text.split('\n')) {
    // Neither module paths nor versions can contain "//", so it always starts a comment.
    const line = raw.replace(/\/\/.*/, '').trim();
    const opened = /^(\w+)\s*\($/.exec(line);
    if (opened) {
      block = opened[1]!;
      continue;
    }
    if (line === ')') {
      block = '';
      continue;
    }
    const [, verb, rest] = block ? [line, block, line] : (/^(\w+)\s+(.*)$/.exec(line) ?? []);
    const word = /^(?:"([^"]*)"|`([^`]*)`|([^\s"`]+))/.exec(rest ?? '');
    const path = word?.[1] ?? word?.[2] ?? word?.[3];
    if (!path) continue;
    if (verb === 'module') module = path;
    else if (verb === 'require') requires.push(path);
  }
  return { module, requires };
}

function modulesOf(repo: RepoView): GoModule[] {
  const read = (path: string) => parseGoMod(repo.readText(path) ?? '');
  const declared = repo.modules
    .filter((module) => module.eco === 'go')
    .map((module) => ({
      path: declaredName(module),
      root: module.root,
      // `deps` leaves out indirect requirements, which still tell where a module path ends.
      requires: [...new Set([...module.deps, ...read(module.manifest).requires])],
    }));
  if (declared.length > 0) return declared;

  return [...repo.files.keys()]
    .filter((path) => posix.basename(path) === 'go.mod')
    .flatMap((manifest) => {
      const { module, requires } = read(manifest);
      const root = posix.dirname(manifest);
      return module === undefined ? [] : [{ path: module, root: root === '.' ? '' : root, requires }];
    });
}

function packagesOf(repo: RepoView): State['packages'] {
  const declared = new Map<string, Map<string, number>>();
  for (const [path, facts] of repo.files) {
    if (!path.endsWith('.go')) continue;
    const dir = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    let counts = declared.get(dir);
    if (!counts) declared.set(dir, (counts = new Map()));
    // An external test package (`x_test`) lives in the directory but is never what an import gets.
    if (facts.pkg !== undefined && !path.endsWith('_test.go')) counts.set(facts.pkg, (counts.get(facts.pkg) ?? 0) + 1);
  }
  return new Map(
    [...declared].map(([dir, counts]) => {
      const names = [...counts.keys()];
      const importable = names.filter((name) => !NOT_IMPORTABLE.has(name));
      const [best] = (importable.length ? importable : names).sort((a, b) => counts.get(b)! - counts.get(a)! || cmp(a, b));
      return [dir, best];
    }),
  );
}

/** The name a package is usually known by, judging from its import path alone. */
function nameFromPath(spec: string): string {
  const segments = spec.split('/');
  if (segments.length > 1 && MAJOR_VERSION.test(segments.at(-1)!)) segments.pop();
  // gopkg.in writes the version as a suffix: "yaml.v3".
  return segments.at(-1)!.replace(/\.v\d+$/, '');
}

/** The module whose directory holds the file, the innermost one if several do. */
function ownerOf(state: State, from: string): GoModule | undefined {
  let owner: GoModule | undefined;
  for (const module of state.modules) {
    if (module.root !== '' && !from.startsWith(`${module.root}/`)) continue;
    if (owner === undefined || module.root.length > owner.root.length) owner = module;
  }
  return owner;
}

function externalName(state: State, owner: GoModule | undefined, spec: string): string {
  const segments = spec.split('/');
  // Only the standard library (and the pseudo-package "C") has no host name in front.
  if (!segments[0]!.includes('.')) return spec;
  const requires = owner ? owner.requires : state.modules.flatMap((module) => module.requires);
  const required = requires.filter((path) => isWithin(spec, path)).sort((a, b) => b.length - a.length)[0];
  return required ?? segments.slice(0, 3).join('/');
}

function resolveSpec(state: State, from: string, spec: string): { target: LinkedTarget; name: string } {
  const name = nameFromPath(spec);
  const none: LinkedTarget = { to: { t: 'none' }, prov: 'syntax', detail: spec };
  if (NOT_A_PACKAGE_PATH.test(spec)) return { target: none, name };

  const owner = ownerOf(state, from);
  const matching = state.modules
    .filter((module) => isWithin(spec, module.path))
    // Longest module path first; among copies of one module, the one that holds the importing file.
    .sort((a, b) => b.path.length - a.path.length || Number(b === owner) - Number(a === owner) || cmp(a.root, b.root));
  const [module] = matching;
  if (module) {
    const dir = [module.root, spec.slice(module.path.length + 1)].filter(Boolean).join('/');
    if (!state.packages.has(dir)) return { target: none, name };
    return { target: { to: { t: 'dir', path: dir }, prov: 'resolved' }, name: state.packages.get(dir) ?? name };
  }

  const external = externalName(state, owner, spec);
  const evidence = external === spec ? {} : { detail: spec };
  return { target: { to: { t: 'module', name: external, eco: 'go' }, prov: 'syntax', ...evidence }, name };
}

export const goResolver: ImportResolver<State> = {
  id: 'go',

  prepare: (repo) => ({ modules: modulesOf(repo), packages: packagesOf(repo) }),

  link(from, imp, _repo, state) {
    const { target, name } = resolveSpec(state, from, imp.spec);
    const local = imp.alias === '.' ? '*' : (imp.alias ?? name);
    // An unresolved import still binds its name, so that no namesake is guessed in its place.
    const bindings = local === '_' || local === '' ? [] : [{ local, to: target.to }];
    return { targets: [target], bindings };
  },
};
