/**
 * The extractor: the text of one file in, its facts out. A language is loaded when its first file arrives:
 * the grammar, then the queries of queries/<id>/, compiled once.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { PRODUCT } from '../../product.ts';
import { loadLanguages, type LanguageRegistry } from '../lang/registry.ts';
import { createRuntime, type Node, type ParseRuntime, type Tree } from '../parse/runtime.ts';
import { FACTS_VERSION, type Extractor, type FileFacts } from '../types.ts';
import { readImports, readRefs } from './imports.ts';
import { loadError, loadPack, type LanguagePack } from './pack.ts';
import { prepass } from './prepass.ts';
import { readStructure, type ParsedSource } from './structure.ts';
import { countLines } from './text.ts';

/**
 * Bump by hand whenever the engine starts to give different facts for the same source and the same queries, and
 * whenever discover.ts starts to see another language in the same .h file: that of an unchanged one is remembered.
 */
export const ENGINE_VERSION = '4';

const BINARY_PROBE_BYTES = 8 * 1024;
const MAX_BYTES = 1024 * 1024;
const GRAMMAR_LOCK = 'grammars.lock.json';

export async function createExtractor(registry: LanguageRegistry = loadLanguages()): Promise<Extractor> {
  let runtime: Promise<ParseRuntime> | undefined;
  const packs = new Map<string, Promise<LanguagePack>>();
  const versions = new Map<string, string>();

  const startRuntime = async (): Promise<ParseRuntime> => {
    try {
      return await createRuntime();
    } catch (error) {
      throw loadError('cannot load the parser', error, `install the dependencies of ${PRODUCT.name} with "npm install"`);
    }
  };

  const packOf = (lang: string): Promise<LanguagePack> => {
    let pack = packs.get(lang);
    if (!pack) {
      runtime ??= startRuntime();
      pack = runtime.then((ready) => loadPack(ready, registry, lang));
      packs.set(lang, pack);
    }
    return pack;
  };

  return {
    async extract(lang, source) {
      const facts: FileFacts = { v: FACTS_VERSION, lang, loc: countLines(source), errors: 0, defs: [], imports: [], exports: [], refs: [] };
      if (!registry.languages.has(lang)) return facts;
      if (hasNul(source, BINARY_PROBE_BYTES)) return withNote(facts, 'binary');
      if (isLongerThan(source, MAX_BYTES)) return withNote(facts, 'too-large');
      if (!registry.isParsed(lang)) return facts;

      const pack = await packOf(lang);
      const { parsed, shown, attributes } = prepass(lang, source);
      let tree: Tree | null;
      try {
        tree = (await runtime!).parse(pack.language, parsed);
      } catch {
        tree = null;
      }
      if (!tree) return withNote({ ...facts, errors: 1 }, 'parse-failed');
      try {
        const root = tree.rootNode;
        const file: ParsedSource = { text: shown, parsed, attributes, root, pack };
        const structure = readStructure(file);
        const { imports, exports } = readImports(file);
        const refs = readRefs(file, structure);
        return {
          v: facts.v, lang, loc: facts.loc, errors: countErrors(root),
          ...(structure.pkg !== undefined ? { pkg: structure.pkg } : {}),
          ...(structure.doc ? { doc: structure.doc.doc, docLine: structure.doc.line } : {}),
          defs: structure.defs, imports, exports, refs,
        };
      } finally {
        tree.delete();
      }
    },

    version(lang) {
      let version = versions.get(lang);
      if (version === undefined) {
        version = versionOf(registry, lang);
        versions.set(lang, version);
      }
      return version;
    },

    dispose() {
      const started = runtime;
      runtime = undefined;
      packs.clear();
      // Best effort: a runtime that did not start holds nothing, and a parser that crashed may fail to free itself.
      started?.then((ready) => ready.dispose()).catch(() => {});
    },
  };
}

function withNote(facts: FileFacts, note: string): FileFacts {
  const { v, lang, loc, errors, ...lists } = facts;
  return { v, lang, loc, errors, note, ...lists };
}

/** Whether the first `bytes` bytes of the text in UTF-8 hold a NUL. */
function hasNul(text: string, bytes: number): boolean {
  const at = text.indexOf('\0');
  if (at < 0) return false;
  return at < bytes / 3 || Buffer.byteLength(text.slice(0, at), 'utf8') < bytes;
}

/** Whether the text takes more than `bytes` bytes in UTF-8, without encoding it when the length already tells. */
function isLongerThan(text: string, bytes: number): boolean {
  if (text.length > bytes) return true;
  return text.length * 3 > bytes && Buffer.byteLength(text, 'utf8') > bytes;
}

/** Number of ERROR and MISSING nodes. Walks with its own stack: a syntax tree can be deeper than the call stack. */
function countErrors(root: Node): number {
  if (!root.hasError) return 0;
  let errors = 0;
  const stack: Node[] = [root];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (node.isError || node.isMissing) errors++;
    for (const child of node.children) {
      if (child && (child.hasError || child.isMissing)) stack.push(child);
    }
  }
  return errors;
}

/** '' for a language the registry does not know. */
function versionOf(registry: LanguageRegistry, lang: string): string {
  const spec = registry.languages.get(lang);
  if (!spec) return '';
  const hash = createHash('sha256');
  const add = (label: string, value: string | Uint8Array): void => {
    hash.update(`${label}\0`).update(value).update('\0');
  };
  add('facts', String(FACTS_VERSION));
  add('engine', ENGINE_VERSION);
  add('language', lang);
  add('grammar', grammarDigest(registry.grammarPath(lang)));
  add('language.json', JSON.stringify(spec));
  const dir = registry.queryDir(lang);
  const queries = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.scm')).sort() : [];
  for (const name of queries) add(name, readFileSync(join(dir, name)));
  return hash.digest('hex').slice(0, 32);
}

/** SHA-256 of the grammar as the lock file next to it records it; of the file itself when the lock does not list it. */
function grammarDigest(path: string): string {
  try {
    const lock = JSON.parse(readFileSync(join(dirname(path), GRAMMAR_LOCK), 'utf8')) as { grammars?: Record<string, { file?: string; sha256?: string }> };
    for (const entry of Object.values(lock.grammars ?? {})) {
      if (entry.file === basename(path) && typeof entry.sha256 === 'string') return entry.sha256;
    }
  } catch {
    // No lock or an unreadable one: the file speaks for itself.
  }
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return '';
  }
}
