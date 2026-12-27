/** Shared by the tests of the linker: imaginary languages, facts written by hand and a short way to look a name up in them. */
import type { LanguageRegistry } from '../../src/core/lang/registry.ts';
import { createNameResolver, type DeclarationFilter, type NameContext, type ResolvedName } from '../../src/core/link/names.ts';
import { DefFlag } from '../../src/core/types.ts';
import type {
  Binding, DefFact, DefKind, ExportFact, FileFacts, ImportFact, ImportResolver, LanguageSpec, LinkedImport, ModuleFact, RepoView, Target,
} from '../../src/core/types.ts';

export const language = (id: string, scope: LanguageSpec['scope'], settings: Partial<LanguageSpec> = {}): LanguageSpec => ({
  id, name: id, extensions: [], grammar: '', comments: [], docComments: 'none', overloads: false, resolver: '', scope, ...settings,
});

export const registryOf = (...specs: LanguageSpec[]): LanguageRegistry => ({
  languages: new Map(specs.map((spec) => [spec.id, spec])),
  byExtension: () => undefined,
  isParsed: () => { throw new Error('the linker does not parse'); },
  queryDir: () => { throw new Error('the linker does not read queries'); },
  grammarPath: () => { throw new Error('the linker does not read grammars'); },
});

/** One language for each scope, and one for each setting that changes the search. */
export const registry = registryOf(
  language('own', 'file'),
  language('pack', 'dir'),
  language('pkg', 'package', { ecosystem: 'gradle' }),
  language('mod', 'module', { ecosystem: 'npm' }),
  language('glob', 'global'),
  language('inner', 'file', { nesting: 'own' }),
  language('loose', 'file', { looseNames: true }),
  language('ordered', 'file', { order: 'text' }),
  language('exporting', 'file', { exportsOnly: true }),
);

/** Declarations stand below the imports, which have the lines from 1 on. */
export const FIRST_DECLARATION = 101;

/** The tags that make a member; every other tag makes a type. */
const MEMBER_TAGS = new Set(['constructor']);

/**
 * One declaration per string, each on a line of its own, in the order of the text: 'type A', 'member A.f', 'ext A'; any other word
 * is a tag, of a type unless it is one of MEMBER_TAGS: 'module Billing', 'class Billing.Invoice < Document, Taxed' with the bases
 * after "<", 'constructor A.A'. 'member f+aaaa' is an overload named f. 'export class A' is marked as exported.
 * 'methods Admin' is the container that nobody wrote, made for `class Admin::Report`.
 * A declaration ends where the last one inside it does. A symbol written once more is another part of the same declaration:
 * 'namespace N', 'class N.A', 'namespace N', 'class N.B' is a namespace of two blocks with a class in each.
 */
export function defs(...decls: string[]): DefFact[] {
  const out: DefFact[] = [];
  for (const [i, decl] of decls.entries()) {
    const [head, bases] = decl.split(' < ') as [string, string?];
    const words = head.split(' ');
    const [word, sym] = words.slice(-2) as [string, string];
    const isSynthetic = word === 'methods';
    const kind: DefKind = isSynthetic || word === 'ext' ? 'ext' : word === 'member' || MEMBER_TAGS.has(word) ? 'member' : 'type';
    const dot = sym.lastIndexOf('.');
    const line = FIRST_DECLARATION + i;
    const parent = dot < 0 ? -1 : out.findIndex((def) => def.sym === sym.slice(0, dot));
    // Whatever is around the line goes on to it: of every container the part that was written last.
    for (let around = parent; around >= 0; around = out[around]!.parent) (out[around]!.parts?.at(-1) ?? out[around]!).l1 = line;
    const known = out.find((def) => def.sym === sym);
    if (known) {
      (known.parts ??= []).push({ l0: line, l1: line, sig: '' });
      continue;
    }
    out.push({
      kind, tag: kind === word ? '' : word, sym, name: sym.slice(dot + 1).replace(/\+.*/, ''), sig: '', l0: line, l1: line, parent,
      flags: (isSynthetic ? DefFlag.synthetic : 0) | (words[0] === 'export' ? DefFlag.exported : 0),
      ...(bases === undefined ? {} : { bases: bases.split(', ').map((name) => ({ name, rel: 'inherits' as const, line })) }),
    });
  }
  return out;
}

export const file = (lang: string, decls: string[] = [], extra: Partial<FileFacts> = {}): FileFacts => ({
  v: 1, lang, loc: 1, errors: 0, defs: defs(...decls), imports: [], exports: [], refs: [], ...extra,
});
export const imp = (spec: string, extra: Partial<ImportFact> = {}): ImportFact => ({ line: 1, spec, names: [], flags: 0, ...extra });
/** `export { local as name }` for every pair. */
export const exported = (names: Record<string, string>): Partial<FileFacts> => ({
  exports: Object.entries(names).map(([name, local]): ExportFact => ({ name, local, line: 200 })),
});
export const module = (name: string, root: string, eco: ModuleFact['eco'] = 'npm', deps: string[] = []): ModuleFact => ({
  name, root, eco, manifest: root === '' ? 'manifest' : `${root}/manifest`, deps,
});

