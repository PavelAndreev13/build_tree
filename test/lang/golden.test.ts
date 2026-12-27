/**
 * Reference fixtures: test/fixtures/lang/<id>/<case>/<file> with <file>.expected.json next to it, written from
 * docs/query-conventions.md without sight of the queries or the engine. The extracted facts are brought to the
 * shape of part 3 of that document and compared whole.
 *
 * A language whose queries directory has no structure.scm cannot be run. It shows as one skipped test that
 * carries its name and the number of its cases, never as a pass.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { loadLanguages, STRUCTURE_FILE } from '../../src/core/lang/registry.ts';
import { PACKAGE_ROOT } from '../../src/core/paths.ts';
import { DefFlag, EdgeFlag, type Extractor, type FileFacts } from '../../src/core/types.ts';

const FIXTURES = join(PACKAGE_ROOT, 'test', 'fixtures', 'lang');
const EXPECTED = '.expected.json';

interface Expected {
  defs?: { flags?: unknown }[];
  imports?: { form?: unknown }[];
  refs?: unknown;
  [key: string]: unknown;
}

/** Every *.expected.json under the directory, as paths relative to FIXTURES, sorted. */
function expectedFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) expectedFiles(path, found);
    else if (entry.name.endsWith(EXPECTED)) found.push(relative(FIXTURES, path).split(sep).join('/'));
  }
  return found.sort();
}

function flagNames(flags: number, bits: Readonly<Record<string, number>>): string[] {
  return Object.keys(bits).filter((name) => (flags & bits[name]!) !== 0).sort();
}

/**
 * The facts in the shape of a fixture. Three optional fields are part of the shape only where the fixture
 * wrote them: `form` of an import, `flags` of a declaration and the list `refs`.
 */
function toFixtureShape(facts: FileFacts, expected: Expected): unknown {
  return {
    lang: facts.lang,
    pkg: facts.pkg ?? null,
    ...(facts.doc !== undefined ? { doc: facts.doc, docLine: facts.docLine } : {}),
    defs: facts.defs.map((def, i) => ({
      sym: def.sym,
      kind: def.kind,
      tag: def.tag,
      l0: def.l0,
      l1: def.l1,
      sig: def.sig,
      ...(def.doc !== undefined ? { doc: def.doc } : {}),
      ...(def.bases ? { bases: def.bases.map((base) => (base.rel === 'conforms' ? `${base.name}:conforms` : base.name)) } : {}),
      ...(def.parts ? { parts: def.parts.map((part) => [part.l0, part.l1]) } : {}),
      ...(expected.defs?.[i]?.flags !== undefined ? { flags: flagNames(def.flags, DefFlag) } : {}),
    })),
    imports: facts.imports.map((imported, i) => ({
      line: imported.line,
      spec: imported.spec,
      ...(imported.alias !== undefined ? { alias: imported.alias } : {}),
      names: imported.names.map((name) => `${name.name}${name.alias !== undefined ? ` as ${name.alias}` : ''}${name.typeOnly ? ' (type)' : ''}`),
      flags: flagNames(imported.flags, EdgeFlag),
      ...(expected.imports?.[i]?.form !== undefined && imported.form !== undefined ? { form: imported.form } : {}),
    })),
    exports: facts.exports,
    ...(expected.refs !== undefined ? {
      refs: facts.refs.map(({ line, name, qual, from }) => ({
        line, name, ...(qual !== undefined ? { qual } : {}), ...(from >= 0 ? { from: facts.defs[from]!.sym } : {}),
      })),
    } : {}),
  };
}

const registry = loadLanguages();
const byLanguage = new Map<string, string[]>();
for (const file of expectedFiles(FIXTURES)) {
  const lang = file.slice(0, file.indexOf('/'));
  const cases = byLanguage.get(lang);
  if (cases) cases.push(file);
  else byLanguage.set(lang, [file]);
}

let extractor: Promise<Extractor> | undefined;
afterAll(async () => {
  (await extractor)?.dispose();
});

describe('reference fixtures', () => {
  if (byLanguage.size === 0) {
    it.skip('no fixtures under test/fixtures/lang', () => {});
    return;
  }
  const notRun: string[] = [];
  for (const [lang, files] of byLanguage) {
    const runnable = registry.languages.has(lang) && existsSync(join(registry.queryDir(lang), STRUCTURE_FILE));
    if (!runnable) {
      it.skip(`${lang}: ${files.length} cases NOT RUN, the language has no ${STRUCTURE_FILE} yet`, () => {});
      notRun.push(`${lang} (${files.length})`);
      continue;
    }
    describe(`${lang}: ${files.length} cases`, () => {
      for (const file of files) {
        it(file.slice(lang.length + 1, -EXPECTED.length), async () => {
          const expected = JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as Expected;
          const source = readFileSync(join(FIXTURES, file.slice(0, -EXPECTED.length)), 'utf8');
          const facts = await (await (extractor ??= createExtractor(registry))).extract(lang, source);
          expect(toFixtureShape(facts, expected)).toEqual(expected);
        });
      }
    });
  }
  // The default reporter prints neither the names of skipped tests nor what a passing file logs to the console;
  // a line written straight to stderr keeps the gap in sight there too.
  beforeAll(() => {
    if (notRun.length > 0) process.stderr.write(`reference fixtures NOT RUN, no ${STRUCTURE_FILE} yet: ${notRun.join(', ')}\n`);
  });
});
