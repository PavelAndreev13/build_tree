/**
 * One test per rule of docs/query-conventions.md, part 1.
 * Rules that Python or TypeScript can show run on the shipped queries; the rest (extensions, owners, attributes,
 * references, packages) run on a throwaway language: a few query lines over a real grammar.
 */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { PACKAGE_ROOT } from '../../src/core/paths.ts';
import { DefFlag, EdgeFlag, type DefFact, type Extractor, type FileFacts, type LanguageSpec } from '../../src/core/types.ts';

interface TestLanguage {
  grammar: string;
  structure: string;
  imports?: string;
  uses?: string;
  spec?: Partial<LanguageSpec>;
}

const extractors: Extractor[] = [];
afterAll(() => {
  for (const extractor of extractors) extractor.dispose();
});

/** An extractor for one throwaway language `t`, built in a temporary package root that borrows the real grammars. */
function throwaway(language: TestLanguage): (source: string) => Promise<FileFacts> {
  let ready: Promise<Extractor> | undefined;
  const start = async (): Promise<Extractor> => {
    const root = mkdtempSync(join(tmpdir(), 'extract-rules-'));
    symlinkSync(join(PACKAGE_ROOT, 'grammars'), join(root, 'grammars'));
    const dir = join(root, 'queries', 't');
    mkdirSync(dir, { recursive: true });
    const spec: LanguageSpec = {
      id: 't', name: 't', extensions: ['.t'], grammar: `${language.grammar}.wasm`,
      comments: ['comment'], docComments: 'none', overloads: false, resolver: '', scope: 'file', ...language.spec,
    };
    writeFileSync(join(dir, 'language.json'), JSON.stringify(spec));
    writeFileSync(join(dir, 'structure.scm'), language.structure);
    if (language.imports !== undefined) writeFileSync(join(dir, 'imports.scm'), language.imports);
    if (language.uses !== undefined) writeFileSync(join(dir, 'uses.scm'), language.uses);
    const extractor = await createExtractor(loadLanguages(root));
    extractors.push(extractor);
    return extractor;
  };
  return async (source) => (await (ready ??= start())).extract('t', source);
}

let shipped: Promise<Extractor> | undefined;
async function extract(lang: string, lines: string[]): Promise<FileFacts> {
  shipped ??= createExtractor().then((extractor) => {
    extractors.push(extractor);
    return extractor;
  });
  return (await shipped).extract(lang, lines.join('\n'));
}
const python = (lines: string[]) => extract('python', lines);
const typescript = (lines: string[]) => extract('typescript', lines);

