import { declaredName } from '../manifests/index.ts';
import type { ModuleFact, Provenance } from '../types.ts';
import { compare, dirOf, push, sharedDirs } from './common.ts';

/** What bounds the scope of a file. */
export interface Border {
  /** Root of the module, or null for the one scope of all files that lie in none. */
  root: string | null;
  /** 'resolved' only when a manifest of the language's own ecosystem draws the border: nothing else knows what is built together. */
  prov: Provenance;
}

export interface Modules {
  /**
   * The module of the repository that an ecosystem calls `name`; undefined: it is an external package.
   * Of several with one name (two examples that both declare a package `core`) the nearest to the file that asks, which is a guess.
   */
  named(name: string, eco: string | undefined, from: string): { module: ModuleFact; isGuess: boolean } | undefined;
  /** The innermost module around a file that belongs to the ecosystem or is a directory standing in for a module. */
  borderOf(path: string, eco: string | undefined): Border;
}

export function indexModules(modules: readonly ModuleFact[]): Modules {
  const byName = new Map<string, ModuleFact[]>();
  const rootsOf = new Map<string, Set<string>>();
  for (const module of modules) {
    push(byName, `${module.eco}\0${declaredName(module)}`, module);
    const roots = rootsOf.get(module.eco);
    if (roots) roots.add(module.root);
    else rootsOf.set(module.eco, new Set([module.root]));
  }

  return {
    named(name, eco, from) {
      const found = byName.get(`${eco ?? ''}\0${name}`);
      if (!found) return undefined;
      const shared = ({ root }: ModuleFact): number => sharedDirs(from, `${root}/`);
      const [module] = [...found].sort((a, b) => shared(b) - shared(a) || compare(a.root, b.root));
      return { module: module!, isGuess: found.length > 1 };
    },

    borderOf(path, eco) {
      const [own, folders] = [rootsOf.get(eco ?? ''), rootsOf.get('folder')];
      let dir = path;
      do {
        dir = dirOf(dir);
        if (own?.has(dir)) return { root: dir, prov: 'resolved' };
        if (folders?.has(dir)) return { root: dir, prov: 'heuristic' };
      } while (dir !== '');
      return { root: null, prov: 'heuristic' };
    },
  };
}
