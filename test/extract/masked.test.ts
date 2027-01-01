/**
 * A file whose macros were masked (src/core/extract/macros.ts) has two texts. The grammar reads one of them, and
 * whatever the engine cuts out by the offsets of the tree it cuts out of the other, the one that is shown. Only a node
 * that the mask rewrote tells the two apart, so the queries here capture what no query of a real language would: the
 * modifier that the grammar read as `inline`.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import type { Extractor, FileFacts } from '../../src/core/types.ts';
import { packageRoot, type TestLanguage } from './package-root.ts';

const extractors: Extractor[] = [];
afterAll(() => {
  for (const extractor of extractors.splice(0)) extractor.dispose();
});

/** A language under its own id, which is what the mask goes by, with a few query lines in place of its queries. */
function c(queries: Omit<TestLanguage, 'grammar' | 'spec'>, lang: 'c' | 'cpp' = 'c'): (...lines: string[]) => Promise<FileFacts> {
  let ready: Promise<Extractor> | undefined;
  const start = async (): Promise<Extractor> => {
    const extractor = await createExtractor(loadLanguages(packageRoot({ [lang]: { grammar: lang, spec: { docComments: 'before' }, ...queries } })));
    extractors.push(extractor);
    return extractor;
  };
  return async (...lines) => (await (ready ??= start())).extract(lang, `${lines.join('\n')}\n`);
}

const VARIABLES = '(declaration declarator: (identifier) @name) @def.member.var';
const STATEMENTS = '(declaration declarator: (identifier) @name @def.member.var) @statement';
const lines = ({ defs }: FileFacts) => defs.map(({ name, l0, l1, doc }) => `${name} ${l0}-${l1}${doc === undefined ? '' : ` (${doc})`}`);
const ofFile = ({ doc, docLine }: FileFacts) => (doc === undefined && docLine === undefined ? null : [doc, docLine]);

describe('the text of a node that the mask rewrote', () => {
  it('is cut out of what is shown, at the place and on the line where the grammar found the node', async () => {
    const read = c({ structure: '(declaration (storage_class_specifier) @name) @def.member.var' });
    const facts = await read('LIB_BEGIN_DECLS', 'MY_API int count;', 'LIB_API int size;');
    expect(facts.errors).toBe(0);
    // The grammar read `inline` in both places, which is six characters.
    expect(facts.defs.map(({ name, l0, l1, sig }) => `${l0}-${l1} ${name}: ${sig}`)).toEqual(['2-2 MY_API: MY_API int count', '3-3 LIB_AP: LIB_API int size']);
  });

  it('names the package, the owner and the base type', async () => {
    const read = c({
      structure: `
        (translation_unit . (declaration (storage_class_specifier) @package))
        (declaration (storage_class_specifier) @owner type: (primitive_type) declarator: (identifier) @name) @def.member.var
        (declaration (storage_class_specifier) @base type: (type_identifier) declarator: (identifier) @name) @def.type.class
      `,
    });
    const facts = await read('MY_API int count;', 'UI_API shop_t first;');
    expect(facts.pkg).toBe('MY_API');
    expect(facts.defs.map(({ sym, bases }) => [sym, bases])).toEqual([
      ['MY_API', undefined],
      ['MY_API.count', undefined],
      ['first', [{ name: 'UI_API', rel: 'inherits', line: 2 }]],
    ]);
  });

  it('is the documentation that a query names', async () => {
    const read = c({ structure: '(declaration (storage_class_specifier) @doc declarator: (identifier) @name) @def.member.var' });
    expect((await read('MY_API int count;')).defs.map(({ name, doc }) => [name, doc])).toEqual([['count', 'MY_API']]);
  });

  it('begins the signature of every name of one statement', async () => {
    const read = c({ structure: STATEMENTS });
    expect((await read('MY_API int x, y;')).defs.map(({ sig }) => sig)).toEqual(['MY_API int x', 'MY_API int y']);
  });

  it('is the path, the alias and a name of an import, and what the file exports', async () => {
    const read = c({
      structure: VARIABLES,
      imports: `
        (preproc_if condition: (call_expression arguments: (argument_list) @spec)) @import
        (declaration (storage_class_specifier) @alias type: (_) @spec) @import
        (declaration (storage_class_specifier) @binding @name)
        (declaration (storage_class_specifier) @name) @export
      `,
    });
    const facts = await read('#if LIB_HAS_INCLUDE(<a.h>)', 'MY_API int count;', '#endif');
    expect(facts.imports).toEqual([
      { line: 1, spec: '(<a.h>)', names: [], flags: 0 },
      { line: 2, spec: 'int', alias: 'MY_API', names: [{ name: 'MY_API' }], flags: 0 },
    ]);
    expect(facts.exports).toEqual([{ name: 'MY_API', local: 'MY_API', line: 2 }]);
  });

  it('is a reference to a type and what qualifies one', async () => {
    const read = c({ structure: VARIABLES, uses: '(storage_class_specifier) @ref (declaration (storage_class_specifier) @qual type: (_) @ref)' });
    expect((await read('MY_API int count;')).refs).toEqual([
      { name: 'MY_API', line: 1, from: 0 },
      { name: 'int', qual: 'MY_API', line: 1, from: 0 },
    ]);
  });

  it('ends the name of a declaration where what is shown opens its arguments', async () => {
    const read = c({ structure: '(declaration) @name @def.member.var', uses: '(primitive_type) @ref' });
    // To the grammar this declaration has no brackets: all of it would be its name, and `int` no reference.
    expect((await read('LIB_OLD(1) int total;')).refs.map(({ name }) => name)).toEqual(['int']);
  });
});