/** `kind.tag sym l0-l1` for every declaration, in output order. */
const outline = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.l0}-${d.l1}`);
const bySym = (facts: FileFacts, sym: string): DefFact => {
  const found = facts.defs.find((d) => d.sym === sym);
  if (!found) throw new Error(`no declaration ${sym} among: ${facts.defs.map((d) => d.sym).join(', ')}`);
  return found;
};

const RUST: TestLanguage = {
  grammar: 'rust',
  spec: { comments: ['line_comment', 'block_comment'], attributes: ['attribute_item'], docComments: 'before' },
  structure: `
    (struct_item name: (type_identifier) @name) @def.type.struct
    (impl_item type: (type_identifier) @name body: (declaration_list) @body) @def.ext.impl
    (impl_item trait: (type_identifier) @base.conforms type: (type_identifier) @name)
    (function_item name: (identifier) @name body: (block) @body) @def.member.function
  `,
};
const rustSource = throwaway(RUST);
const rust = (lines: string[]) => rustSource(lines.join('\n'));

const GO: TestLanguage = {
  grammar: 'go',
  spec: { docComments: 'before' },
  structure: `
    (package_clause (package_identifier) @package)
    (type_declaration (type_spec name: (type_identifier) @name type: (_) @body)) @def.type.struct
    (function_declaration name: (identifier) @name body: (block)? @body) @def.member.function
    (method_declaration
      receiver: (parameter_list (parameter_declaration type: (_) @owner))
      name: (field_identifier) @name
      body: (block)? @body) @def.member.function
    ; a made-up rule for the test: a function belongs to the type of its first parameter
    (function_declaration name: (identifier) @name parameters: (parameter_list . (parameter_declaration type: (_) @owner)))
  `,
  uses: `
    (field_declaration type: (type_identifier) @ref)
    (parameter_declaration type: (pointer_type (qualified_type package: (package_identifier) @qual name: (type_identifier) @ref)))
    (parameter_declaration type: (pointer_type (qualified_type name: (type_identifier) @ref)))
    (method_declaration result: (type_identifier) @ref)
    (var_spec type: (type_identifier) @ref)
  `,
};
const go = throwaway(GO);

describe('1.1 nesting', () => {
  it('makes the nearest enclosing type the parent, and the file the parent of the rest', async () => {
    const facts = await python([
      'class A:', //                1
      '    def m(self):', //        2
      '        pass', //            3
      '', //                        4
      '    class B:', //            5
      '        def n(self):', //    6
      '            pass', //        7
      '', //                        8
      'def f():', //                9
      '    pass', //                10
      '',
    ]);
    expect(outline(facts)).toEqual([
      'type.class A 1-7',
      'member.method A.m 2-3',
      'type.class A.B 5-7',
      'member.method A.B.n 6-7',
      'member.function f 9-10',
    ]);
    expect(facts.defs.map((d) => d.parent)).toEqual([-1, 0, 0, 2, -1]);
    expect(facts.defs.map((d) => d.name)).toEqual(['A', 'm', 'B', 'n', 'f']);
  });

  it('gives a declaration inside a conditional block the parent of the block', async () => {
    const facts = await python([
      'if FAST:', //                     1
      '    def g():', //                 2
      '        pass', //                 3
      'class C:', //                     4
      '    try:', //                     5
      '        def h(self): pass', //    6
      '    except E:', //                7
      '        pass', //                 8
      '',
    ]);
    expect(outline(facts)).toEqual(['member.function g 2-3', 'type.class C 4-8', 'member.method C.h 6-6']);
    expect(facts.defs.map((d) => d.parent)).toEqual([-1, -1, 1]);
  });
});

describe('1.1 local declarations are not nodes', () => {
  it('drops everything declared inside the body of a member', async () => {
    const facts = await python([
      'def outer():', //                  1
      '    x = 1', //                     2
      '    def inner():', //              3
      '        pass', //                  4
      '    class Local:', //              5
      '        y = 2', //                 6
      '        def m(self): pass', //     7
      '    return inner', //              8
      'z = 3', //                         9
      '',
    ]);
    expect(outline(facts)).toEqual(['member.function outer 1-8', 'member.var z 9-9']);
  });

  it('drops what is declared inside a function that has no name of its own', async () => {
    const facts = await typescript([
      "describe('suite', () => {", //                          1
      '  const fixture = 1', //                                2
      '  function helper() {}', //                             3
      '  class Local { m() {} }', //                           4
      '})', //                                                 5
      'export default {', //                                   6
      '  data() { const d = 1 },', //                          7
      '  methods: { run() {} },', //                           8
      '}', //                                                  9
      'class A {', //                                          10
      '  [Symbol.iterator]() { let i = 0 }', //                11
      '  static { const s = 1 }', //                           12
      '}', //                                                  13
      'for (let i = 0; i < 3; i++) { const inLoop = i }', //   14
      'function top() {}', //                                  15
      '',
    ]);
    expect(outline(facts)).toEqual(['type.class A 10-13', 'member.function top 15-15']);
  });
});

describe('1.1 line range', () => {
  it('starts at the first decorator and leaves the comment above out', async () => {
    const facts = await python([
      '# a comment', //         1
      '@decorator', //          2
      '@other(1)', //           3
      'class A:', //            4
      '    @staticmethod', //   5
      '    def s():', //        6
      '        pass', //        7
      '',
    ]);
    expect(outline(facts)).toEqual(['type.class A 2-7', 'member.method A.s 5-7']);
    expect(facts.defs.map((d) => d.sig)).toEqual(['class A', 'def s()']);
  });

  it('starts at the modifiers and decorators of a TypeScript declaration', async () => {
    const facts = await typescript([
      '@Component({ a: 1 })', //       1
      'export class A {', //           2
      '  @Input() name: string', //    3
      "  @HostListener('x')", //       4
      '  onX() {}', //                 5
      '}', //                          6
      '',
    ]);
    expect(outline(facts)).toEqual(['type.class A 1-6', 'member.field A.name 3-3', 'member.method A.onX 4-5']);
    expect(facts.defs.map((d) => d.sig)).toEqual(['export class A', 'name: string', 'onX()']);
  });

  it('extends upward over the sibling nodes that language.json lists as attributes', async () => {
    const facts = await rust([
      '/// Doc of A.', //              1
      '#[derive(Debug)]', //           2
      '#[serde(rename = "a")]', //     3
      'pub struct A;', //              4
      '',
    ]);
    expect(outline(facts)).toEqual(['type.struct A 2-4']);
    expect(facts.defs[0]).toMatchObject({ sig: 'pub struct A', doc: 'Doc of A.' });
  });

  it('gives every name of a multi-name statement its own declarator, and a single name the whole statement', async () => {
    const facts = await typescript([
      'let a = 1,', //                     1
      '  b = 2', //                        2
      'const c =', //                      3
      '  3', //                            4
      'export const d = 4, e = 5', //      5
      '',
    ]);
    expect(outline(facts)).toEqual(['member.var a 1-1', 'member.var b 2-2', 'member.const c 3-4', 'member.const d 5-5', 'member.const e 5-5']);
    expect(facts.defs.map((d) => d.sig)).toEqual(['let a', 'let b', 'const c', 'export const d', 'export const e']);
    expect(facts.defs.map((d) => (d.flags & DefFlag.exported) !== 0)).toEqual([false, false, false, true, true]);
  });

  it('ends a node that stops at column zero of the next line on the line before', async () => {
    const c = throwaway({ grammar: 'c', structure: '(preproc_def name: (identifier) @name value: (_)? @body) @def.member.macro' });
    const facts = await c('#define A 1\n#define B 2\n');
    expect(outline(facts)).toEqual(['member.macro A 1-1', 'member.macro B 2-2']);
    expect(facts.defs.map((d) => d.sig)).toEqual(['#define A', '#define B']);
  });
});

describe('1.1 signature', () => {
  it('collapses every run of white space into one space', async () => {
    const facts = await python([
      'def f(a,', //        1
      '      b,', //        2
      '\t  c=1):', //       3
      '    pass', //        4
      '',
    ]);
    expect(facts.defs[0]!.sig).toBe('def f(a, b, c=1)');
  });

  it('cuts comments and decorators out', async () => {
    const py = await python([
      '@decorator', //             1
      'def g(a,  # first', //      2
      '      b):', //              3
      '    pass', //               4
      '',
    ]);
    expect(py.defs[0]!.sig).toBe('def g(a, b)');
    const ts = await typescript(['function h(a: number /* why */, b: string) {}', '']);
    expect(ts.defs[0]!.sig).toBe('function h(a: number, b: string)');
  });

  it('ends before the body, and at the end of a declaration that has none', async () => {
    const ts = await typescript([
      'export const x: T = make()', //              1
      'type Alias<A> =', //                         2
      '  | A', //                                   3
      'declare const y: number;', //                4
      'const f = (a: number) => a', //              5
      'abstract class S {', //                      6
      '  abstract m(): void;', //                   7
      '}', //                                       8
      '',
    ]);
    expect(ts.defs.map((d) => `${d.sym}: ${d.sig}`)).toEqual([
      'x: export const x: T',
      'Alias: type Alias<A>',
      'y: declare const y: number',
      'f: const f = (a: number)',
      'S: abstract class S',
      'S.m: abstract m(): void',
    ]);
    const py = await python(['x: int = 5', 'y: str', 'def f(): pass', '']);
    expect(py.defs.map((d) => d.sig)).toEqual(['x: int', 'y: str', 'def f()']);
  });

  it('cuts a signature longer than 240 characters to 239 and an ellipsis', async () => {
    const params = Array.from({ length: 30 }, (_, i) => `parameter_number_${i}`).join(', ');
    const full = `def long(${params})`;
    expect(full.length).toBeGreaterThan(240);
    const facts = await python([`${full}:`, '    pass', '']);
    expect(facts.defs[0]!.sig).toBe(full.slice(0, 239) + '…');
    expect(facts.defs[0]!.sig.length).toBe(240);
  });
});

describe('1.1 documentation', () => {
  it('takes the comment directly above the declaration', async () => {
    const facts = await typescript([
      '/** Doc of f. */', //             1
      'function f() {}', //              2
      '', //                             3
      '/**', //                          4
      ' * First line of g.', //          5
      ' * Second line.', //              6
      ' */', //                          7
      'function g() {}', //              8
      '', //                             9
      '// line one', //                  10
      '// line two', //                  11
      'function h() {}', //              12
      '', //                             13
      '// detached', //                  14
      '', //                             15
      'function i() {}', //              16
      'const a = 1 // trailing', //      17
      'function j() {}', //              18
      '/** Class doc. */', //            19
      '@decorator', //                   20
      'class K {}', //                   21
      '',
    ]);
    expect(Object.fromEntries(facts.defs.map((d) => [d.sym, d.doc]))).toEqual({
      f: 'Doc of f.',
      g: 'First line of g. Second line.',
      h: 'line one line two',
      i: undefined,
      a: undefined,
      j: undefined,
      K: 'Class doc.',
    });
  });

  it('takes the first paragraph of a documentation string', async () => {
    const facts = await python([
      'def f():', //                         1
      '    """Doc of f."""', //              2
      'class A:', //                         3
      '    """', //                          4
      '    Doc of A.', //                    5
      '', //                                 6
      '    More.', //                        7
      '    """', //                          8
      '    def m(self):', //                 9
      "        'Single quoted.'", //         10
      'def g():', //                         11
      '    x = 1', //                        12
      '    """Not a docstring."""', //       13
      '',
    ]);
    expect(Object.fromEntries(facts.defs.map((d) => [d.sym, d.doc]))).toEqual({
      f: 'Doc of f.',
      A: 'Doc of A.',
      'A.m': 'Single quoted.',
      g: undefined,
    });
  });

  it('leaves out what is not for a reader', async () => {
    const facts = await typescript([
      '/// <reference types="node" />', //                                1
      '// @ts-expect-error the types are wrong', //                       2
      'function f() {}', //                                               3
      '/** Sells {@link Shop.goods | goods} to {@link Person}. */', //    4
      '// eslint-disable-next-line no-empty-function', //                 5
      'function g() {}', //                                               6
      '/** @deprecated Use {@link g}. */', //                             7
      'function h() {}', //                                               8
      '',
    ]);
    expect(Object.fromEntries(facts.defs.map((d) => [d.sym, d.doc]))).toEqual({ f: undefined, g: 'Sells goods to Person.', h: undefined });
  });

  it('finds what the file says about itself', async () => {
    const describe = async (facts: Promise<FileFacts>) => (({ doc, docLine }) => [doc, docLine])(await facts);
    expect(await describe(typescript(['#!/usr/bin/env node', '/**', ' * @module shop', ' * Sells goods.', ' */', "import './a.js';", '']))).toEqual(['Sells goods.', 4]);
    expect(await describe(python(['#!/usr/bin/env python3', '"""Sells goods."""', 'import os', '']))).toEqual(['Sells goods.', 2]);
    expect(await describe(python(['# Sells goods.', 'import os', '']))).toEqual([undefined, undefined]);
  });
});

describe('1.3 base types', () => {
  it('keeps the name as written, without generic arguments and call parentheses', async () => {
    const py = await python(['class A(B, abc.ABC, Generic[T], make(1), metaclass=M):', '    pass', '']);
    expect(py.defs[0]!.bases).toEqual([
      { name: 'B', rel: 'inherits', line: 1 },
      { name: 'abc.ABC', rel: 'inherits', line: 1 },
      { name: 'Generic', rel: 'inherits', line: 1 },
      { name: 'make', rel: 'inherits', line: 1 },
    ]);
    const ts = await typescript([
      'class A<T> extends Base<T>', //         1
      '  implements I, J.K<T> {}', //          2
      'interface L extends M, N<string> {}', //3
      '',
    ]);
    expect(bySym(ts, 'A').bases).toEqual([
      { name: 'Base', rel: 'inherits', line: 1 },
      { name: 'I', rel: 'conforms', line: 2 },
      { name: 'J.K', rel: 'conforms', line: 2 },
    ]);
    expect(bySym(ts, 'L').bases).toEqual([
      { name: 'M', rel: 'inherits', line: 3 },
      { name: 'N', rel: 'inherits', line: 3 },
    ]);
  });
});

describe('1.5 imports', () => {
  it('gives one fact per imported module, with bindings, aliases and star', async () => {
    const facts = await python([
      'import a.b', //                     1
      'import a.b as c', //                2
      'import x, y', //                    3
      'from .m import n, o as p', //       4
      'from . import q', //                5
      'from pkg import *', //              6
      '',
    ]);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'a.b', names: [], flags: 0 },
      { line: 2, spec: 'a.b', alias: 'c', names: [], flags: 0 },
      { line: 3, spec: 'x', names: [], flags: 0 },
      { line: 3, spec: 'y', names: [], flags: 0 },
      { line: 4, spec: '.m', names: [{ name: 'n' }, { name: 'o', alias: 'p' }], flags: 0 },
      { line: 5, spec: '.', names: [{ name: 'q' }], flags: 0 },
      { line: 6, spec: 'pkg', names: [], flags: EdgeFlag.star },
    ]);
  });

  it('marks imports inside a @typeonly region and inside a @lazy region', async () => {
    const facts = await python([
      'import typing', //                        1
      'from typing import TYPE_CHECKING', //     2
      'if TYPE_CHECKING:', //                    3
      '    from .types import T', //             4
      'else:', //                                5
      '    import runtime_only', //              6
      'if typing.TYPE_CHECKING:', //             7
      '    import heavy', //                     8
      'def f():', //                             9
      '    import lazy_mod', //                  10
      '    from .l import z', //                 11
      '',
    ]);
    expect(facts.imports.map((i) => `${i.line} ${i.spec} ${i.flags}`)).toEqual([
      '1 typing 0',
      '2 typing 0',
      `4 .types ${EdgeFlag.typeOnly}`,
      '6 runtime_only 0',
      `8 heavy ${EdgeFlag.typeOnly}`,
      `10 lazy_mod ${EdgeFlag.lazy}`,
      `11 .l ${EdgeFlag.lazy}`,
    ]);
  });

  it('merges the matches that capture one import node', async () => {
    const facts = await typescript([
      "import d, { a as b, type C } from './x'", //    1
      "import * as ns from './y'", //                  2
      "import type { T } from './t'", //               3
      "import './side'", //                            4
      "import x = require('y')", //                    5
      "export { e as f } from './e'", //               6
      "export * from './s'", //                        7
      "export * as ns2 from './n'", //                 8
      "export type { A1 } from './a'", //              9
      "const lazy = () => import('./l')", //           10
      "const req = require('./r')", //                 11
      '',
    ]);
    expect(facts.imports).toEqual([
      { line: 1, spec: './x', names: [{ name: 'default', alias: 'd' }, { name: 'a', alias: 'b' }, { name: 'C', typeOnly: true }], flags: 0 },
      { line: 2, spec: './y', names: [{ name: '*', alias: 'ns' }], flags: 0 },
      { line: 3, spec: './t', names: [{ name: 'T' }], flags: EdgeFlag.typeOnly },
      { line: 4, spec: './side', names: [], flags: 0 },
      { line: 5, spec: 'y', alias: 'x', names: [], flags: 0 },
      { line: 6, spec: './e', names: [{ name: 'e', alias: 'f' }], flags: EdgeFlag.reexport },
      { line: 7, spec: './s', names: [], flags: EdgeFlag.reexport | EdgeFlag.star },
      { line: 8, spec: './n', names: [{ name: '*', alias: 'ns2' }], flags: EdgeFlag.reexport },
      { line: 9, spec: './a', names: [{ name: 'A1' }], flags: EdgeFlag.reexport | EdgeFlag.typeOnly },
      { line: 10, spec: './l', names: [], flags: EdgeFlag.dynamic | EdgeFlag.lazy },
      { line: 11, spec: './r', alias: 'req', names: [], flags: EdgeFlag.dynamic },
    ]);
  });

  it('writes the specifier without quotes and angle brackets, and keeps the form label', async () => {
    const c = throwaway({
      grammar: 'c',
      structure: '(preproc_def name: (identifier) @name) @def.member.macro',
      imports: `
        (preproc_include path: (_) @spec) @import
        ((preproc_include path: (system_lib_string)) @import (#set! form "system"))
      `,
    });
    const facts = await c('#include <stdio.h>\n#include "local.h"\n');
    expect(facts.imports).toEqual([
      { line: 1, spec: 'stdio.h', names: [], flags: 0, form: 'system' },
      { line: 2, spec: 'local.h', names: [], flags: 0 },
    ]);
  });

  it('reads a specifier of several nodes from the first to the last', async () => {
    const swift = throwaway({
      grammar: 'swift',
      structure: '',
      imports: `
        ((import_declaration "func" (identifier . (simple_identifier) @spec (simple_identifier)* @spec . (simple_identifier) @name @binding .)) @import (#set! form "func"))
      `,
    });
    const facts = await swift('import func Darwin.C.fputs\nimport func Glibc.puts\n');
    expect(facts.imports).toEqual([
      { line: 1, spec: 'Darwin.C', names: [{ name: 'fputs' }], flags: 0, form: 'func' },
      { line: 2, spec: 'Glibc', names: [{ name: 'puts' }], flags: 0, form: 'func' },
    ]);
  });

  it('writes a specifier of several lines on one line and leaves the spaces of the others alone', async () => {
    const rust = throwaway({
      grammar: 'rust',
      structure: '',
      imports: '(use_declaration argument: (_) @spec) @import',
      spec: { comments: ['line_comment'] },
    });
    const facts = await rust('use a::{\n    b,\n\tc  as d,\r\n};\nuse a::{b,  c};\n');
    expect(facts.imports.map((i) => i.spec)).toEqual(['a::{ b, c  as d, }', 'a::{b,  c}']);
  });

  it('keeps the quotes of a specifier that is an expression', async () => {
    const php = throwaway({
      grammar: 'php',
      structure: '',
      imports: `
        ((require_expression (_) @spec) @import (#set! verbatim))
        (require_expression (string) @spec) @import
      `,
    });
    const facts = await php(`<?php\nrequire "modules/$name.php";\nrequire 'a.php';\n`);
    expect(facts.imports.map((i) => i.spec)).toEqual(['"modules/$name.php"', 'a.php']);
  });

  it('gives a binding to the import it is captured with, wherever it stands', async () => {
    const javascript = throwaway({
      grammar: 'javascript',
      structure: '',
      imports: `
        (call_expression arguments: (arguments (string) @spec)) @import
        (variable_declarator
          name: (object_pattern (shorthand_property_identifier_pattern) @name @binding)
          value: (call_expression) @import)
        (variable_declarator
          name: (object_pattern (pair_pattern key: (_) @name value: (identifier) @alias) @binding)
          value: (call_expression) @import)
      `,
    });
    const facts = await javascript("const { b, c: d, a } = require('x'), { e } = require('y');\nrequire('z');\n");
    expect(facts.imports).toEqual([
      { line: 1, spec: 'x', names: [{ name: 'b' }, { name: 'c', alias: 'd' }, { name: 'a' }], flags: 0 },
      { line: 1, spec: 'y', names: [{ name: 'e' }], flags: 0 },
      { line: 2, spec: 'z', names: [], flags: 0 },
    ]);
  });

  it('drops a binding that no import node encloses', async () => {
    const py = throwaway({
      grammar: 'python',
      structure: '(function_definition name: (identifier) @name) @def.member.function',
      imports: `
        (import_from_statement module_name: (_) @spec) @import
        (aliased_import name: (_) @name alias: (identifier) @alias) @binding
      `,
    });
    const facts = await py('import a as b\nfrom m import n as o\n');
    expect(facts.imports).toEqual([{ line: 2, spec: 'm', names: [{ name: 'n', alias: 'o' }], flags: 0 }]);
  });
});

describe('1.6 local exports', () => {
  it('records the exported name next to the local one', async () => {
    const facts = await typescript([
      'const a = 1, b = 2', //             1
      'function foo() {}', //              2
      'export { a, b as c }', //           3
      'export default foo', //             4
      'export default class Foo {}', //    5
      'export default function bar() {}', //6
      '',
    ]);
    expect(facts.exports).toEqual([
      { name: 'a', local: 'a', line: 3 },
      { name: 'c', local: 'b', line: 3 },
      { name: 'default', local: 'foo', line: 4 },
      { name: 'default', local: 'Foo', line: 5 },
      { name: 'default', local: 'bar', line: 6 },
    ]);
  });
});

describe('1.7 references to types', () => {
  it('records every mention with the innermost declaration that contains it', async () => {
    const facts = await go([
      'package main', //                                     1
      '', //                                                 2
      'type Server struct {', //                             3
      '\tclient Client', //                                  4
      '}', //                                                5
      '', //                                                 6
      'func (s *Server) Do(r *http.Request) Other {', //     7
      '\tvar x Local', //                                    8
      '\treturn nil', //                                     9
      '}', //                                                10
      '', //                                                 11
      'var top Top', //                                      12
      '',
    ].join('\n'));
    expect(facts.defs.map((d) => d.sym)).toEqual(['Server', 'Server.Do']);
    expect(facts.refs).toEqual([
      { name: 'Client', line: 4, from: 0 },
      { name: 'Request', qual: 'http', line: 7, from: 1 },
      { name: 'Other', line: 7, from: 1 },
      { name: 'Local', line: 8, from: 1 },
      { name: 'Top', line: 12, from: -1 },
    ]);
  });

  it('charges a mention inside a local declaration to the member that survives', async () => {
    const py = throwaway({
      grammar: 'python',
      structure: '(function_definition name: (identifier) @name body: (block) @body) @def.member.function',
      uses: '(type (identifier) @ref)',
    });
    const facts = await py('def first(): pass\ndef outer():\n    def inner(a: Inner): pass\n');
    expect(facts.defs.map((d) => d.sym)).toEqual(['first', 'outer']);
    expect(facts.refs).toEqual([{ name: 'Inner', line: 3, from: 1 }]);
  });

  it('leaves out what a declaration says anyway: its name, the type it belongs to and its base types, but not their arguments', async () => {
    const every = throwaway({
      ...GO,
      structure: `${GO.structure}
        (type_spec name: (type_identifier) @name type: (struct_type (field_declaration_list (field_declaration !name type: (_) @base))))`,
      uses: `
        (type_identifier) @ref
        (qualified_type package: (package_identifier) @qual name: (type_identifier) @ref)`,
    });
    const facts = await every([
      'package main', //                                     1
      '', //                                                 2
      'type Box[T Limit] struct {', //                       3
      '\tBase[Item]', //                                     4
      '\t*io.Reader', //                                     5
      '\tnext *Box[pkg.Item]', //                            6
      '}', //                                                7
      '', //                                                 8
      'func (b *Box[K]) Put(item Item) {', //                9
      '\ttype local struct{ Item }', //                      10
      '}', //                                                11
      '',
    ].join('\n'));
    expect(facts.defs.map((d) => [d.sym, d.bases?.map((base) => base.name)])).toEqual([['Box', ['Base', 'io.Reader']], ['Box.Put', undefined]]);
    expect(facts.refs).toEqual([
      { name: 'Limit', line: 3, from: 0 },
      { name: 'Item', line: 4, from: 0 },
      { name: 'Box', line: 6, from: 0 },
      { name: 'Item', qual: 'pkg', line: 6, from: 0 },
      { name: 'K', line: 9, from: 1 },
      { name: 'Item', line: 9, from: 1 },
      // The local type is no node, so what it embeds is a use by the function.
      { name: 'Item', line: 10, from: 1 },
    ]);
  });

  it('has no references for a language without uses.scm', async () => {
    const facts = await python(['def f(a: A) -> B: pass', '']);
    expect(facts.refs).toEqual([]);
  });
});

describe('1.8 package', () => {
  it('records the package the file declares for itself', async () => {
    expect((await go('package main\n\nfunc plain() {}\n')).pkg).toBe('main');
    expect('pkg' in (await python(['x = 1', '']))).toBe(false);
  });
});