export function repoOf(files: Record<string, FileFacts>, modules: ModuleFact[] = []): RepoView {
  const dirs = new Set(['']);
  for (const path of Object.keys(files)) {
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) dirs.add(path.slice(0, at));
  }
  return { files: new Map(Object.entries(files)), dirs, modules, readText: (path) => { if (/^readme/i.test(path.slice(path.lastIndexOf('/') + 1))) return null; throw new Error('the linker reads no file but a README'); } };
}

/** A resolver that answers by module specifier; an unknown specifier is a mistake in the test. */
export function fake(answers: Record<string, Partial<LinkedImport>>, id = 'fake'): Record<string, ImportResolver> {
  return {
    [id]: {
      id,
      prepare: () => null,
      link: (_from, { spec }) => {
        const answer = answers[spec];
        if (!answer) throw new Error(`no answer for ${spec}`);
        return { targets: answer.targets ?? [], bindings: answer.bindings ?? [] };
      },
    },
  };
}

export const symbol = (path: string, sym: string): Target => ({ t: 'sym', file: path, sym });
export const whole = (path: string): Target => ({ t: 'file', path });
export const folder = (path: string): Target => ({ t: 'dir', path });
/** An external package, or a module of the repository when one with this name and this ecosystem is declared. */
export const packageOf = (name: string, eco?: string): Target => ({ t: 'module', name, ...(eco === undefined ? {} : { eco }) });
export const none: Target = { t: 'none' };

export const bind = (local: string, to: Target, extra: Omit<Partial<Binding>, 'local' | 'to'> = {}): Binding => ({ local, to, ...extra });
export const star = (to: Target, extra: Omit<Partial<Binding>, 'local' | 'to'> = {}): Binding => bind('*', to, extra);
/** The binding as languages make it in which whoever imports a file sees the imports of that file too. */
export const shown = (binding: Binding): Binding => ({ ...binding, reach: 'both' });

/** The orders in which a list is handed over when a test says that its order does not matter: as it is, backwards, cut in two, mixed. */
export const orders: readonly (<T>(list: readonly T[]) => T[])[] = [
  (list) => [...list],
  (list) => [...list].reverse(),
  (list) => [...list.slice(3), ...list.slice(0, 3)],
  (list) => list.map((item, i) => [item, (i * 5) % 7] as const).sort((a, b) => a[1] - b[1]).map(([item]) => item),
];

export const resolved = (to: Target): ResolvedName => ({ to, prov: 'resolved' });
export const syntax = (to: Target): ResolvedName => ({ to, prov: 'syntax' });
export const heuristic = (to: Target): ResolvedName => ({ to, prov: 'heuristic' });

/** A binding with the line of its import; without one it has the next line from the top of the file. */
export type Placed = Binding & { line?: number };

export interface Place {
  /** Symbol of the declaration whose body holds the name; absent: the top level, or what holds `self`. */
  within?: string;
  /** Symbol of the declaration whose base the name is. */
  self?: string;
  /** Line of the name; absent: the first line of `self`, or else a line below all declarations. */
  line?: number;
  accept?: DeclarationFilter;
}
export type Lookup = (path: string, name: string, at?: Place) => ResolvedName | null;

/** The name lookup of a repository. The only place in the tests that knows how the lookup is built. */
export function names(
  files: Record<string, FileFacts>,
  bindings: Record<string, Placed[]> = {},
  modules: ModuleFact[] = [],
  languages: LanguageRegistry = registry,
): Lookup {
  const placed = Object.entries(bindings).map(([path, bound]) => [path, bound.map((binding, i) => ({ line: i + 1, ...binding }))] as const);
  const resolve = createNameResolver(repoOf(files, modules), languages, new Map(placed));
  return (path, name, { within, self, line, accept } = {}) => {
    const declared = files[path]?.defs ?? [];
    const indexOf = (sym: string): number => {
      const index = declared.findIndex((def) => def.sym === sym);
      if (index < 0) throw new Error(`${path} does not declare ${sym}`);
      return index;
    };
    const at: NameContext = { from: -1, line: line ?? 300 };
    if (self !== undefined) {
      at.self = declared[indexOf(self)]!;
      at.from = at.self.parent;
      at.line = line ?? at.self.l0;
    }
    if (within !== undefined) at.from = indexOf(within);
    if (accept) at.accept = accept;
    return resolve(path, name, at);
  };
}
