import type { LanguageRegistry } from '../../src/core/lang/registry.ts';
import { DefFlag, EdgeFlag, FACTS_VERSION } from '../../src/core/types.ts';
import type { DefFact, Extractor, FileFacts, ImportFact, ImportName } from '../../src/core/types.ts';

export type ExtractorFactory = (registry: LanguageRegistry) => Promise<Extractor>;

const TS_LIKE = new Set(['typescript', 'tsx', 'javascript']);

function names(list: string): ImportName[] {
  return list
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, alias] = part.split(/\s+as\s+/);
      return alias === undefined ? { name: name! } : { name: name!, alias };
    });
}

function def(tag: string, name: string, line: number, sig: string, base: string | undefined, flags: number): DefFact {
  return {
    kind: tag === 'class' ? 'type' : 'member',
    tag,
    name,
    sym: name,
    parent: -1,
    l0: line,
    l1: line,
    sig,
    ...(base === undefined ? {} : { bases: [{ name: base, rel: 'inherits' as const, line }] }),
    flags,
  };
}

/**
 * Facts of a tiny line-by-line subset of TypeScript and Python: top-level declarations with one base class,
 * and one-line imports. A line with "???" counts as a syntax error.
 */
function extract(lang: string, source: string): FileFacts {
  const defs: DefFact[] = [];
  const imports: ImportFact[] = [];
  let errors = 0;
  const lines = source.split('\n');
  if (lines.at(-1) === '') lines.pop();

  lines.forEach((text, i) => {
    const line = i + 1;
    let m: RegExpExecArray | null;
    if (TS_LIKE.has(lang)) {
      if (text.includes('???')) errors++;
      if ((m = /^(export )?(function|class|const) (\w+)(?: extends (\w+))?/.exec(text))) {
        defs.push(def(m[2]!, m[3]!, line, m[0], m[4], m[1] ? DefFlag.exported : 0));
      } else if ((m = /^(import|export) \{(.*)\} from '(.*)'/.exec(text))) {
        imports.push({ line, spec: m[3]!, names: names(m[2]!), flags: m[1] === 'export' ? EdgeFlag.reexport : 0 });
      }
    } else if (lang === 'python') {
      if (text.includes('???')) errors++;
      if ((m = /^(def|class) (\w+)(?:\((\w+)\))?/.exec(text))) {
        defs.push(def(m[1] === 'def' ? 'function' : 'class', m[2]!, line, m[0], m[1] === 'class' ? m[3] : undefined, 0));
      } else if ((m = /^from (\S+) import (.+)/.exec(text))) {
        imports.push({ line, spec: m[1]!, names: names(m[2]!), flags: 0 });
      } else if ((m = /^import ([\w.]+)/.exec(text))) {
        imports.push({ line, spec: m[1]!, names: [], flags: 0 });
      }
    }
  });

  return { v: FACTS_VERSION, lang, loc: lines.length, errors, defs, imports, exports: [], refs: [] };
}

export const createFakeExtractor: ExtractorFactory = async () => ({
  extract: async (lang, source) => extract(lang, source),
  version(lang) {
    // A real engine derives the version from the grammar and the queries, and '' has neither.
    if (lang === '') throw new Error('no version without a language');
    return `fake-${lang}`;
  },
  dispose() {},
});

export interface Spy {
  factory: ExtractorFactory;
  /** Sources given to the extractor since the last reset, with their language. */
  calls: { lang: string; source: string }[];
  disposed: number;
}

/** Record what the extractor made by `factory` is asked for; `before` runs ahead of each extraction and may throw. */
export function spyOn(factory: ExtractorFactory, before: (source: string) => void = () => {}): Spy {
  const spy: Spy = {
    calls: [],
    disposed: 0,
    factory: async (registry) => {
      const inner = await factory(registry);
      return {
        async extract(lang, source) {
          spy.calls.push({ lang, source });
          before(source);
          return inner.extract(lang, source);
        },
        version: (lang) => inner.version(lang),
        dispose() {
          spy.disposed++;
          inner.dispose();
        },
      };
    },
  };
  return spy;
}
