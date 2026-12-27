/** What the lookup of names asks a repository: the names of every file, and the files that are asked together. */
import type { LanguageRegistry } from '../lang/registry.ts';
import { DefFlag } from '../types.ts';
import type { Binding, DefFact, FileFacts, LanguageSpec, Provenance, RepoView, Target } from '../types.ts';
import { dirOf, push } from './common.ts';
import { indexModules } from './modules.ts';
import { rememberLevels, type Level } from './star-imports.ts';

/** A binding with the line of its import. */
export type PlacedBinding = Binding & { line: number };
type ModuleTarget = Extract<Target, { t: 'module' }>;

/** Written for the container of what lies at the top level of a file, where others have the `sym` of a declaration. */
export const TOP_LEVEL = '';

/** The names of one file. */
export interface FileNames {
  path: string;
  facts: FileFacts;
  lang: LanguageSpec | undefined;
  bySym: ReadonlyMap<string, DefFact>;
  /** Declarations by the `sym` of the container that directly holds them, then by name. */
  declared: ReadonlyMap<string, ReadonlyMap<string, readonly DefFact[]>>;
  /** Imports by the local name they introduce; star imports are apart. */
  imported: ReadonlyMap<string, readonly PlacedBinding[]>;
  /** Star imports whose names the file sees itself, and those whose names it passes on to files that look into it. */
  stars: readonly PlacedBinding[];
  passedStars: readonly PlacedBinding[];
}

/** Files that are asked for a name together. */
export interface FileGroup {
  /** Who declares the name directly in the container: the top level, or a namespace. */
  holding(container: string, name: string): Holders | undefined;
  /** 'heuristic' when it is only a guess that the names of these files are visible. */
  prov: Provenance;
}

/** The files of a group that declare one name in one container. */
export interface Holders {
  files: readonly FileNames[];
  /**
   * The namespace that the name means in some of the files. However many files open it, it is one namespace,
   * so its inside is asked of the group once and not of every file: in Ruby all files of a library open its module.
   * Equal paths mean one namespace because a language has either such nodes or a package for the whole file, never both.
   */
  namespace?: string;
  /** The files in which the name means anything else. */
  others: readonly FileNames[];
}

export interface NameIndex {
  files: ReadonlyMap<string, FileNames>;
  /** The files whose names the file with this path sees without an import; none in a language without such a scope. */
  scopes: ReadonlyMap<string, FileGroup>;
  /** The files of a directory; `deep`: also those of the directories below it. */
  directory(path: string, deep: boolean): FileGroup;
  isExternal(target: ModuleTarget, from: FileNames): boolean;
  /** The files of a module of the repository, for a language in which the files of a module see each other; undefined for any other. */
  contentsOf(target: ModuleTarget, from: FileNames): FileGroup | undefined;
  /** What the star imports of a file lead to, level by level. */
  starLevels(file: FileNames): Iterable<Level>;
  /** Every file that shows the name to those who look into it, in the container of this path: no other needs to be asked. */
  showing(container: string, name: string): readonly FileNames[];
}

export function indexNames(repo: RepoView, registry: LanguageRegistry, bindings: ReadonlyMap<string, readonly PlacedBinding[]>): NameIndex {
  const modules = indexModules(repo.modules);
  const files = new Map<string, FileNames>();
  const filesIn = new Map<string, FileNames[]>();
  const scopes = new Map<string, FileGroup>();
  /** The files of every group by its key, and the group itself. */
  const groups = new Map<string, { members: FileNames[]; group: FileGroup }>();

  function join(key: string, prov: Provenance, members: readonly FileNames[]): FileGroup {
    let known = groups.get(key);
    if (!known) {
      const own: FileNames[] = [];
      const holders = lazily(() => tableOfHolders(own));
      groups.set(key, (known = { members: own, group: { prov, holding: (container, name) => holders().get(placeOf(container, name)) } }));
    }
    for (const member of members) known.members.push(member);
    return known.group;
  }

  /** Files with one key see each other's names without an import. */
  function scopeOf({ path, facts: { pkg }, lang }: FileNames): { key: string; prov: Provenance } | undefined {
    if (!lang || lang.scope === 'file') return undefined;
    if (lang.scope === 'dir') return { key: JSON.stringify(['dir', lang.id, dirOf(path), pkg]), prov: 'resolved' };
    if (lang.scope === 'global') return { key: JSON.stringify(['global', familyOf(lang)]), prov: 'resolved' };
    const { root, prov } = modules.borderOf(path, lang.ecosystem);
    // The package is written in the file, so its names are visible whoever draws the border. Nothing written says that of a module.
    return lang.scope === 'package'
      ? { key: JSON.stringify(['package', familyOf(lang), root, pkg]), prov: 'resolved' }
      : { key: moduleKey(lang, root), prov };
  }

  for (const [path, facts] of repo.files) {
    const file = namesOf(path, facts, registry.languages.get(facts.lang), bindings.get(path) ?? []);
    files.set(path, file);
    push(filesIn, dirOf(path), file);
    const scope = scopeOf(file);
    if (scope) scopes.set(path, join(scope.key, scope.prov, [file]));
  }
  const shown = lazily(() => tableOfShown(files.values()));

  return {
    files,
    scopes,

    directory(path, deep) {
      const key = JSON.stringify(['directory', path, deep]);
      const known = groups.get(key);
      if (known) return known.group;
      const dirs = deep ? [...filesIn.keys()].filter((dir) => path === '' || dir === path || dir.startsWith(`${path}/`)) : [path];
      return join(key, 'resolved', dirs.flatMap((dir) => filesIn.get(dir) ?? []));
    },

    isExternal: ({ name, eco }, { path }) => modules.named(name, eco, path) === undefined,

    contentsOf({ name, eco }, { path, lang }) {
      const found = lang?.scope === 'module' ? modules.named(name, eco, path) : undefined;
      const known = found && groups.get(moduleKey(lang!, found.module.root));
      return known && found.isGuess ? { ...known.group, prov: 'heuristic' } : known?.group;
    },

    starLevels: rememberLevels(files),
    showing: (container, name) => shown().get(placeOf(container, name)) ?? [],
  };
}

