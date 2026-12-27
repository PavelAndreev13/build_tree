/**
 * What directories, modules and the project itself say about themselves: always the words of the author with the
 * place they stand at, never anything made up. A declaration brings its description with the facts of its file.
 */
import type { LanguageRegistry } from '../lang/registry.ts';
import { declaredName } from '../manifests/index.ts';
import type { DefFact, Description, FileFacts, ModuleFact, NodeRecord, RepoView } from '../types.ts';
import { compare, push } from './common.ts';
import { readmeDescription } from './readme.ts';

export interface Descriptions {
  /** '' is the project itself. */
  ofDirectory(path: string): Description | null;
  ofModule(module: ModuleFact): Description | null;
}

/** The names of a README in lower case, the best first. */
const READMES = ['readme.md', 'readme.markdown', 'readme.rst', 'readme.txt', 'readme'];

export function createDescriptions(repo: RepoView, registry: LanguageRegistry): Descriptions {
  const entries = entryDescriptions(repo, registry);
  const readmes = readmesByDirectory(repo);
  const modules = new Map<string, ModuleFact[]>();
  for (const module of [...repo.modules].sort((a, b) => compare(a.name, b.name))) push(modules, module.root, module);

  function describe(root: string, here: readonly ModuleFact[]): Description | null {
    for (const { doc } of here) if (doc) return doc;
    // The code of a module often lies one or two directories below its root.
    const below = here.length === 0 ? [] : ['src', ...here.flatMap(sourceDirectories)].map((path) => join(root, path));
    for (const path of [root, ...below]) {
      const entry = entries.get(path);
      if (entry) return entry;
    }
    for (const file of readmes.get(root) ?? []) {
      const text = repo.readText(file);
      const found = text === null ? null : readmeDescription(text);
      if (found) return { text: found.doc, file, line: found.line };
    }
    return null;
  }

  return {
    ofDirectory: (path) => describe(path, modules.get(path) ?? []),
    ofModule: (module) => describe(module.root, [module, ...(modules.get(module.root) ?? []).filter((other) => other !== module)]),
  };
}

/** What the file says about itself, or else what the declaration says that the file is named after: `Shop.swift` and `struct Shop`. */
export function fileDescription(path: string, { doc, docLine, defs }: FileFacts): Pick<NodeRecord, 'doc' | 'docLine'> {
  if (doc !== undefined) return { doc, docLine: docLine ?? null };
  const stem = letters(split(path).name.replace(/\.[^.]*$/, ''));
  let best: DefFact | undefined;
  for (const def of defs) {
    if (def.doc === undefined || stem === '' || letters(def.name) !== stem) continue;
    if (def.parent >= 0 && def.kind !== 'type') continue;
    if (!best || namesakeRank(def) < namesakeRank(best)) best = def;
  }
  return { doc: best?.doc ?? '', docLine: best?.l0 ?? null };
}

/** `HTTPClient`, `http_client` and `http-client` are one name in the customs of different languages. */
const letters = (name: string): string => name.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const namesakeRank = ({ parent, kind }: DefFact): number => (parent < 0 ? 0 : 2) + (kind === 'type' ? 0 : 1);

/** Where a module may keep its code besides `src`: a directory with its name, which cannot always be written the same way. */
function sourceDirectories(module: ModuleFact): string[] {
  const name = declaredName(module).replace(/^.*\//, '');
  const names = [name, name.replace(/[-.]/g, '_')];
  return [...names, ...names.map((path) => `src/${path}`)];
}

interface EntryPattern {
  matches: RegExp;
  /** Any file fits the pattern, so its description must show that it speaks of the package. */
  anyFile: boolean;
}

/** The description of the best entry file of every directory that has one. */
function entryDescriptions(repo: RepoView, registry: LanguageRegistry): Map<string, Description> {
  const patterns = new Map<string, EntryPattern[]>();
  for (const { id, entry = [] } of registry.languages.values()) {
    patterns.set(id, entry.map((pattern) => ({
      matches: new RegExp(`^${pattern.split('*').map(literal).join('[^.]*')}$`),
      anyFile: pattern.startsWith('*.'),
    })));
  }
  const best = new Map<string, Description & { rank: number }>();
  for (const [file, { lang, doc, docLine, pkg }] of repo.files) {
    if (doc === undefined) continue;
    const { directory, name } = split(file);
    const rank = (patterns.get(lang) ?? []).findIndex(({ matches, anyFile }) => matches.test(name) && (!anyFile || speaksOf(doc, pkg)));
    const known = best.get(directory);
    if (rank < 0 || (known && (known.rank - rank || compare(known.file, file)) < 0)) continue;
    best.set(directory, { text: doc, file, line: docLine ?? 1, rank });
  }
  return new Map([...best].map(([directory, { text, file, line }]) => [directory, { text, file, line }]));
}

/** Whether the name of the package stands in the text as a word. */
const speaksOf = (doc: string, pkg: string | undefined): boolean =>
  pkg !== undefined && new RegExp(String.raw`(?<![\p{L}\p{N}_])${literal(pkg)}(?![\p{L}\p{N}_])`, 'u').test(doc);

/** The README files of every directory, the best first. */
function readmesByDirectory(repo: RepoView): Map<string, string[]> {
  const found = new Map<string, { file: string; rank: number }[]>();
  for (const file of repo.files.keys()) {
    const { directory, name } = split(file);
    const rank = READMES.indexOf(name.toLowerCase());
    if (rank >= 0) push(found, directory, { file, rank });
  }
  return new Map([...found].map(([directory, files]) => [directory, files.sort((a, b) => a.rank - b.rank || compare(a.file, b.file)).map(({ file }) => file)]));
}

function split(path: string): { directory: string; name: string } {
  const slash = path.lastIndexOf('/');
  return { directory: path.slice(0, Math.max(slash, 0)), name: path.slice(slash + 1) };
}

const join = (root: string, path: string): string => (root === '' ? path : `${root}/${path}`);
const literal = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, String.raw`\$&`);
