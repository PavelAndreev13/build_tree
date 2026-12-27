/** Declarations that name the type they belong to, and blocks that extend one (docs/query-conventions.md, 1.4). */
import { describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { DefFlag, type FileFacts } from '../../src/core/types.ts';
import { throwaway } from './throwaway.ts';

const extractor = await createExtractor(loadLanguages());

/** `symbol line`, and the lines of the other declarations of the node. */
const outline = (facts: FileFacts) => facts.defs.map((d) => `${d.sym} ${d.l0}${d.parts ? `[${d.parts.map((part) => part.l0).join(', ')}]` : ''}`);
const lines = (language: (source: string) => Promise<FileFacts>) => (...text: string[]) => language(`${text.join('\n')}\n`);

const cpp = lines(throwaway({
  grammar: 'cpp',
  spec: { overloads: true, pairBodiless: true },
  structure: `
    (struct_specifier name: [
      (type_identifier) @name
      (qualified_identifier name: (type_identifier) @name) @owner
      (qualified_identifier name: (qualified_identifier name: (type_identifier) @name)) @owner
    ] body: (_) @body) @def.type.struct
    (field_declaration declarator: (function_declarator declarator: (field_identifier) @name) (#set! bodiless)) @def.member.function
    (function_definition declarator: (function_declarator declarator: [
      (identifier) @name
      (qualified_identifier name: (identifier) @name) @owner
      (qualified_identifier name: (qualified_identifier name: (identifier) @name)) @owner
      (qualified_identifier name: (qualified_identifier name: (qualified_identifier name: (identifier) @name))) @owner
    ]) body: (_) @body) @def.member.function
  `,
}));
const ruby = lines(throwaway({
  grammar: 'ruby',
  spec: { ownerPath: 'nested' },
  structure: `
    (class name: [(constant) @name (scope_resolution scope: (_) @owner name: (constant) @name)]) @def.type.class
    (module name: [(constant) @name (scope_resolution scope: (_) @owner name: (constant) @name)]) @def.type.module
    (class name: (_) (body_statement) @body) @_class
    (method name: (_) @name body: (_)? @body) @def.member.method
    (singleton_method object: (constant) @owner name: (_) @name body: (_)? @body) @def.member.method
  `,
}));
const kotlin = lines(throwaway({
  grammar: 'kotlin',
  spec: { comments: ['line_comment', 'block_comment'], overloads: true, pairBodiless: false, ownerPath: 'whole' },
  structure: `
    (class_declaration name: (identifier) @name (class_body)? @body) @def.type.class
    (function_declaration [(user_type) (nullable_type)] @owner . name: (identifier) @name (function_body)? @body) @def.member.function
    (property_declaration (user_type) @owner . (variable_declaration . (identifier) @name)) @def.member.property
  `,
}));
const swift = lines(throwaway({
  grammar: 'swift',
  spec: { comments: ['comment', 'multiline_comment'], overloads: true, pairBodiless: true },
  structure: `
    (class_declaration "struct" name: (type_identifier) @name body: (_) @body) @def.type.struct
    (class_declaration "extension" name: (user_type) @name body: (_) @body) @def.ext.extension
    (function_declaration name: (simple_identifier) @name body: (_) @body) @def.member.function
  `,
}));

describe('an owner', () => {
  const types = ['struct Grid { struct Cell { void clear(); }; void clear(); };', 'struct Cell { void clear(); };'];
  const members = ['void ns::Grid::Cell::clear() {}', 'void ns::Grid::clear() {}', 'void Cell::clear() {}'];

  it('is what the longest end of its path finds in the file', async () => {
    expect(outline(await cpp(...types, ...members))).toEqual(['Grid 1', 'Grid.Cell 1', 'Grid.Cell.clear 3[1]', 'Grid.clear 4[1]', 'Cell 2', 'Cell.clear 5[2]']);
  });

  it('may stand below what names it', async () => {
    expect(outline(await cpp(...members, ...types))).toEqual(['Grid 4', 'Grid.clear 2[4]', 'Grid.Cell 4', 'Grid.Cell.clear 1[4]', 'Cell 5', 'Cell.clear 3[5]']);
  });

  it('may have an owner itself, named above or below', async () => {
    const parts = ['void Net::Socket::Impl::run() {}', 'struct Net::Socket::Impl { struct Buffer { int size; }; };', 'struct Socket { void open(); };'];
    expect(outline(await cpp(...parts))).toEqual(['Socket 3', 'Socket.Impl 2', 'Socket.Impl.run 1', 'Socket.Impl.Buffer 2', 'Socket.open 3']);
    expect(outline(await cpp(...parts.slice(0, 2)))).toEqual(['Socket 2', 'Socket.Impl 2', 'Socket.Impl.run 1', 'Socket.Impl.Buffer 2']);
  });

  it('is found only where it was put', async () => {
    expect(outline(await ruby('class A::B; end', 'class B::A; end'))).toEqual(['A 1', 'A.B 1', 'B 2', 'B.A 2']);
    expect(outline(await ruby('class A::B; end', 'class A::B::C; end', 'def B.f; end'))).toEqual(['A 1', 'A.B 1', 'A.B.C 2', 'B 3', 'B.f 3']);
  });

  it('is looked for from the nearest declaration outwards', async () => {
    const facts = await ruby('module Accounts', '  class User; end', '  class User::Profile; end', '  def Store.open; end', '  def Bank.open; end', 'end', 'class Store; end', 'class User; end');
    expect(outline(facts)).toEqual(['Accounts 1', 'Accounts.User 2', 'Accounts.User.Profile 3', 'Accounts.Bank 5', 'Accounts.Bank.open 5', 'Store 7', 'Store.open 4', 'User 8']);
  });

  it('is found in every declaration of a name', async () => {
    const facts = await ruby('module Api', '  class V1; end', 'end', 'module Api', '  class V2; end', 'end', 'class Api::V2::Orders; end');
    expect(outline(facts)).toEqual(['Api 1[4]', 'Api.V1 2', 'Api.V2 5', 'Api.V2.Orders 7']);
  });

  it('is read without pointers, references and generic arguments', async () => {
    const go = lines(throwaway({
      grammar: 'go',
      structure: `
        (type_declaration (type_spec name: (type_identifier) @name)) @def.type.struct
        (method_declaration receiver: (parameter_list (parameter_declaration type: (_) @owner)) name: (field_identifier) @name) @def.member.function
        ; made up for the test: a function belongs to the type of its first parameter
        (function_declaration name: (identifier) @name parameters: (parameter_list . (parameter_declaration type: (_) @owner))) @def.member.function
      `,
    }));
    const facts = await go('type Server struct{}', 'func (s *Server) Start() {}', 'func (c *Cache[K, V]) Get() {}', 'func Free(x pkg.Other[T]) {}');
    expect(outline(facts)).toEqual(['Server 1', 'Server.Start 2', 'Cache 3', 'Cache.Get 3', 'Other 4', 'Other.Free 4']);
  });
});

describe('an owner that the file does not have', () => {
  it('is made up under the last name of its path', async () => {
    const facts = await cpp('int x;', 'void ns::Session::open() {}', 'void Session::close() {}');
    expect(outline(facts)).toEqual(['Session 2', 'Session.open 2', 'Session.close 3']);
    expect(facts.defs[0]).toEqual({ kind: 'ext', tag: 'methods', name: 'Session', sym: 'Session', parent: -1, l0: 2, l1: 2, sig: '', flags: DefFlag.synthetic });
    expect(facts.defs.slice(1).map((d) => `${d.tag} ${d.parent}`)).toEqual(['method 0', 'method 0']);
  });

  it('is made up under its whole path where the language says so', async () => {
    const facts = await kotlin('fun Color.Companion.parse() = 1', 'fun Shade.Companion.parse() = 2', 'fun Entry.a() = 3', 'fun Map.Entry<K, V>.b() = 4', 'fun Map.Entry<K, V>?.c() = 5', 'fun Entry.d() = 6');
    expect(facts.defs.map((d) => d.name)).toEqual(['Color.Companion', 'parse', 'Shade.Companion', 'parse', 'Entry', 'a', 'd', 'Map.Entry', 'b', 'c']);
    expect(facts.defs[7]!.sym).toBe('Map%2EEntry');
  });

  it('is made up name by name where the language says so', async () => {
    const facts = await ruby('class Api::V2::Orders; end', 'class Api::V2::Users; end', 'class Api::V3::Orders; end', 'module Shop', '  class Cart; end', 'end', 'class Shop::Admin::Cart; end');
    expect(outline(facts)).toEqual([
      'Api 1', 'Api.V2 1', 'Api.V2.Orders 1', 'Api.V2.Users 2', 'Api.V3 3', 'Api.V3.Orders 3', 'Shop 4', 'Shop.Cart 5', 'Shop.Admin 7', 'Shop.Admin.Cart 7',
    ]);
  });

  it('has the lines of its first member in the text', async () => {
    const facts = await ruby('def Registry.find', 'end', 'class Registry::Entry', 'end', 'class Registry::Row; end');
    expect(facts.defs.map((d) => `${d.sym} ${d.l0}-${d.l1}`)).toEqual(['Registry 1-2', 'Registry.find 1-2', 'Registry.Entry 3-4', 'Registry.Row 5-5']);
  });

  it('gives way to the real one, which may arrive later', async () => {
    const facts = await ruby('module M', '  class A::B::C; end', 'end', 'class M::A::B; end');
    expect(outline(facts)).toEqual(['M 1', 'M.A 2', 'M.A.B 4', 'M.A.B.C 2']);
    expect(facts.defs.map((d) => d.flags)).toEqual([0, DefFlag.synthetic, 0, 0]);
    expect(facts.defs[2]).toMatchObject({ kind: 'type', tag: 'class' });
  });

  it('is never deeper than a type may be', async () => {
    const facts = await ruby(`class ${'A::'.repeat(5000)}B; end`);
    expect(facts.defs.length).toBeLessThan(100);
    expect(facts.defs.at(-1)!.name).toBe('B');
    const nested = await ruby(...Array.from({ length: 60 }, (_, i) => `class C${i}::${'A::'.repeat(60)}B`), 'end\n'.repeat(60));
    expect(Math.max(...nested.defs.map((d) => d.sym.split('.').length))).toBeLessThan(200);
  });
});

describe('a block that extends a type', () => {
  it('joins the type its path finds', async () => {
    const facts = await swift('extension App.Outer.Inner { func f() {} }', 'struct Outer { struct Inner { func g() {} } }', 'extension Outer.Inner { struct Deep {} }', 'extension Outer.Inner.Deep { func h() {} }');
    expect(outline(facts)).toEqual(['Outer 2', 'Outer.Inner 2[1, 3]', 'Outer.Inner.f 1', 'Outer.Inner.g 2', 'Outer.Inner.Deep 3[4]', 'Outer.Inner.Deep.h 4']);
  });

  it('keeps its name as written when the file has no such type', async () => {
    const facts = await swift('extension Outer.Inner<T> { func f() {} }', 'extension Outer.Inner { func g() {} }', 'extension Text { func h() {} }');
    expect(facts.defs.map((d) => `${d.name} ${d.sym}`)).toEqual(['Outer.Inner Outer%2EInner', 'f Outer%2EInner.f', 'g Outer%2EInner.g', 'Text Text', 'h Text.h']);
  });
});

describe('a namespace of TypeScript with a path as its name', () => {
  const typescript = lines((source) => extractor.extract('typescript', source));

  it('is the same place as the nested namespaces that the path spells', async () => {
    const facts = await typescript('namespace Shop.Cart { export const a = 1 }', 'namespace Shop { export namespace Cart { export const b = 1 } }', 'export declare namespace Shop.Cart.Item { const c: 1 }');
    expect(outline(facts)).toEqual(['Shop 2', 'Shop.Cart 1[2]', 'Shop.Cart.a 1', 'Shop.Cart.b 2', 'Shop.Cart.Item 3', 'Shop.Cart.Item.c 3']);
    expect(facts.defs.map((d) => d.sig)).toEqual([
      'namespace Shop', 'namespace Shop.Cart', 'export const a', 'export const b', 'export declare namespace Shop.Cart.Item', 'const c: 1',
    ]);
    expect(facts.defs[4]!.flags).toBe(DefFlag.exported);
  });

  it('has containers for the names that nothing declares', async () => {
    const facts = await typescript('namespace A.B.C { const x = 1 }', 'module A.D {}');
    expect(facts.defs.map((d) => `${d.kind} ${d.tag} ${d.sym}`)).toEqual(['ext methods A', 'ext methods A.B', 'type namespace A.B.C', 'member const A.B.C.x', 'type namespace A.D']);
  });
});

describe('a method of Go', () => {
  const go = throwaway({
    grammar: 'go',
    structure: `
      (type_declaration (type_spec name: (type_identifier) @name type: (_) @body)) @def.type.struct
      (method_declaration receiver: (parameter_list (parameter_declaration type: (_) @owner)) name: (field_identifier) @name body: (_) @body) @def.member.function
      (function_declaration name: (identifier) @name body: (_) @body) @def.member.function
      ; made up for the test: a function belongs to the type of its first parameter
      (function_declaration name: (identifier) @name parameters: (parameter_list . (parameter_declaration type: (_) @owner)))
    `,
  });
  const places = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.l0}-${d.l1}`);
  const bySym = (facts: FileFacts, sym: string) => facts.defs.find((d) => d.sym === sym)!;
  const source = [
    'package main', //                        1
    '', //                                    2
    'type Server struct{}', //                3
    '', //                                    4
    'func (s *Server) Start() {}', //         5
    '', //                                    6
    'func (c Client[T]) Do() {}', //          7
    'func (c *Client[T]) Close() {}', //      8
    '', //                                    9
    'func Free(x pkg.Other[T]) {}', //        10
    'func plain() {}', //                     11
    '',
  ].join('\n');

  it('attaches the member to the type of that name in the file', async () => {
    const facts = await go(source);
    expect(bySym(facts, 'Server.Start')).toMatchObject({ kind: 'member', tag: 'method', l0: 5, l1: 5, sig: 'func (s *Server) Start()' });
    expect(facts.defs[bySym(facts, 'Server.Start').parent]!.sym).toBe('Server');
    expect(bySym(facts, 'Server')).toMatchObject({ kind: 'type', tag: 'struct', sig: 'type Server', flags: 0 });
  });

  it('makes a synthetic container when the file has no such type', async () => {
    const facts = await go(source);
    expect(places(facts)).toEqual([
      'type.struct Server 3-3',
      'member.method Server.Start 5-5',
      'ext.methods Client 7-7',
      'member.method Client.Do 7-7',
      'member.method Client.Close 8-8',
      'ext.methods Other 10-10',
      'member.method Other.Free 10-10',
      'member.function plain 11-11',
    ]);
    expect(facts.defs.map((d) => d.parent)).toEqual([-1, 0, -1, 2, 2, -1, 5, -1]);
    expect(bySym(facts, 'Client')).toMatchObject({ name: 'Client', sig: '', flags: DefFlag.synthetic });
    expect(bySym(facts, 'Client').doc).toBeUndefined();
  });

  it('turns the tag function into method under a type or an extension', async () => {
    const facts = await go(source);
    expect(facts.defs.filter((d) => d.kind === 'member').map((d) => `${d.name}:${d.tag}`)).toEqual([
      'Start:method', 'Do:method', 'Close:method', 'Free:method', 'plain:function',
    ]);
  });
});
