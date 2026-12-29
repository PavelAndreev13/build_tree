import { posix } from 'node:path';
import { declaredName } from '../../manifests/index.ts';
import type { ImportResolver, LinkedTarget, ModuleFact, Provenance, RepoView, Target } from '../../types.ts';
import { compare, dirOf, push, sharedDirs } from '../common.ts';
import { APPLE_MODULES } from './apple-modules.ts';
import { C_HEADERS, CPP_HEADERS } from './standard-headers.ts';

/**
 * Includes of C, C++ and Objective-C. Where a compiler searches for headers is told to it by the build, and the build is not read
 * here. So only the folder of the including file is certain, where quotes always begin; every other header that is found is a guess.
 * A module (`@import`) is certain when a Swift package or a module map declares it.
 */

interface State {
  files: RepoView['files'];
  dirs: RepoView['dirs'];
  /** Files by their name without the folder, the shortest path first. */
  named: Map<string, string[]>;
  /** What `endingWith` knows by now, by specifier. */
  endings: Map<string, Map<string, string[]>>;
  /** Targets of the Swift packages, by the name they have for Clang. */
  swiftTargets: Map<string, Declared[]>;
  /** The folders of all these targets. */
  swiftFolders: Set<string>;
  /** For a target called like a module of Apple the folders of the targets that are built with it, and how sure that is. */
  namesakes: Map<string, Map<string, Provenance>>;
  /** The pods whose sources are in the repository, by the name they have for Clang. */
  pods: Set<string>;
  /** The modules that the files module.modulemap describe. */
  mapped: Map<string, Declared[]>;
  /** Folders of the frameworks of the repository, those of the surest source first. */
  frameworks: Map<string, string[]>;
}

/** What the import of a module leads to, and a path in the folder of the module. */
interface Declared {
  at: string;
  target: LinkedTarget;
}

/** An import with what the rules want to know about it. */
interface Ask {
  from: string;
  /** As written: what an answer shows as evidence. */
  written: string;
  /** The specifier with slashes only. */
  spec: string;
  /** Its first name: that of a framework, a package or a module. */
  first: string;
  /** What follows the first name; '' when nothing does. */
  rest: string;
  state: State;
}

/** Undefined: the rule does not apply, the next one is asked. */
type Rule = (ask: Ask) => LinkedTarget | undefined;

const certain = (to: Target): LinkedTarget => ({ to, prov: 'resolved' });
const guess = (to: Target): LinkedTarget => ({ to, prov: 'heuristic' });
const nowhere = ({ written }: Ask): LinkedTarget => ({ to: { t: 'none' }, prov: 'syntax', detail: written });
const external = (name: string, { written }: Ask): LinkedTarget => ({
  to: { t: 'module', name }, prov: 'syntax', ...(written === name ? {} : { detail: written }),
});
const fileAt = (path: string): Target => ({ t: 'file', path });
const folderAt = (path: string): Target => ({ t: 'dir', path });

function askOf(from: string, written: string, form: string | undefined, state: State): Ask {
  const spec = written.replaceAll('\\', '/');
  const [first] = spec.split(form === 'module' ? '.' : '/', 1) as [string];
  return { from, written, spec, first, rest: spec.slice(first.length + 1), state };
}

function answer(rules: readonly Rule[], ask: Ask): LinkedTarget {
  for (const rule of rules) {
    const target = rule(ask);
    if (target) return target;
  }
  return nowhere(ask);
}

/** A path of the repository; undefined when it is absolute or leaves the repository. */
function join(folder: string, spec: string): string | undefined {
  const path = posix.join(folder, spec);
  return spec.startsWith('/') || path === '..' || path.startsWith('../') ? undefined : path;
}

/** Whether every folder that a path goes through is there: a system walks a path name by name, also where `..` leaves a folder again. */
function isWalkable(folder: string, spec: string, { dirs }: State): boolean {
  let at = folder;
  return spec.split('/').slice(0, -1).every((name) => dirs.has((at = posix.join(at, name).replace(/^\.$/, ''))));
}

