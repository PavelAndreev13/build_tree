import type { LanguageRegistry } from '../lang/registry.ts';
import type { FileFacts, ModuleFact } from '../types.ts';
import { readCargoModules } from './cargo.ts';
import { readGoModules } from './go.ts';
import { readGradleModules } from './gradle.ts';
import { readNpmModules } from './npm.ts';
import { readPythonModules } from './python.ts';
import { directoriesOf, type ManifestReader } from './reader.ts';
import { readSwiftPmModules } from './swiftpm.ts';

const READERS: readonly ManifestReader[] = [readNpmModules, readPythonModules, readGoModules, readCargoModules, readGradleModules, readSwiftPmModules];

/**
 * Modules declared by package manifests (package.json workspaces, pyproject.toml, go.mod, Cargo.toml, Gradle settings, Package.swift),
 * and the directories that stand in for modules where no manifest declares any.
 * Manifests are parsed as text and never executed. A module whose root holds no discovered file is left out.
 */
export function readModules(
  files: ReadonlyMap<string, FileFacts>,
  readText: (path: string) => string | null,
  registry: LanguageRegistry,
): ModuleFact[] {
  const dirs = directoriesOf(files);
  // Filtered before combining, so that a module that is left out takes no name.
  const declared = READERS.map((read) => read(files, readText).filter((module) => dirs.has(module.root)));
  return combineModules([...declared, directoriesAsModules(files, declared.flat(), registry)]);
}

/**
 * Top-level directories that stand in for modules. Without any declared module these are all that hold source code.
 * Beside declared ones, those with code that sees its neighbours without an import (Swift, C#) while no module of its own ecosystem
 * covers the directory: otherwise one stray package.json would turn a whole Xcode project into one scope and take its directories off the map.
 */
function directoriesAsModules(files: ReadonlyMap<string, FileFacts>, declared: readonly ModuleFact[], registry: LanguageRegistry): ModuleFact[] {
  const languagesIn = new Map<string, Set<string>>();
  for (const [path, { lang }] of files) {
    const slash = path.indexOf('/');
    if (slash < 0 || lang === '') continue;
    const dir = path.slice(0, slash);
    const languages = languagesIn.get(dir);
    if (languages) languages.add(lang);
    else languagesIn.set(dir, new Set([lang]));
  }

  const lacksModule = (dir: string, lang: string): boolean => {
    const spec = registry.languages.get(lang);
    const covers = ({ root, eco }: ModuleFact): boolean =>
      root === dir || (eco === spec?.ecosystem && (root === '' || root.startsWith(`${dir}/`)));
    return spec?.scope === 'module' && !declared.some(covers);
  };
  return [...languagesIn]
    .filter(([dir, languages]) => declared.length === 0 || [...languages].some((lang) => lacksModule(dir, lang)))
    .map(([dir]) => ({ name: dir, root: dir, eco: 'folder', manifest: '', deps: [] }));
}

/**
 * Merge the modules of every ecosystem into one list with unique names, in a stable order.
 * A module name is an address ("@name"), so two modules may not share one: the first keeps the name,
 * later ones get "+<ecosystem>" and, if that is still taken, "+<root path>" as well.
 * Directories that stand in for modules come last, so that none of them takes the name of a declared module.
 */
export function combineModules(groups: readonly (readonly ModuleFact[])[]): ModuleFact[] {
  const isFolder = ({ eco }: ModuleFact): number => Number(eco === 'folder');
  const all = groups.flat().sort((a, b) => isFolder(a) - isFolder(b) || cmp(a.root, b.root) || cmp(a.eco, b.eco) || cmp(a.name, b.name));
  const taken = new Set<string>();
  const seen = new Set<string>();
  const out: ModuleFact[] = [];
  for (const module of all) {
    const identity = `${module.eco}\0${module.root}\0${module.name}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    let name = module.name;
    if (taken.has(name)) name = `${module.name}+${module.eco}`;
    if (taken.has(name)) name = `${module.name}+${module.eco}+${module.root}`;
    taken.add(name);
    out.push(name === module.name ? module : { ...module, name });
  }
  return out;
}

/** The name that the manifest gives the module, without the suffix that `combineModules` may have added. */
export function declaredName({ name, eco, root }: ModuleFact): string {
  const added = [`+${eco}+${root}`, `+${eco}`].find((suffix) => name.endsWith(suffix) && name !== suffix);
  return added === undefined ? name : name.slice(0, -added.length);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
