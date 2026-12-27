/** What the extractor does around the rules: loading and checking a language, files it does not parse, versions, the dump tool. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { Language, Parser, type Tree } from 'web-tree-sitter';
import { createExtractor, ENGINE_VERSION } from '../../src/core/extract/index.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { PACKAGE_ROOT } from '../../src/core/paths.ts';
import { EngineLoadError, FACTS_VERSION, type Extractor, type FileFacts } from '../../src/core/types.ts';
import { deny, needsPermissions } from '../core/permissions.ts';
import { FUNCTIONS, packageRoot, type TestLanguage } from './package-root.ts';

const extractors: Extractor[] = [];
afterAll(() => {
  for (const extractor of extractors) extractor.dispose();
});

async function extractorFor(languages: Record<string, TestLanguage>): Promise<Extractor> {
  const extractor = await createExtractor(loadLanguages(packageRoot(languages)));
  extractors.push(extractor);
  return extractor;
}

let shipped: Promise<Extractor> | undefined;
async function real(): Promise<Extractor> {
  shipped ??= createExtractor().then((extractor) => {
    extractors.push(extractor);
    return extractor;
  });
  return shipped;
}

const empty = (lang: string, loc: number): FileFacts => ({ v: FACTS_VERSION, lang, loc, errors: 0, defs: [], imports: [], exports: [], refs: [] });

describe('files that are not parsed', () => {
  it('gives a language without structure.scm its line count and empty lists', async () => {
    const extractor = await extractorFor({ bare: { grammar: 'python' }, ghost: { grammar: 'no-such-grammar' } });
    expect(await extractor.extract('bare', 'def f(): pass\nx = 1\n')).toEqual(empty('bare', 2));
    expect(await extractor.extract('ghost', 'def f(): pass\nx = 1\n')).toEqual(empty('ghost', 2));
  });

  it('leaves it to the registry which languages are parsed', async () => {
    const registry = loadLanguages(packageRoot({ py: { grammar: 'python', structure: FUNCTIONS } }));
    const extractor = await createExtractor({ ...registry, isParsed: () => false });
    extractors.push(extractor);
    expect(await extractor.extract('py', 'def f(): pass\n')).toEqual(empty('py', 1));
  });

  it('treats the empty language and an unknown one the same way', async () => {
    const extractor = await real();
    expect(await extractor.extract('', 'a\nb\nc')).toEqual(empty('', 3));
    expect(await extractor.extract('cobol', 'a\n')).toEqual(empty('cobol', 1));
  });

  it('counts lines: a final line without a line break counts, an empty text has none', async () => {
    const extractor = await real();
    const loc = async (text: string) => (await extractor.extract('', text)).loc;
    expect(await loc('')).toBe(0);
    expect(await loc('a')).toBe(1);
    expect(await loc('a\n')).toBe(1);
    expect(await loc('a\nb')).toBe(2);
    expect(await loc('a\n\n')).toBe(2);
  });

  it('notes a text with a NUL in its first 8 KiB as binary', async () => {
    const extractor = await real();
    const facts = await extractor.extract('python', 'def f(): pass\n\0\n');
    expect(facts).toMatchObject({ note: 'binary', defs: [], errors: 0 });
    const late = await extractor.extract('python', `def f(): pass\n${'#'.repeat(9000)}\n"\0"\n`);
    expect(late.note).toBeUndefined();
    expect(late.defs.map((d) => d.sym)).toEqual(['f']);
  });

  it('notes a text longer than 1 MiB as too large', async () => {
    const extractor = await real();
    const line = 'x = 1\n';
    const big = await extractor.extract('python', line.repeat(Math.ceil((1024 * 1024 + 1) / line.length)));
    expect(big).toMatchObject({ note: 'too-large', defs: [] });
    expect(big.loc).toBeGreaterThan(170_000);
    const multibyte = await extractor.extract('python', `x = "${'я'.repeat(600_000)}"\n`);
    expect(multibyte.note).toBe('too-large');
    const fits = await extractor.extract('python', `x = "${'a'.repeat(1024 * 1024 - 100)}"\n`);
    expect(fits.note).toBeUndefined();
    expect(fits.defs.map((d) => d.sym)).toEqual(['x']);
  });
});

describe('broken source', () => {
  it('counts syntax errors and still returns what it could read', async () => {
    const extractor = await real();
    const python = await extractor.extract('python', 'def broken(:\n    pass\n\nclass A:\n    def m(self):\n        pass\n');
    expect(python.errors).toBeGreaterThan(0);
    expect(python.defs.map((d) => d.sym)).toEqual(expect.arrayContaining(['A', 'A.m']));

    const cut = await extractor.extract('typescript', 'export function ok(): void {}\nexport class C {\n  m() {\n    const x = [1,');
    expect(cut.errors).toBeGreaterThan(0);
    expect(cut.defs.map((d) => d.sym)).toContain('ok');
    expect(cut.loc).toBe(4);
  });

  it('reports no errors for clean source', async () => {
    const extractor = await real();
    expect((await extractor.extract('python', 'x = 1\n')).errors).toBe(0);
    expect((await extractor.extract('typescript', 'const x = 1\n')).errors).toBe(0);
  });

  it('never throws, whatever the text', async () => {
    const extractor = await real();
    const samples = ['', '\n', ')))', 'class', 'def', '@', 'export default', 'import', '\uFEFFconst a = 1', 'a\r\nb\r\n', '\uD800', 'class \uD83D {}', 'x'.repeat(50_000)];
    for (const lang of ['python', 'typescript', 'tsx']) {
      for (const text of samples) {
        const facts = await extractor.extract(lang, text);
        expect(facts.lang).toBe(lang);
      }
    }
  });

  it('survives a syntax tree deeper than the JavaScript stack would allow', async () => {
    const extractor = await real();
    const facts = await extractor.extract('python', `x = ${'('.repeat(20_000)}1${')'.repeat(20_000)}\ny = (\n`);
    expect(facts.lang).toBe('python');
  });
});

describe('a file the parser gives up on', () => {
  const SOURCE = 'def f(): pass\n';

  it.each<[string, () => Tree | null]>([
    ['returns nothing', () => null],
    ['throws', () => { throw new Error('memory access out of bounds'); }],
  ])('is noted as parse-failed with one error when the parser %s, and the next file is parsed', async (_case, fail) => {
    const extractor = await real();
    const spy = vi.spyOn(Parser.prototype, 'parse').mockImplementationOnce(fail);
    try {
      expect(await extractor.extract('python', SOURCE)).toEqual({ ...empty('python', 1), errors: 1, note: 'parse-failed' });
      expect(await extractor.extract('python', SOURCE)).toMatchObject({ errors: 0, defs: [{ sym: 'f' }] });
    } finally {
      spy.mockRestore();
    }
  });

  it('is not taken for a language that cannot be loaded when its syntax tree cannot be read', async () => {
    const extractor = await real();
    const unreadable = { get rootNode(): never { throw new Error('tree lost'); }, delete() {} } as unknown as Tree;
    const spy = vi.spyOn(Parser.prototype, 'parse').mockImplementationOnce(() => unreadable);
    try {
      const error = await extractor.extract('python', SOURCE).catch((reason: unknown) => reason);
      expect(error).toMatchObject({ message: 'tree lost' });
      expect(error).not.toBeInstanceOf(EngineLoadError);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('extraction is pure', () => {
  it('gives the same facts for the same language and text', async () => {
    const extractor = await real();
    const source = 'import os\n\nclass A(B):\n    """Doc."""\n    def m(self): pass\n';
    const first = await extractor.extract('python', source);
    const [second, third] = await Promise.all([extractor.extract('python', source), extractor.extract('python', source)]);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(first.v).toBe(FACTS_VERSION);
  });

  it('counts positions in UTF-16 units in Python too', async () => {
    const extractor = await real();
    const facts = await extractor.extract('python', '# привет 😀\nx = "😀🎉"; y = 2\ndef функция(a):\n    """Документация 😀."""\n');
    expect(facts.defs.map((d) => `${d.sym} ${d.l0}-${d.l1} | ${d.sig}`)).toEqual(['x 2-2 | x', 'y 2-2 | y', 'функция 3-4 | def функция(a)']);
    expect(facts.defs[2]!.doc).toBe('Документация 😀.');
  });
});

/** A valid .wasm file that exports a function under `name` and holds nothing else. */
function wasmExporting(name: string): Buffer {
  const section = (id: number, ...content: number[]): number[] => [id, content.length, ...content];
  const text = (value: string): number[] => [value.length, ...Buffer.from(value)];
  return Buffer.from([
    0x00, ...Buffer.from('asm'), 1, 0, 0, 0,
    ...section(0, ...text('dylink.0'), 1, 4, 0, 0, 0, 0), // Loaded as a library that needs no memory and no table.
    ...section(1, 1, 0x60, 0, 1, 0x7f), // One type: no parameters, an i32 as the result.
    ...section(3, 1, 0), // One function of that type.
    ...section(7, 1, ...text(name), 0, 0),
    ...section(10, 1, 4, 0, 0x41, 0, 0x0b), // Its body: return 0.
  ]);
}

