import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from '../paths.ts';
import type { LanguageSpec } from '../types.ts';

/** The query of a language that finds the declarations. */
export const STRUCTURE_FILE = 'structure.scm';

export interface LanguageRegistry {
  readonly languages: ReadonlyMap<string, LanguageSpec>;
  /** Language that owns a file extension such as ".ts" (case-insensitive), if any. */
  byExtension(ext: string): LanguageSpec | undefined;
  /** Absolute path of the directory that holds the language's .scm files. */
  queryDir(id: string): string;
  /** Absolute path of the language's grammar .wasm. */
  grammarPath(id: string): string;
  /** Whether files of the language are parsed: it is registered and has a structure query. */
  isParsed(id: string): boolean;
}

/**
 * Read every queries/<id>/language.json under `root` (the package root by default).
 * A language registers by having a directory there; nothing else lists the languages.
 */
export function loadLanguages(root: string = PACKAGE_ROOT): LanguageRegistry {
  const queries = join(root, 'queries');
  const languages = new Map<string, LanguageSpec>();
  const byExt = new Map<string, LanguageSpec>();

  for (const dir of readdirSync(queries).sort()) {
    const file = join(queries, dir, 'language.json');
    // Not existsSync(): a language that cannot be read is not a language that is not there.
    if (!statSync(file, { throwIfNoEntry: false })) continue;
    const spec = JSON.parse(readFileSync(file, 'utf8')) as LanguageSpec;
    if (spec.id !== dir) throw new Error(`${file}: id "${spec.id}" must equal the directory name "${dir}"`);
    languages.set(spec.id, spec);
    for (const raw of spec.extensions) {
      const ext = raw.toLowerCase();
      const owner = byExt.get(ext);
      if (owner) throw new Error(`extension ${ext} is claimed by both "${owner.id}" and "${spec.id}"`);
      byExt.set(ext, spec);
    }
  }

  const get = (id: string): LanguageSpec => {
    const spec = languages.get(id);
    if (!spec) throw new Error(`unknown language "${id}"`);
    return spec;
  };

  const queryDir = (id: string): string => join(queries, get(id).queries ?? id);
  const parsed = new Set([...languages.keys()].filter((id) => existsSync(join(queryDir(id), STRUCTURE_FILE))));

  return {
    languages,
    byExtension: (ext) => byExt.get(ext.toLowerCase()),
    queryDir,
    grammarPath: (id) => join(root, 'grammars', get(id).grammar),
    isParsed: (id) => parsed.has(id),
  };
}