/** The folder of a file and those above it, up to the root. */
function foldersAround(path: string): string[] {
  const folders: string[] = [];
  let folder = path;
  do folders.push((folder = dirOf(folder)));
  while (folder !== '');
  return folders;
}

/** For a folder the first three files at any depth below it: one may be the file that asks, and two more tell that there are several. */
type FilesBelow = ReadonlyMap<string, readonly string[]>;
const NOTHING_BELOW: FilesBelow = new Map();

/** The files whose path ends with the specifier, by the folders above them. */
function endingWith(spec: string, state: State): FilesBelow {
  const ending = posix.normalize(spec);
  const candidates = state.named.get(posix.basename(ending));
  if (!candidates) return NOTHING_BELOW;
  let below = state.endings.get(ending);
  if (below) return below;
  state.endings.set(ending, (below = new Map()));
  for (const path of candidates) {
    if (!`/${path}`.endsWith(`/${ending}`)) continue;
    for (const folder of foldersAround(path)) if ((below.get(folder)?.length ?? 0) < 3) push(below, folder, path);
  }
  return below;
}

/** Of several declarations of one name the nearest to the file that asks, which is a guess. */
function nearest(declared: readonly Declared[] | undefined, from: string): Declared | undefined {
  if (!declared || declared.length === 1) return declared?.[0];
  const [first] = [...declared].sort((a, b) => sharedDirs(from, b.at) - sharedDirs(from, a.at));
  return { ...first!, target: guess(first!.target.to) };
}

// ---------------------------------------------------------------------------------------------------------------
// Rules

const besideTheFile: Rule = (ask) => {
  const path = join(dirOf(ask.from), ask.spec);
  if (path === undefined) return nowhere(ask);
  return ask.state.files.has(path) && isWalkable(dirOf(ask.from), ask.spec, ask.state) ? certain(fileAt(path)) : undefined;
};

const inFoldersAbove: Rule = ({ from, spec, state }) => {
  const path = posix.normalize(spec);
  const tail = path.replace(/^(\.\.\/)+/, '');
  const below = endingWith(tail, state);
  if (below.size === 0) return undefined;
  for (const folder of foldersAround(from)) {
    // Where no file below the folder ends with the path, none is found, unless `..` leads out of the folder.
    if (tail === path && !below.has(folder)) continue;
    for (const place of ['.', 'include', 'src']) {
      const candidate = join(folder === '' ? place : `${folder}/${place}`, path);
      if (candidate !== undefined && candidate !== from && state.files.has(candidate)) return guess(fileAt(candidate));
    }
  }
  return undefined;
};

/** The nearest file that ends with the specifier; several that are equally near leave the import open. */
const bySameEnding: Rule = (ask) => {
  const below = endingWith(ask.spec, ask.state);
  for (const folder of foldersAround(ask.from)) {
    const [found, another] = (below.get(folder) ?? []).filter((path) => path !== ask.from);
    if (found !== undefined) return another === undefined ? guess(fileAt(found)) : nowhere(ask);
  }
  return undefined;
};

const inStandardLibrary = (names: ReadonlySet<string>): Rule => (ask) => (names.has(ask.spec) ? external('std', ask) : undefined);

/** Texts that are no name of a package: the beginnings of paths, with the letter of a drive or without. */
const NOT_A_PACKAGE = /^(\.\.?|[A-Za-z]:)?$/;
const asPackage: Rule = (ask) => (NOT_A_PACKAGE.test(ask.first) ? undefined : external(ask.first, ask));

/** Rules that need a path: the name of a header alone says too little. */
const withPath = (...rules: Rule[]): Rule[] => rules.map((rule) => (ask) => (ask.rest === '' ? undefined : rule(ask)));

/**
 * How sure it is that a target of a Swift package stands in for the module of Apple with the same name. Undefined: it does not,
 * because the manifests build the file without it. An Xcode project may take in any package, and nothing says which.
 */
