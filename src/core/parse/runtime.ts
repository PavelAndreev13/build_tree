/**
 * The only module that talks to web-tree-sitter. The library is imported on first use, so that code which
 * never parses (read queries, the address codec, the store) does not load the parser.
 */
import { readFileSync } from 'node:fs';
import type { Language, Node, Query, QueryMatch, Tree } from 'web-tree-sitter';

export type { Language, Node, Query, QueryMatch, Tree };

export interface ParseRuntime {
  /** The grammar stored at `path`, loaded once. Rejects when the file cannot be read or the parser cannot use it. */
  loadLanguage(path: string): Promise<Language>;
  /** Null when the parser gives up. The caller owns the tree and must delete() it. */
  parse(language: Language, text: string): Tree | null;
  /** A compiled query, freed by dispose(). Throws the parser's own error when the text is not a valid query. */
  compile(language: Language, text: string): Query;
  /** Free the parser and every compiled query. */
  dispose(): void;
}

/** The captures of one pattern of a query; `always`: every match of the pattern has the capture. */
export function capturesOf(query: Query, pattern: number): { name: string; always: boolean }[] {
  // Per capture name of the query how often it occurs in the pattern: 0 never, 1 `?`, 2 `*`, 3 once, 4 `+`.
  const quantifiers = query.captureQuantifiers[pattern]!;
  return query.captureNames.flatMap((name, index) => (quantifiers[index]! > 0 ? [{ name, always: quantifiers[index]! >= 3 }] : []));
}

type Api = typeof import('web-tree-sitter');

/** What is used here of an API that neither the ES library nor the types of Node declare. */
declare const WebAssembly: {
  compile(bytes: Uint8Array): Promise<object>;
  Module: { exports(module: object): { name: string }[] };
  RuntimeError: ErrorConstructor;
};

/** Parser.init() sets up one WebAssembly module for the whole process, so it runs once however many runtimes exist. */
let api: Promise<Api> | undefined;

function loadApi(): Promise<Api> {
  api ??= import('web-tree-sitter').then(async (module) => {
    // The library prints why it fails and then fails with the same reason, which is enough.
    await module.Parser.init({ print() {}, printErr() {} });
    return module;
  });
  return api;
}

/** Whether the parser or the grammar itself died, which no text of a query brings about. */
export function isCrash(error: unknown): boolean {
  return error instanceof WebAssembly.RuntimeError;
}

/** Whether a function that a .wasm file exports makes it a grammar: the rule of the library. */
function isGrammarFunction(name: string): boolean {
  return /^tree_sitter_\w+$/.test(name) && !name.includes('external_scanner_');
}

export async function createRuntime(): Promise<ParseRuntime> {
  const { Parser, Language, Query } = await loadApi();
  const parser = new Parser();
  const languages = new Map<string, Promise<Language>>();
  const queries: Query[] = [];
  let disposed = false;

  const load = async (path: string): Promise<Language> => {
    const module = await WebAssembly.compile(readFileSync(path));
    // Not left to the library: it would print all the names to stdout.
    if (!WebAssembly.Module.exports(module).some(({ name }) => isGrammarFunction(name))) {
      throw new Error('it holds no grammar');
    }
    const language = Language.loadSync(module);
    // Refuses a grammar made for another version of the parser, which would otherwise fail file by file.
    parser.setLanguage(language);
    return language;
  };

  return {
    loadLanguage(path) {
      let language = languages.get(path);
      if (!language) languages.set(path, (language = load(path)));
      return language;
    },

    parse(language, text) {
      parser.setLanguage(language);
      try {
        return parser.parse(text);
      } catch (error) {
        // A parse that died half way leaves its state in the parser.
        parser.reset();
        throw error;
      }
    },

    compile(language, text) {
      const query = new Query(language, text);
      queries.push(query);
      return query;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const query of queries.splice(0)) query.delete();
      languages.clear();
      parser.delete();
    },
  };
}