describe('a word that only the grammar does not see', () => {
  const read = c({ structure: STATEMENTS });

  it('is code to the left of a comment, which documents nothing then', async () => {
    const functions = c({ structure: '(function_declarator declarator: (identifier) @name) @def.member.function' });
    expect(lines(await functions('static float', '  // About f.', '  f(float x) { return x; }'))).toEqual(['f 3-3 (About f.)']);
    expect(lines(await functions('static float', '  LIB_ATTRS // Not about f.', '  f(float x) { return x; }'))).toEqual(['f 3-3']);
  });

  it('begins the declaration it stands in front of, so that the signature keeps it', async () => {
    const facts = await read('API int one;', 'L_X(', '  2) int two;', 'LIB_API static struct s { int a; } three;');
    expect(facts.defs.map(({ l0, l1, sig }) => `${l0}-${l1} ${sig}`)).toEqual(['1-1 API int one', '2-3 L_X(2) int two', '4-4 LIB_API static struct s { int a; } three']);
  });

  it('does not begin what the grammar read apart from the keyword in place of a macro', async () => {
    const structs = c({ structure: '(struct_specifier name: (_) @name) @def.type.struct' });
    for (const macro of ['LIB_API', '__pure2', '__size(1)']) {
      expect((await structs(`${macro} struct s *open(void);`)).defs.map(({ sig }) => sig)).toEqual(['struct s']);
    }
  });

  it('begins a friend, in front of which the grammar takes no keyword for a macro of any length', async () => {
    const friends = c({ structure: '(friend_declaration (function_definition declarator: (_ declarator: (_) @name) body: (_) @body)) @def.member.function' }, 'cpp');
    const { defs } = await friends('struct A {', '  // Compares.', '  LIB_HIDE friend bool same(A a, A b) { return true; }', '};');
    expect(defs.map(({ sig, doc }) => [sig, doc])).toEqual([['LIB_HIDE friend bool same(A a, A b)', 'Compares.']]);
  });

  it('stands once in the signature of every name of one statement', async () => {
    expect((await read('API int x, y;')).defs.map(({ sig }) => sig)).toEqual(['API int x', 'API int y']);
    expect((await read('int __user x, y;')).defs.map(({ sig }) => sig)).toEqual(['int __user x', 'int __user y']);
  });

  it('does not part the declaration from what stands above it: a comment, a macro, both', async () => {
    const documented = await read('// One.', 'API int one;');
    expect([lines(documented), ofFile(documented)]).toEqual([['one 2-2 (One.)'], null]);
    expect(lines(await read('// Sizes.', 'API int x, y;'))).toEqual(['x 2-2 (Sizes.)', 'y 2-2 (Sizes.)']);
    expect(lines(await read('LIB_HOT', 'API int one;'))).toEqual(['one 1-2']);
    expect(lines(await read('// One.', 'LIB_HOT', 'API int one;'))).toEqual(['one 2-3 (One.)']);
  });
});