function insteadOfApple({ from, first, state }: Ask): Provenance | undefined {
  const users = state.namesakes.get(first);
  if (!users) return undefined;
  const own = foldersAround(from).find((folder) => state.swiftFolders.has(folder));
  return own === undefined ? 'heuristic' : users.get(own);
}

/** Directories named Network or Charts are common, and none of them replaces a framework of the system: only a manifest can. */
const ofApple: Rule = (ask) =>
  (APPLE_MODULES.has(ask.first) && !ask.state.pods.has(ask.first) && !insteadOfApple(ask) ? external(ask.first, ask) : undefined);

const foldersOfFramework = ({ first, state }: Ask): readonly string[] => state.frameworks.get(clangName(first)) ?? [];

/** Built, a framework has all its headers in one folder; in the sources they lie wherever the authors want. */
function headerOfFramework(header: string, ask: Ask): LinkedTarget | undefined {
  const below = endingWith(header, ask.state);
  for (const folder of foldersOfFramework(ask)) {
    const path = below.get(folder)?.find((candidate) => candidate !== ask.from);
    if (path !== undefined) return guess(fileAt(path));
  }
  return undefined;
}

/** A framework that has not the header leaves the import open, unless Apple has a framework of this name too. */
const inFramework: Rule = (ask) =>
  headerOfFramework(ask.rest, ask) ?? (foldersOfFramework(ask).length > 0 && !APPLE_MODULES.has(ask.first) ? nowhere(ask) : undefined);

/** In C and C++ a folder with a header of its own name, like `sys/sys.h`, is no sign of a framework. */
const inDeclaredFramework: Rule = (ask) => {
  const name = clangName(ask.first);
  const isDeclared = ask.state.swiftTargets.has(name) || ask.state.pods.has(name);
  return isDeclared || foldersOfFramework(ask).some((folder) => folder.endsWith('.framework')) ? inFramework(ask) : undefined;
};

/**
 * `Billing-Swift.h` is written by the Swift compiler: it stands for the declarations of the Swift module Billing.
 * A framework that was checked in as it was built has the file itself.
 */
const bySwiftCompiler: Rule = (ask) => {
  if (!ask.spec.endsWith('-Swift.h')) return undefined;
  const module = nearest(ask.state.swiftTargets.get(posix.basename(ask.spec, '-Swift.h')), ask.from);
  return headerOfFramework(ask.rest, ask) ?? (module ? guess(module.target.to) : nowhere(ask));
};

const asSwiftTarget: Rule = (ask) => {
  const target = nearest(ask.state.swiftTargets.get(ask.first), ask.from)?.target;
  if (!target || !APPLE_MODULES.has(ask.first)) return target;
  const prov = insteadOfApple(ask);
  return prov === 'heuristic' ? guess(target.to) : prov && target;
};

/** The header a submodule is made of, when only one header below the folder has its name. */
function submodule(folders: readonly string[], { rest, state }: Ask): LinkedTarget | undefined {
  if (rest === '') return undefined;
  const below = endingWith(`${rest.slice(rest.lastIndexOf('.') + 1)}.h`, state);
  const folder = folders.find((candidate) => below.has(candidate));
  const [only, another] = folder === undefined ? [] : below.get(folder)!;
  return only !== undefined && another === undefined ? guess(fileAt(only)) : undefined;
}

const byModuleMap: Rule = (ask) => {
  const module = nearest(ask.state.mapped.get(ask.first), ask.from);
  return module && (submodule([dirOf(module.at)], ask) ?? module.target);
};

const asFramework: Rule = (ask) => {
  const folders = foldersOfFramework(ask);
  if (folders.length === 0) return undefined;
  return submodule(folders, ask) ?? headerOfFramework(`${ask.first}.h`, ask) ?? guess(folderAt(folders[0]!));
};

/** The rules for each form of an import, '' for quotes. The first one that answers has the last word; if none does, nothing is found. */
type Rules = ReadonlyMap<string, readonly Rule[]>;

const IN_REPOSITORY: readonly Rule[] = [besideTheFile, inFoldersAbove, bySameEnding];