/** Languages with one resolver import from each other, so they share their scopes: Java and Kotlin. */
const familyOf = ({ id, resolver }: LanguageSpec): string => (resolver === '' ? `only ${id}` : resolver);
const moduleKey = (lang: LanguageSpec, root: string | null): string => JSON.stringify(['module', familyOf(lang), root]);
const placeOf = (container: string, name: string): string => `${container}\0${name}`;

/** Most tables are never asked, so a table is made for the first question. */
function lazily<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

function namesOf(path: string, facts: FileFacts, lang: LanguageSpec | undefined, bindings: readonly PlacedBinding[]): FileNames {
  const declared = new Map<string, Map<string, DefFact[]>>();
  for (const def of facts.defs) {
    // An extension block adds members to a type declared elsewhere; the name refers to that type, never to the block.
    // Nor to a constructor: where it is called like its class, the name means the class.
    if (def.kind === 'ext' || def.tag === 'constructor') continue;
    const container = facts.defs[def.parent]?.sym ?? TOP_LEVEL;
    let names = declared.get(container);
    if (!names) declared.set(container, (names = new Map()));
    push(names, def.name, def);
  }

  const imported = new Map<string, PlacedBinding[]>();
  const stars: PlacedBinding[] = [];
  for (const binding of bindings) {
    if (binding.local === '*') stars.push(binding);
    else push(imported, binding.local, binding);
  }
  const bySym = new Map(facts.defs.map((def) => [def.sym, def]));
  return { path, facts, lang, bySym, declared, imported, stars: stars.filter(isUsedInside), passedStars: stars.filter(isPassedOn) };
}

export const isUsedInside = ({ reach }: Binding): boolean => reach !== 'importers';
export const isPassedOn = ({ reach }: Binding): boolean => reach === 'importers' || reach === 'both';

/** A named region that may go on in other files. */
export const isNamespace = ({ tag }: DefFact): boolean => tag === 'namespace' || tag === 'module';

/** Marked as shown to others. Only in a language with `exportsOnly` does a missing mark say that the declaration is kept back. */
export const isExported = ({ flags }: DefFact): boolean => (flags & DefFlag.exported) !== 0;

/** Of several declarations with one name in one container all but the main one have a suffix. */
export const hasSuffix = ({ sym }: DefFact): boolean => sym.slice(sym.lastIndexOf('.') + 1).includes('+');

/**
 * The container made for declarations that name their owner. It is called like the last segment of that name:
 * `class Api::V2::Order` stands in one named `V2`, and so does `class Web::V2::Page`.
 */
export const isNamedOwner = ({ flags }: DefFact): boolean => (flags & DefFlag.synthetic) !== 0;

/** Whether a container of a file may go on in the container with the same path in other files: the top level does, a namespace, a named owner. */
export function goesOnElsewhere({ bySym }: FileNames, container: string): boolean {
  const holder = bySym.get(container);
  return !holder || isNamespace(holder) || isNamedOwner(holder);
}

/** How sure it is that containers of two files are the same when their paths are: below a named owner the path is only the end of the real one. */
export function certaintyOfPath({ facts, bySym }: FileNames, container: string): Provenance {
  for (let holder = bySym.get(container); holder; holder = facts.defs[holder.parent]) {
    if (isNamedOwner(holder)) return 'heuristic';
  }
  return 'resolved';
}

/** Declarations in the places where other files are asked. */
function* declarationsForOthers(file: FileNames): Generator<[place: string, defs: readonly DefFact[]]> {
  for (const [container, names] of file.declared) {
    if (!goesOnElsewhere(file, container)) continue;
    for (const [name, defs] of names) yield [placeOf(container, name), defs];
  }
}

function tableOfHolders(files: Iterable<FileNames>): Map<string, Holders> {
  const table = new Map<string, { files: FileNames[]; namespace?: string; others: FileNames[] }>();
  for (const file of files) {
    for (const [place, defs] of declarationsForOthers(file)) {
      let holders = table.get(place);
      if (!holders) table.set(place, (holders = { files: [], others: [] }));
      holders.files.push(file);
      const [def, rival] = defs;
      if (!rival && isNamespace(def!) && !hasSuffix(def!)) holders.namespace = def!.sym;
      else holders.others.push(file);
    }
  }
  return table;
}

/** Beside its declarations a file shows the names that it exports and the imports that it passes on. */
function tableOfShown(files: Iterable<FileNames>): Map<string, FileNames[]> {
  const table = new Map<string, FileNames[]>();
  for (const file of files) {
    const places = new Set([...declarationsForOthers(file)].map(([place]) => place));
    for (const { name } of file.facts.exports) places.add(placeOf(TOP_LEVEL, name));
    for (const [local, bindings] of file.imported) if (bindings.some(isPassedOn)) places.add(placeOf(TOP_LEVEL, local.split('.')[0]!));
    for (const place of places) push(table, place, file);
  }
  return table;
}