describe('macros in front of a declaration', () => {
  const read = c({ structure: STATEMENTS });

  it('begin it, and the comment above them documents it', async () => {
    expect(lines(await read('/// One.', 'LIB_HOT', 'int one;'))).toEqual(['one 2-3 (One.)']);
    expect(lines(await read('/// One.', 'LIB_HOT LIB_OLD(1,', '  2)', '// Why it is old.', 'LIB_PURE int one;'))).toEqual(['one 2-5 (One.)']);
  });

  it('stand in front of every name of one statement: each keeps its lines, those on the first line get the comment', async () => {
    expect(lines(await read('/// Sizes.', 'LIB_HOT', 'int x, y,', '  z;'))).toEqual(['x 3-3 (Sizes.)', 'y 3-3 (Sizes.)', 'z 4-4']);
  });

  it('are looked through once for a statement of thousands of names, as are comments and empty lines above it', async () => {
    const names = Array.from({ length: 8000 }, (_, i) => `a${i}`);
    for (const above of ['LIB_HOT\n'.repeat(8000), '// Sizes.\n'.repeat(8000), '\n'.repeat(400_000)]) {
      expect((await read(`${above}int ${names.join(', ')};`)).defs).toHaveLength(names.length);
    }
  });

  it('do not belong to a declaration that stands behind another one on its line', async () => {
    expect(lines(await read('/// Doc of a.', 'LIB_HOT', 'int a; int b;'))).toEqual(['a 2-3 (Doc of a.)', 'b 3-3']);
  });

  it('leave the word to the nearest comment below them when none stands above', async () => {
    expect(lines(await read('LIB_HOT', '// Counts.', 'LIB_OLD', 'int count;'))).toEqual(['count 1-4 (Counts.)']);
    expect(lines(await read('LIB_HOT', '// Far.', 'LIB_OLD', '// Near.', 'int count;'))).toEqual(['count 1-5 (Near.)']);
  });

  it('take the comment above them from the file, which it would describe otherwise', async () => {
    const taken = await read('// Sells things.', 'LIB_HOT', 'int count;');
    expect([lines(taken), ofFile(taken)]).toEqual([['count 2-3 (Sells things.)'], null]);
    const apart = await read('// Sells things.', '', 'LIB_HOT', 'int count;');
    expect([lines(apart), ofFile(apart)]).toEqual([['count 3-4'], ['Sells things.', 1]]);
  });

  it('are code: a comment to the right of one documents nothing', async () => {
    expect(lines(await read('LIB_HOT // Called often.', 'int one;'))).toEqual(['one 1-2']);
    expect(lines(await read('/// One.', 'LIB_HOT // Called often.', 'int one;'))).toEqual(['one 2-3 (One.)']);
    expect(lines(await read('LIB_OLD(1,', '  2) /* Why. */ // Since when.', '// One.', 'int one;'))).toEqual(['one 1-4 (One.)']);
  });

  it('are code of the file: neither a comment between them nor a later one right above them describes it', async () => {
    const between = await read('/// One.', 'LIB_HOT', '// Called often.', 'LIB_PURE', 'int one;');
    expect([lines(between), ofFile(between)]).toEqual([['one 2-5 (One.)'], null]);
    const licence = ['/* Licensed under MIT. */', ''];
    expect(ofFile(await read(...licence, '// Bogus warnings.', 'LIB_PUSH_WARNINGS', '#include <a.h>', 'int one;'))).toBeNull();
    expect(ofFile(await read(...licence, '// Counts things.', '', 'LIB_PUSH_WARNINGS', '#include <a.h>', 'int one;'))).toEqual(['Counts things.', 3]);
  });
});

describe('the signature of a macro', () => {
  it('ends with its parameters: the backslash that continues the line is not shown', async () => {
    const read = c({ structure: '(preproc_function_def name: (identifier) @name value: (_) @body) @def.member.macro' });
    const facts = await read('#define CHECK(cond) \\', '  do { check(cond); } while (0)', '#define LOG(fmt, \\\r', '            ...) \\\r', '  printf(fmt, __VA_ARGS__)');
    expect(facts.defs.map(({ sig }) => sig)).toEqual(['#define CHECK(cond)', '#define LOG(fmt, ...)']);
  });
});
