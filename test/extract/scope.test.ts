/** Which declarations are nodes, where they belong and what they are called (docs/query-conventions.md, 1.1 and 1.4). */
import { describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import type { FileFacts } from '../../src/core/types.ts';
import { throwaway } from './throwaway.ts';

const extractor = await createExtractor(loadLanguages());
const typescript = (...lines: string[]) => extractor.extract('typescript', `${lines.join('\n')}\n`);
const outline = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.l0}-${d.l1}`);
const javascript = throwaway({
  grammar: 'javascript',
  structure: `
    (function_declaration name: (identifier) @name body: (_) @body) @def.member.function
    (class_declaration name: (identifier) @name body: (_) @body) @def.type.class
    (class name: (identifier) @name body: (_) @body) @def.type.class
    (variable_declarator name: (identifier) @name value: (_)? @body) @def.member.var
    (if_statement (statement_block [(function_declaration) (class_declaration) (lexical_declaration)] @local))
    (arrow_function) @local
  `,
});

describe('what is local', () => {
  it('is what a query says, with everything inside it', async () => {
    const facts = await javascript('if (a) {\n  let x = 1;\n  var y = 2;\n  class A { }\n  function f() { var z; }\n}\nrun(() => { var hidden; });\n');
    expect(outline(facts)).toEqual(['member.var y 3-3']);
  });

  it('is not the value of a name, even if the query says so of every class', async () => {
    const facts = await typescript(
      'const A = class { a = 1 }', 'export default class { b = 1 }', 'run(class { c = 1 })', 'const list = [class { d = 1 }]',
      'class S { static Inner = class { e = 1 }; m(x = class { f = 1 }) {} }', 'x.y = class { g = 1 }', 'export const h = 1 + (class { i = 1 }).i',
    );
    expect(facts.defs.map((d) => d.sym)).toEqual(['A', 'A.a', 'default', 'default.b', 'list', 'S', 'S.Inner', 'S.m', 'h']);
  });

  it('in TypeScript is what a block hides: everything but var', async () => {
    const facts = await typescript(
      'if (a) { let x = 1; var y = 2; interface I {} }', 'try { const x = 1; var z = 2 } catch { function f() {} } finally { class C {} }',
      'for (const i of j) { let x = 1; var k = 2 }', 'switch (a) { case 1: let x = 1; var s = 2; default: const d = 1 }', '{ let bare = 1; enum E {} }', 'label: { let x = 1 }',
      'namespace N { let open = 1; if (a) { let x = 1 } }', "declare module 'm' { let far: number }",
    );
    expect(outline(facts)).toEqual([
      'member.var y 1-1', 'member.var z 2-2', 'member.var k 3-3', 'member.var s 4-4', 'type.namespace N 7-7', 'member.var N.open 7-7', 'member.var far 8-8',
    ]);
  });

  it('is a declaration that is itself said to be local, however wide its statement', async () => {
    const facts = await typescript(
      "const fs = require('fs')", "var a = require('a'), b = 2", "export const c = require('c')", "let d = require('d').d, e = require('e')()", 'const f = require(name)',
    );
    expect(facts.defs.map((d) => d.sig)).toEqual(['var b', 'let d', 'let e', 'const f']);
    expect(facts.imports.map((i) => i.spec)).toEqual(['fs', 'a', 'c', 'd', 'e']);
  });
});

describe('a declaration in the header of a member', () => {
  it('belongs to the type around the member', async () => {
    const facts = await typescript('class Shop {', '  constructor(', '    private readonly db: Db,', "    public name = 'x',", '    readonly n: N,', '    plain: P,', '  ) {', '    const x = 1', '  }', '}');
    expect(outline(facts)).toEqual(['type.class Shop 1-10', 'member.constructor Shop.constructor 2-9', 'member.field Shop.db 3-3', 'member.field Shop.name 4-4', 'member.field Shop.n 5-5']);
    expect(facts.defs.slice(2).map((d) => d.sig)).toEqual(['private readonly db: Db', 'public name', 'readonly n: N']);
  });

  it('is a neighbour of the member whatever is around', async () => {
    const c = throwaway({
      grammar: 'c',
      structure: `
        (struct_specifier name: (type_identifier) @name body: (_) @body) @def.type.struct
        (field_declaration declarator: (field_identifier) @name) @def.member.field
        (function_definition declarator: (function_declarator declarator: (identifier) @name) body: (_) @body) @def.member.function
      `,
    });
    const facts = await c('struct pair { struct half { int x; } a; } make(void) {\n  struct hidden { int y; } h;\n}\n');
    expect(outline(facts)).toEqual([
      'member.function make 1-3', 'type.struct pair 1-1', 'member.field pair.a 1-1', 'type.struct pair.half 1-1', 'member.field pair.half.x 1-1',
    ]);
  });
});

describe('a function', () => {
  it('is a method in a type, and stays a function in a namespace', async () => {
    const facts = await typescript('namespace N {', '  export function f() {}', '  export class A { m() {} }', '}');
    expect(outline(facts)).toEqual(['type.namespace N 1-4', 'member.function N.f 2-2', 'type.class N.A 3-3', 'member.method N.A.m 3-3']);
  });
});

describe('a name', () => {
  const objc = throwaway({
    grammar: 'objc',
    structure: `
      (class_interface . (identifier) @name) @def.type.class
      (class_interface . (identifier) @name [(method_declaration) (property_declaration)] @body)
      (method_declaration . (method_type) . (identifier) @name) @def.member.method
      (method_declaration ((identifier) @name . (method_parameter . ":" @name))+) @def.member.method
    `,
  });

  it('may consist of several pieces', async () => {
    const facts = await objc('@interface Box\n+ (id)box;\n- (void)setObject:(id)a forKey:(id)b;\n- (void)add:(id)a;\n@end\n');
    expect(facts.defs.map((d) => d.name)).toEqual(['Box', 'box', 'setObject:forKey:', 'add:']);
  });

  it('starts the body of a type at its first member when the grammar has no node for the body', async () => {
    const facts = await objc('@interface Box : Case\n- (void)a;\n- (void)b;\n@end\n@interface Empty\n@end\n');
    expect(facts.defs.map((d) => d.sig)).toEqual(['@interface Box : Case', '- (void)a', '- (void)b', '@interface Empty @end']);
  });

  it('is written without the signs that only make a keyword a name', async () => {
    const kotlin = throwaway({
      grammar: 'kotlin',
      spec: { comments: ['line_comment', 'block_comment'], nameStrip: ['`([^`]*)`'] },
      structure: `
        (package_header (qualified_identifier) @package)
        (class_declaration name: (identifier) @name) @def.type.class
        (class_declaration name: (identifier) @name (delegation_specifiers (delegation_specifier (user_type) @base)))
        (function_declaration (user_type) @owner name: (identifier) @name) @def.member.function
      `,
      imports: '(import (qualified_identifier) @spec (identifier)? @alias) @import',
    });
    const facts = await kotlin('package a.`in`.b\nimport c.`when`.D as `is`\nclass `do it` : `in`.Base\nfun `object`.`fun`() {}\n');
    expect(facts.pkg).toBe('a.in.b');
    expect(facts.defs.map((d) => d.sym)).toEqual(['do%20it', 'object', 'object.fun']);
    expect(facts.defs[0]!.bases?.map((base) => base.name)).toEqual(['in.Base']);
    expect(facts.imports.map(({ spec, alias }) => [spec, alias])).toEqual([['c.when.D', 'is']]);
  });
});