/**
 * C and C++ differ only in the headers that come before those of the repository. The other headers of C++ can mean nothing else in
 * a file of C either: a header of C++ that uses nothing but its library looks like one of C.
 */
const includesOf = (standardHeaders: ReadonlySet<string>): Rules => new Map([
  ['', [...IN_REPOSITORY, ...withPath(inDeclaredFramework), inStandardLibrary(CPP_HEADERS)]],
  // The standard library comes first, or a string.h of the repository would take its name.
  ['system', [
    inStandardLibrary(standardHeaders), inFoldersAbove, ...withPath(bySameEnding, inDeclaredFramework), inStandardLibrary(CPP_HEADERS),
    asPackage,
  ]],
]);

const RULES: ReadonlyMap<string, Rules> = new Map([
  ['c', includesOf(C_HEADERS)],
  ['cpp', includesOf(CPP_HEADERS)],
  ['objc', new Map([
    ['', [...IN_REPOSITORY, bySwiftCompiler, ...withPath(ofApple, inFramework), inStandardLibrary(CPP_HEADERS)]],
    ['system', [
      inStandardLibrary(CPP_HEADERS), ...withPath(ofApple), inFoldersAbove, ...withPath(bySameEnding), bySwiftCompiler,
      ...withPath(inFramework), asPackage,
    ]],
    ['module', [ofApple, asSwiftTarget, byModuleMap, asFramework, asPackage]],
  ])],
]);

// ---------------------------------------------------------------------------------------------------------------
// Preparation

/** Clang knows a target or a pod by its name with an underscore for every sign that no identifier has. */
const clangName = (name: string): string => name.replace(/[^\p{L}\p{N}_]/gu, '_');

/** Comments, strings, words and single signs of a module map. */
const TOKEN = /\/\/.*|\/\*(?:[\s\S]*?\*\/|[\s\S]*)|"[^"\n]*"?|[\p{L}\p{N}_.]+|\S/gu;
const unquoted = (token = ''): string => token.replaceAll('"', '');