describe('loading a language', () => {
  const LANGUAGE = { grammar: 'python', structure: FUNCTIONS };
  const extract = (extractor: Extractor, lang: string): Promise<unknown> =>
    extractor.extract(lang, 'def f(): pass\n').catch((error: unknown) => error);

  const failure = async (language: TestLanguage): Promise<string> => {
    const error = await extract(await extractorFor({ bad: language }), 'bad');
    expect(error).toBeInstanceOf(EngineLoadError);
    return (error as EngineLoadError).message;
  };

  it('fails for a language with queries and no grammar file, and only for that language', async () => {
    const root = packageRoot({ ghost: { ...LANGUAGE, grammar: 'no-such-grammar' }, py: LANGUAGE });
    const extractor = await createExtractor(loadLanguages(root));
    extractors.push(extractor);
    const error = await extract(extractor, 'ghost');
    const message = `no grammar for ghost: ${join(root, 'grammars/no-such-grammar.wasm')} is missing; copy the grammars with "npm run grammars"`;
    expect(error).toMatchObject({ message });
    expect(error).toBeInstanceOf(EngineLoadError);
    expect(await extract(extractor, 'ghost')).toMatchObject({ message });
    expect(await extract(extractor, 'py')).toMatchObject({ defs: [{ sym: 'f' }] });
  });

  /** The message for a grammar file that `damage` was let loose on, with "<file>" for its path. */
  async function grammarFailure(damage: (file: string) => void | Promise<void>): Promise<string> {
    const root = packageRoot({ bad: LANGUAGE });
    const file = join(root, 'grammars/python.wasm');
    await damage(file);
    const extractor = await createExtractor(loadLanguages(root));
    extractors.push(extractor);
    const error = await extract(extractor, 'bad');
    expect(error).toMatchObject({ message: expect.stringContaining('cannot load the grammar of bad') });
    expect(error).toBeInstanceOf(EngineLoadError);
    return (error as EngineLoadError).message.replaceAll(file, '<file>');
  }

  it.each([
    ['is empty', () => Buffer.alloc(0)],
    ['holds something else', () => Buffer.from('version https://git-lfs.github.com/spec/v1\n')],
    ['is cut in half', (bytes: Buffer) => bytes.subarray(0, bytes.length >> 1)],
    // It loads, and dies when the first query is compiled.
    ['has garbage in its tables', (bytes: Buffer) => bytes.fill(0xff, bytes.length >> 1, (bytes.length >> 1) + 4096)],
  ])('fails when the grammar file %s, with the cause in one line', async (_case, damaged) => {
    expect(await grammarFailure((file) => writeFileSync(file, damaged(readFileSync(file))))).toMatch(
      /^cannot load the grammar of bad from <file>: .+; copy the grammars again with "npm run grammars"$/,
    );
  });

  // The library itself prints the names of all functions to stdout before it gives up.
  it.each(['parse', 'tree_sitter_python_external_scanner_create'])('fails without output when a .wasm file exports only %s', async (name) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await grammarFailure((file) => writeFileSync(file, wasmExporting(name)))).toBe(
        'cannot load the grammar of bad from <file>: it holds no grammar; copy the grammars again with "npm run grammars"',
      );
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('fails when the grammar file may not be read', async (ctx) => {
    needsPermissions(ctx);
    expect(await grammarFailure(deny)).toBe(
      `cannot load the grammar of bad from <file>: EACCES: permission denied, open '<file>'; copy the grammars again with "npm run grammars"`,
    );
  });

  it('fails when the parser refuses the version of the grammar', async () => {
    const message = await grammarFailure(async (file) => {
      const bytes = readFileSync(file);
      const { abiVersion, nodeTypeCount } = await Language.load(bytes);
      // The structure of the language starts with the version, the number of symbols and the number of aliases.
      let at = 0;
      while (bytes.readUInt32LE(at) !== abiVersion || bytes.readUInt32LE(at + 4) + bytes.readUInt32LE(at + 8) !== nodeTypeCount) at++;
      bytes.writeUInt32LE(99, at);
      writeFileSync(file, bytes);
    });
    expect(message).toMatch(/^cannot load the grammar of bad from <file>: .*\b99\b.*; copy the grammars again with "npm run grammars"$/);
  });

  it('keeps the messages about queries and directives', async () => {
    const cases: [Partial<TestLanguage>, string][] = [
      [{ structure: `${FUNCTIONS}\n(no_such_node) @name\n` }, "structure.scm:2: Bad node name 'no_such_node'"],
      [{ imports: '(import_statement' }, "imports.scm:1: Bad syntax at offset 17: ''..."],
      [{ structure: `\n${FUNCTIONS} @nam` }, 'structure.scm:2: unknown capture @nam'],
      [{ uses: '(identifier) @reference' }, 'uses.scm:1: unknown capture @reference'],
      [{ structure: `(${FUNCTIONS} (#set! exportd))` }, 'structure.scm:1: unknown directive (#set! exportd)'],
      [{ structure: `(${FUNCTIONS} (#set! name))` }, 'structure.scm:1: (#set! name) needs a value'],
      [{ structure: `${FUNCTIONS}\n(lambda) @def.member.function` }, 'structure.scm:2: a pattern with @def needs @name or (#set! name …)'],
      [{ structure: '(class_definition name: (identifier)? @name) @def.type.class' }, 'structure.scm:1: a pattern with @def needs @name or (#set! name …)'],
      [{ structure: `(${FUNCTIONS} (#starts-with? @name "a"))` }, 'structure.scm:1: unsupported predicate #starts-with?'],
      [{ spec: { sigSkip: ['decorater'] } }, 'language.json: "sigSkip" lists "decorater", which is not a node type of python.wasm'],
      [{ spec: { nameStrip: ['^r#', '('] } }, 'language.json: "nameStrip" lists "(", which is not a regular expression'],
      [{ spec: { overloads: undefined } }, 'language.json: "overloads" is missing: may one name stand for several things that only their signatures tell apart?'],
      [{ spec: { overloads: true } }, 'language.json: "pairBodiless" is missing: does a declaration without a body belong to the only definition of its name?'],
      [{ spec: { pairBodiless: true } }, 'language.json: "pairBodiless" is read only where "overloads" is true'],
      [{ spec: { apart: ['function', 'protocol'] } }, 'language.json: "apart" lists "protocol", which is not a tag of structure.scm'],
      [{ spec: { ownerPath: 'first' as 'last' } }, 'language.json: "ownerPath" is "first", not "last", "whole" or "nested"'],
    ];
    for (const [change, message] of cases) {
      const root = packageRoot({ bad: { ...LANGUAGE, ...change } });
      const extractor = await createExtractor(loadLanguages(root));
      extractors.push(extractor);
      const error = await extract(extractor, 'bad');
      expect(error).toMatchObject({ message: `language "bad": ${join(root, 'queries/bad')}/${message}` });
      expect(error).toBeInstanceOf(EngineLoadError);
    }
  });

  it('names the language, the file and the parser message when a query does not compile', async () => {
    const message = await failure({ grammar: 'python', structure: `${FUNCTIONS}\n(no_such_node) @name\n` });
    expect(message).toContain('bad');
    expect(message).toContain('structure.scm');
    expect(message).toContain('no_such_node');
    expect(await failure({ grammar: 'python', structure: FUNCTIONS, imports: '(import_statement' })).toContain('imports.scm');
  });

  it('rejects a capture name it does not know', async () => {
    const message = await failure({ grammar: 'python', structure: '(function_definition name: (identifier) @nam) @def.member.function' });
    expect(message).toContain('structure.scm');
    expect(message).toContain('@nam');
    expect(await failure({ grammar: 'python', structure: '(function_definition name: (identifier) @name) @def.thing.function' })).toContain('@def.thing.function');
    expect(await failure({ grammar: 'python', structure: '(function_definition name: (identifier) @name) @def.member' })).toContain('@def.member');
    expect(await failure({ grammar: 'python', structure: FUNCTIONS, imports: '(import_statement) @imprt' })).toContain('@imprt');
    expect(await failure({ grammar: 'python', structure: FUNCTIONS, uses: '(identifier) @reference' })).toContain('@reference');
  });

  it('rejects a #set! key it does not know', async () => {
    const message = await failure({ grammar: 'python', structure: `(${FUNCTIONS} (#set! exportd))` });
    expect(message).toContain('structure.scm');
    expect(message).toContain('exportd');
    expect(await failure({ grammar: 'python', structure: FUNCTIONS, imports: '((import_statement) @import (#set! typeonly))' })).toContain('typeonly');
  });

  it('rejects a predicate it does not support and a directive that stands outside a pattern', async () => {
    expect(await failure({ grammar: 'python', structure: `(${FUNCTIONS} (#starts-with? @name "a"))` })).toContain('starts-with?');
    expect(await failure({ grammar: 'python', structure: `${FUNCTIONS} (#set! exported)` })).toMatch(/structure\.scm.*outside/s);
  });

  it('rejects a node type in language.json that the grammar does not have', async () => {
    const message = await failure({ grammar: 'python', structure: FUNCTIONS, spec: { sigSkip: ['decorater'] } });
    expect(message).toContain('language.json');
    expect(message).toContain('decorater');
  });

  it('accepts the documented captures, directives and predicates, and helper captures with an underscore', async () => {
    const extractor = await extractorFor({
      ok: {
        grammar: 'python',
        structure: `
          ((function_definition name: (identifier) @name body: (block) @body) @def.member.function
            (#match? @name "^[a-z]") (#not-eq? @name "skipped") (#not-match? @name "^zz") (#any-of? @name "f" "g") (#not-any-of? @name "h")
            (#set! exported) (#set! accessor) (#set! bodiless))
          ((class_definition name: (identifier) @_n) @def.type.class (#eq? @_n "Anonymous") (#set! name "default"))
          (class_definition name: (identifier) @name superclasses: (argument_list (identifier) @base.conforms))
          ((expression_statement (assignment left: (identifier) @name) @def.member.var) @statement (#set! hoisted))
          (lambda) @local
          (if_statement) @local.block
        `,
        imports: `
          ((import_statement name: (dotted_name) @spec) @import
            (#set! typeOnly) (#set! reexport) (#set! dynamic) (#set! star) (#set! lazy) (#set! form "plain"))
        `,
        uses: '(type (identifier) @ref)',
      },
    });
    const facts = await extractor.extract('ok', 'def f(): pass\ndef skipped(): pass\nclass Anonymous: pass\nimport os\nif os:\n  x = 1\n  class Hidden: pass\n');
    expect(facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.flags}`)).toEqual(['member.function f 7', 'type.class default 0', 'member.var x 0']);
    expect(facts.imports).toEqual([{ line: 4, spec: 'os', names: [], flags: 31, form: 'plain' }]);
  });
});

describe('version', () => {
  it('is empty for no language and stable for a language', async () => {
    const extractor = await real();
    expect(extractor.version('')).toBe('');
    expect(extractor.version('python')).toMatch(/^[0-9a-f]{16,}$/);
    expect(extractor.version('python')).toBe(extractor.version('python'));
    expect((await createExtractorOnce()).version('python')).toBe(extractor.version('python'));
    expect(ENGINE_VERSION).toMatch(/\S/);
  });

  it('differs between languages, even when they share their queries', async () => {
    const extractor = await real();
    const versions = ['python', 'typescript', 'tsx'].map((lang) => extractor.version(lang));
    expect(new Set(versions).size).toBe(3);
  });

  it('changes with the queries, with language.json and with the grammar', async () => {
    const version = async (language: TestLanguage) => (await extractorFor({ v: language })).version('v');
    const base = await version({ grammar: 'python', structure: FUNCTIONS });
    expect(await version({ grammar: 'python', structure: FUNCTIONS })).toBe(base);
    expect(await version({ grammar: 'python', structure: `${FUNCTIONS}\n` })).not.toBe(base);
    expect(await version({ grammar: 'python', structure: FUNCTIONS, imports: '(import_statement) @import' })).not.toBe(base);
    expect(await version({ grammar: 'python', structure: FUNCTIONS, spec: { sigSkip: ['decorator'] } })).not.toBe(base);
    expect(await version({ grammar: 'go', structure: FUNCTIONS })).not.toBe(base);
  });
});

async function createExtractorOnce(): Promise<Extractor> {
  const extractor = await createExtractor();
  extractors.push(extractor);
  return extractor;
}

describe('dump tool', () => {
  const dump = (...args: string[]) =>
    execFileSync(process.execPath, [join(PACKAGE_ROOT, 'src/core/extract/dump.ts'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  it('prints the facts of one file as JSON, taking the language from the extension', () => {
    const dir = mkdtempSync(join(tmpdir(), 'extract-dump-'));
    const file = join(dir, 'sample.py');
    writeFileSync(file, 'import os\n\ndef f(a):\n    """Doc."""\n');
    const facts = JSON.parse(dump(file)) as FileFacts;
    expect(facts).toMatchObject({ v: FACTS_VERSION, lang: 'python', loc: 4, errors: 0 });
    expect(facts.defs).toEqual([{ kind: 'member', tag: 'function', name: 'f', sym: 'f', parent: -1, l0: 3, l1: 4, sig: 'def f(a)', doc: 'Doc.', flags: 0 }]);
    expect(facts.imports).toEqual([{ line: 1, spec: 'os', names: [], flags: 0 }]);
  });

  it('takes the language from the second argument when it is given', () => {
    const dir = mkdtempSync(join(tmpdir(), 'extract-dump-'));
    const file = join(dir, 'component.txt');
    writeFileSync(file, 'export const App = () => <div />\n');
    const facts = JSON.parse(dump(file, 'tsx')) as FileFacts;
    expect(facts.lang).toBe('tsx');
    expect(facts.defs.map((d) => d.sym)).toEqual(['App']);
  });
});