/** The modules at the top of a module map, each with its umbrella header if it names one. */
function readModuleMap(text: string): Map<string, string | undefined> {
  const tokens = (text.match(TOKEN) ?? []).filter((token) => !/^\/[/*]/.test(token));
  const modules = new Map<string, string | undefined>();
  let depth = 0;
  let current = '';
  tokens.forEach((token, i) => {
    if (token === '{') depth++;
    else if (token === '}') depth--;
    // `extern module` only tells which file describes the module.
    else if (token === 'module' && depth === 0 && tokens[i - 1] !== 'extern') modules.set((current = unquoted(tokens[i + 1])), undefined);
    else if (token === 'umbrella' && depth === 1 && tokens[i + 1] === 'header') modules.set(current, unquoted(tokens[i + 2]));
  });
  return modules;
}

/** What a podspec gives as `source_files`: a string or several, between commas or in brackets. */
function sourcesOfPod(text: string): string[] {
  const sources: string[] = [];
  const next = /[\s,[]*(?:'([^'\n]*)'|"([^"\n]*)")/y;
  for (const { index, 0: assignment } of text.matchAll(/source_files\s*\+?=/g)) {
    next.lastIndex = index + assignment.length;
    for (let found = next.exec(text); found; found = next.exec(text)) sources.push(found[1] ?? found[2]!);
  }
  return sources;
}

/** The folders with the sources of a pod: none when its podspec describes code that is fetched from elsewhere. */
function foldersOfPod(podspec: string, repo: RepoView): string[] {
  const own = dirOf(podspec);
  const sources = sourcesOfPod(repo.readText(podspec) ?? '');
  if (sources.length === 0) return [own];
  return sources.flatMap((source) => {
    // Where a pattern begins with a part of a name, only the folder in front of it is known.
    const [plain] = source.split(/[*?[{]/, 1) as [string];
    const path = join(own, plain === source ? plain : dirOf(plain))?.replace(/^\.$|\/$/, '');
    if (path === undefined) return [];
    return repo.files.has(path) ? [dirOf(path)] : repo.dirs.has(path) ? [path] : [];
  });
}

/** The folders of a target and of those that depend on it, in its own package also through others. Another package may mean another one. */
function usersOf(target: ModuleFact, targets: readonly ModuleFact[]): Map<string, Provenance> {
  const users = new Set([target]);
  for (const used of users) {
    const name = declaredName(used);
    for (const module of targets) if (module.deps.includes(name) && (used === target || module.manifest === used.manifest)) users.add(module);
  }
  return new Map([...users].map(({ root, manifest }) => [root, manifest === target.manifest ? 'resolved' : 'heuristic']));
}

const byLength = (a: string, b: string): number => a.length - b.length || compare(a, b);

function prepare(repo: RepoView): State {
  const paths = [...repo.files.keys()].sort(byLength);
  const state: State = {
    files: repo.files, dirs: repo.dirs, named: new Map(), endings: new Map(), swiftTargets: new Map(), swiftFolders: new Set(),
    namesakes: new Map(), pods: new Set(), mapped: new Map(), frameworks: new Map(),
  };
  for (const path of paths) push(state.named, posix.basename(path), path);

  // Swift packages and podspecs say where a framework has its sources, a header called like its folder suggests it,
  // and a built framework is a copy.
  const addFramework = (name: string, folder: string): void => push(state.frameworks, clangName(name), folder);
  const targets = repo.modules.filter(({ eco }) => eco === 'swiftpm').sort((a, b) => compare(a.root, b.root) || compare(a.name, b.name));
  for (const module of targets) {
    const name = declaredName(module);
    push(state.swiftTargets, clangName(name), { at: `${module.root}/`, target: certain({ t: 'module', name, eco: 'swiftpm' }) });
    addFramework(name, module.root);
    state.swiftFolders.add(module.root);
    if (!APPLE_MODULES.has(name)) continue;
    const users = state.namesakes.get(name) ?? new Map<string, Provenance>();
    for (const [folder, prov] of usersOf(module, targets)) users.set(folder, prov);
    state.namesakes.set(name, users);
  }
  for (const path of paths) {
    if (!path.endsWith('.podspec')) continue;
    const name = posix.basename(path, '.podspec');
    for (const folder of foldersOfPod(path, repo)) {
      addFramework(name, folder);
      state.pods.add(clangName(name));
    }
  }
  for (const path of paths) {
    const folder = dirOf(path);
    if (posix.basename(path) === `${posix.basename(folder)}.h`) addFramework(posix.basename(folder), folder);
  }
  const built = [...repo.dirs].filter((folder) => folder.endsWith('.framework')).sort(byLength);
  for (const folder of built) addFramework(posix.basename(folder, '.framework'), folder);

  for (const map of state.named.get('module.modulemap') ?? []) {
    for (const [name, umbrella] of readModuleMap(repo.readText(map) ?? '')) {
      const header = umbrella === undefined ? undefined : answer(IN_REPOSITORY, askOf(map, umbrella, undefined, state));
      if (header?.to.t === 'file') push(state.mapped, name, { at: header.to.path, target: header });
      else push(state.mapped, name, { at: map, target: certain(folderAt(dirOf(map))) });
    }
  }
  return state;
}

export const cfamilyResolver: ImportResolver<State> = {
  id: 'cfamily',

  prepare,

  link(from, imp, repo, state) {
    const rules = RULES.get(repo.files.get(from)?.lang ?? '')?.get(imp.form ?? '') ?? [];
    const target = answer(rules, askOf(from, imp.spec, imp.form, state));
    // An external package has no declarations here, and what was not found has none at all.
    if (target.prov === 'syntax') return { targets: [target], bindings: [] };
    const isGuess = target.prov === 'heuristic';
    return { targets: [target], bindings: [{ local: '*', to: target.to, reach: 'both', ...(isGuess ? { prov: 'heuristic' } : {}) }] };
  },
};
