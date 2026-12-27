/** Declarations with one name in one place: what they are together, and who is called by the plain name (docs/query-conventions.md, 1.2). */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { DefFlag, type DefFact, type FileFacts, type LanguageSpec } from '../../src/core/types.ts';
import { throwaway } from './throwaway.ts';

const extractor = await createExtractor(loadLanguages());
type Extract = (...text: string[]) => Promise<FileFacts>;
const lines = (language: (source: string) => Promise<FileFacts>): Extract => (...text) => language(`${text.join('\n')}\n`);
const python = lines((source) => extractor.extract('python', source));
const typescript = lines((source) => extractor.extract('typescript', source));

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const hash = (text: string) => sha(text).slice(0, 4);
/** `tag symbol line`, and the lines of the other declarations of the node. A suffix is shown as the signature it stands for. */
function outline(facts: FileFacts, signatures: readonly string[] = []): string[] {
  const shown = (d: DefFact) => signatures.reduce((sym, sig) => sym.replaceAll(`+${hash(sig)}`, `+<${sig}>`), d.sym);
  return facts.defs.map((d) => `${d.tag} ${shown(d)} ${d.l0}${d.parts ? `[${d.parts.map((part) => part.l0).join(', ')}]` : ''}`);
}

const places = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.l0}-${d.l1}`);
const bySym = (facts: FileFacts, sym: string) => facts.defs.find((d) => d.sym === sym)!;

const rust = lines(throwaway({
  grammar: 'rust',
  spec: { comments: ['line_comment', 'block_comment'], docComments: 'before', apart: ['macro'] },
  structure: `
    (struct_item name: (type_identifier) @name body: (_)? @body) @def.type.struct
    (impl_item type: (type_identifier) @name body: (_) @body) @def.ext.impl
    (impl_item trait: (type_identifier) @base.conforms type: (type_identifier) @name)
    (field_declaration name: (field_identifier) @name) @def.member.field
    (function_item name: (identifier) @name body: (_) @body) @def.member.function
    (macro_definition name: (identifier) @name) @def.member.macro
    (const_item name: (identifier) @name value: (_) @body) @def.member.const
  `,
}));
const OVERLOADS: Partial<LanguageSpec> = { comments: ['line_comment', 'block_comment'], docComments: 'before', overloads: true, pairBodiless: false };
const java = lines(throwaway({
  grammar: 'java',
  spec: OVERLOADS,
  structure: `
    (class_declaration name: (identifier) @name body: (_) @body) @def.type.class
    (method_declaration name: (identifier) @name body: (_) @body) @def.member.method
    (method_declaration name: (identifier) @name . (formal_parameters) . (#set! bodiless)) @def.member.method
    (field_declaration declarator: (variable_declarator name: (identifier) @name value: (_)? @body)) @def.member.field
    ([(method_declaration (modifiers "static") name: (identifier) @name)
      (field_declaration (modifiers "static") declarator: (variable_declarator name: (identifier) @name))] (#set! static))
  `,
}));
const cpp = lines(throwaway({
  grammar: 'cpp',
  spec: { ...OVERLOADS, comments: ['comment'], pairBodiless: true },
  structure: `
    (class_specifier name: (type_identifier) @name body: (_) @body) @def.type.class
    (function_definition declarator: (function_declarator declarator: (_) @name) body: (_) @body) @def.member.function
    (function_definition declarator: (function_declarator declarator: (_) @name) [(default_method_clause) (delete_method_clause)]) @def.member.function
    (declaration declarator: (function_declarator declarator: (identifier) @name) (#set! bodiless)) @def.member.function
    (field_declaration declarator: (function_declarator declarator: (field_identifier) @name) (#set! bodiless)) @def.member.function
    (declaration declarator: (identifier) @name (#set! bodiless)) @def.member.var
    (declaration declarator: (init_declarator declarator: (identifier) @name value: (_) @body)) @def.member.var
  `,
}));
const swift = lines(throwaway({
  grammar: 'swift',
  spec: { ...OVERLOADS, comments: ['comment', 'multiline_comment'], pairBodiless: true },
  structure: `
    (class_declaration "struct" name: (type_identifier) @name body: (_) @body) @def.type.struct
    (class_declaration "extension" name: (user_type) @name body: (_) @body) @def.ext.extension
    (function_declaration name: (simple_identifier) @name body: (_) @body) @def.member.function
    (property_declaration name: (pattern (simple_identifier) @name) computed_value: (_)? @body) @def.member.property
  `,
}));
const objc = lines(throwaway({
  grammar: 'objc',
  spec: { apart: ['protocol'] },
  structure: `
    (class_interface . (identifier) @name) @def.type.class
    (class_interface . (identifier) @name [(instance_variables) (property_declaration) (method_declaration)] @sigend)
    (protocol_declaration . (identifier) @name) @def.type.protocol
    (protocol_declaration . (identifier) @name (method_declaration) @sigend)
    (class_implementation . (identifier) @name (implementation_definition)? @body) @def.ext.implementation
    (instance_variable (struct_declaration (struct_declarator (identifier) @name))) @def.member.field
    (property_declaration (struct_declaration (struct_declarator (identifier) @name)) (#set! accessor)) @def.member.property
    (method_declaration . (method_type) . (identifier) @name (#set! bodiless)) @def.member.method
    (method_definition . (method_type) . (identifier) @name (compound_statement) @body) @def.member.method
    (method_declaration "+" . (method_type) . (identifier) @name (#set! static))
    (method_definition "+" . (method_type) . (identifier) @name (#set! static))
  `,
}));

/** Python as if it had overloads. */
const overloads = lines(throwaway({
  grammar: 'python',
  spec: { ...OVERLOADS, comments: ['comment'] },
  structure: '(function_definition name: (identifier) @name body: (_) @body) @def.member.function',
}));

describe('one name in a language without overloads', () => {
  it('is one thing, however often and however differently it is written', async () => {
    expect(outline(await python('if FAST:', '    def f(a): pass', 'else:', '    def f(a, b): pass', 'x: int', 'x = 2'))).toEqual(['function f 2[4]', 'var x 6[5]']);
    expect(outline(await python('class A:', '    x = 1', 'class A(Base):', '    y = 2'))).toEqual(['class A 1[3]', 'field A.x 2', 'field A.y 4']);
    expect(outline(await typescript('interface I {', '  m(a: number): void', '  m(a: string): void', '}', 'interface I { n: 1 }'))).toEqual(['interface I 1[5]', 'method I.m 2[3]', 'property I.n 5']);
  });

  it('is one thing for the types, one for what can be called and one for the values', async () => {
    const facts = await typescript('const Level = 1', 'function Level() {}', 'interface Level {}', 'enum Level { Low }');
    expect(outline(facts, ['function Level()', 'const Level'])).toEqual(['const Level+<const Level> 1', 'function Level+<function Level()> 2', 'interface Level 3[4]', 'case Level.Low 4']);
    const struct = await rust('struct Limits { depth: u32 }', 'impl Limits {', '  fn depth(&self) -> u32 { 1 }', '}');
    expect(outline(struct, ['depth: u32'])).toEqual(['struct Limits 1[2]', 'field Limits.depth+<depth: u32> 1', 'method Limits.depth 3']);
  });

  it('is one for the type and one for an instance', async () => {
    const facts = await typescript('class A {', '  static from(a: string) {}', '  from(b: number) {}', '  static only = 1', '  static size = 2', '  size() {}', '  static #x = 1', '}');
    expect(outline(facts, ['static from(a: string)', 'static size'])).toEqual([
      'class A 1', 'method A.from+<static from(a: string)> 2', 'method A.from 3', 'field A.only 4', 'field A.size+<static size> 5', 'method A.size 6', 'field A.%23x 7',
    ]);
  });

  it('is one for every tag that has names of its own', async () => {
    const facts = await rust('macro_rules! trace { () => {} }', 'fn trace() {}', 'macro_rules! only { () => {} }');
    expect(outline(facts, ['macro_rules! trace { () => {} }'])).toEqual(['macro trace+<macro_rules! trace { () => {} }> 1', 'function trace 2', 'macro only 3']);
    const types = await objc('@protocol Cache', '- (void)drop;', '@end', '@interface Cache : NSObject <Cache>', '- (void)drop;', '@end', '@implementation Cache', '- (void)drop {}', '@end');
    expect(outline(types, ['@protocol Cache'])).toEqual(['protocol Cache+<@protocol Cache> 1', 'method Cache+<@protocol Cache>.drop 2', 'class Cache 4[7]', 'method Cache.drop 8[5]']);
  });

  it('is one for a property and the method that reads it', async () => {
    const facts = await objc('@interface A {', '  int size;', '}', '@property int size;', '- (int)size;', '@property int limit;', '+ (int)limit;', '@end', '@implementation A', '- (int)size { return 1; }', '@end');
    expect(outline(facts, ['+ (int)limit'])).toEqual(['class A 1[9]', 'property A.limit 6', 'method A.limit+<+ (int)limit> 7', 'method A.size 10[2, 4, 5]']);
    expect(facts.defs.at(-1)!.flags).toBe(DefFlag.accessor);
  });
});

describe('one name in a language with overloads', () => {
  it('is one thing only with one signature', async () => {
    const facts = await cpp('#if FAST', 'int open(int a) { return 1; }', '#else', 'int open(int a) { return 2; }', '#endif', 'int size(int a) { return 1; }', 'int size(long a) { return 1; }');
    expect(outline(facts, ['int size(int a)', 'int size(long a)'])).toEqual(['function open 2[4]', 'function size+<int size(int a)> 6', 'function size+<int size(long a)> 7']);
  });

  it('is one for a definition and what announces it, where the language says so', async () => {
    const text = ['class A {', '  int read(int n = 1);', '  int read(int n) { return n; }', '};'];
    expect(outline(await cpp(...text))).toEqual(['class A 1', 'method A.read 3[2]']);
    const twice = await cpp(...text.slice(0, 3), '  int read(long n) { return 1; }', '};');
    expect(twice.defs.slice(1).map((d) => `${d.name} ${d.l0} ${d.sym.includes('+')}`)).toEqual(['read 2 true', 'read 3 true', 'read 4 true']);
    const abstract = await java('abstract class A {', '  abstract int read();', '  int read(int n) { return n; }', '}');
    expect(outline(abstract, ['abstract int read()', 'int read(int n)'])).toEqual(['class A 1', 'method A.read+<abstract int read()> 2', 'method A.read+<int read(int n)> 3']);
  });

  it('leaves out of that what is complete without a body', async () => {
    const facts = await cpp('class Socket {', '  Socket();', '  Socket(const Socket&) = delete;', '};');
    expect(facts.defs.slice(1).map((d) => `${d.name} ${d.l0} ${d.parts?.length ?? 0} ${d.flags}`)).toEqual([`Socket 2 0 ${DefFlag.bodiless}`, 'Socket 3 0 0']);
    const defined = await cpp('class Socket {', '  Socket(int a = 1);', '  Socket(const Socket&) = delete;', '  Socket(int a) {}', '};');
    expect(defined.defs.slice(1).map((d) => `${d.l0}[${d.parts?.map((part) => part.l0).join() ?? ''}]`)).toEqual(['3[]', '4[2]']);
  });

  it('is one for a type and the blocks that extend it', async () => {
    const facts = await swift('extension Shop { func a() {} }', 'struct Shop {', '  var count: Int { 1 }', '  func count(where: Int) {}', '}', 'extension Shop: P { func a(b: Int) {} }', 'extension Text { func b() {} }', 'extension Text: P { func c() {} }');
    expect(outline(facts, ['func a()', 'func a(b: Int)', 'var count: Int'])).toEqual([
      'struct Shop 2[1, 6]', 'method Shop.a+<func a()> 1', 'property Shop.count+<var count: Int> 3', 'method Shop.count 4', 'method Shop.a+<func a(b: Int)> 6', 'extension Text 7[8]', 'method Text.b 7', 'method Text.c 8',
    ]);
  });

  it('is never one for a property and a method', async () => {
    const facts = await java('class A {', '  int size;', '  int size() { return size; }', '  static int count;', '  static int count() { return 1; }', '}');
    expect(outline(facts, ['int size', 'static int count'])).toEqual(['class A 1', 'field A.size+<int size> 2', 'method A.size 3', 'field A.count+<static int count> 4', 'method A.count 5']);
  });

  it('is one for all blocks of a type before their members are compared', async () => {
    const facts = await cpp('#if FAST', 'class Timer { int stop(int a) { return 1; } };', '#else', 'class Timer { int stop(int a) { return 2; } int start() { return 1; } };', '#endif');
    expect(outline(facts)).toEqual(['class Timer 2[4]', 'method Timer.stop 2[4]', 'method Timer.start 4']);
  });
});

describe('the main one of several declarations', () => {
  it('is the first that has a body, else the first that is more than a promise, else the first', async () => {
    expect(outline(await cpp('int f(int a);', 'int f(int a) { return 1; }', 'int f(int a) { return 2; }', 'int g(int a);', 'int g(int a);'))).toEqual(['function f 2[1, 3]', 'function g 4[5]']);
    expect(outline(await typescript('function f(a: 1): void', 'function f(a: 2): void', 'function f(a: any) {}', 'declare function g(a: 1): void', 'declare function g(a: 2): void'))).toEqual(['function f 3[1, 2]', 'function g 4[5]']);
    expect(outline(await cpp('extern int a;', 'int b = 1;'))).toEqual(['var a 1', 'var b 2']);
  });

  it('is a type rather than a block that extends one', async () => {
    const facts = await rust('impl A { fn f() {} }', 'struct A;');
    expect(facts.defs[0]).toMatchObject({ kind: 'type', tag: 'struct', l0: 2, sig: 'struct A', parts: [{ l0: 1, l1: 1, sig: 'impl A' }] });
  });

  it('gives the node its place in the list', async () => {
    const facts = await rust('impl B { fn b() {} fn a() {} }', 'struct A;', 'struct B;', 'impl A { fn c() {} }');
    expect(outline(facts)).toEqual(['struct A 2[4]', 'method A.c 4', 'struct B 3[1]', 'method B.b 1', 'method B.a 1']);
  });
});

describe('a node made of several declarations', () => {
  it('has the lines and the signatures of all of them', async () => {
    const facts = await python(
      'if FAST:', //            1
      '    def f(a):', //       2
      '        return 1', //    3
      'else:', //               4
      '    def f(a):', //       5
      '        return 2', //    6
    );
    expect(places(facts)).toEqual(['member.function f 2-3']);
    expect(facts.defs[0]!.parts).toEqual([{ l0: 5, l1: 6, sig: 'def f(a)' }]);
  });

  it('may be the accessors of one property', async () => {
    const py = await python(
      'class S:', //                                      1
      '    @property', //                                 2
      '    def area(self) -> float:', //                  3
      '        return 1.0', //                            4
      '', //                                              5
      '    @area.setter', //                              6
      '    def area(self, v: float) -> None:', //         7
      '        pass', //                                  8
      '', //                                              9
      '    @area.deleter', //                             10
      '    def area(self):', //                           11
      '        pass', //                                  12
    );
    expect(places(py)).toEqual(['type.class S 1-12', 'member.property S.area 2-4']);
    const area = bySym(py, 'S.area');
    expect(area.sig).toBe('def area(self) -> float');
    expect(area.parts).toEqual([
      { l0: 6, l1: 8, sig: 'def area(self, v: float) -> None' },
      { l0: 10, l1: 12, sig: 'def area(self)' },
    ]);
    expect(area.flags & DefFlag.accessor).toBe(DefFlag.accessor);

    const ts = await typescript(
      'class A {', //                             1
      '  get size(): number { return 1 }', //     2
      '  set size(v: number) {}', //              3
      '}', //                                     4
    );
    expect(places(ts)).toEqual(['type.class A 1-4', 'member.property A.size 2-2']);
    expect(bySym(ts, 'A.size')).toMatchObject({ sig: 'get size(): number', parts: [{ l0: 3, l1: 3, sig: 'set size(v: number)' }] });
  });

  it('may be a function and the signatures it is called by', async () => {
    const ts = await typescript(
      '/** Doc of f. */', //                              1
      'export function f(a: number): number', //          2
      'export function f(a: string): string', //          3
      'export function f(a: any): any {', //              4
      '  return a', //                                    5
      '}', //                                             6
    );
    expect(places(ts)).toEqual(['member.function f 4-6']);
    expect(ts.defs[0]).toMatchObject({
      sig: 'export function f(a: any): any',
      doc: 'Doc of f.',
      parts: [
        { l0: 2, l1: 2, sig: 'export function f(a: number): number' },
        { l0: 3, l1: 3, sig: 'export function f(a: string): string' },
      ],
    });
    expect(ts.defs[0]!.flags & DefFlag.bodiless).toBe(0);
    expect(ts.defs[0]!.flags & DefFlag.exported).toBe(DefFlag.exported);

    const py = await python(
      'from typing import overload', //    1
      '', //                               2
      '@overload', //                      3
      'def f(a: int) -> int: ...', //      4
      '@overload', //                      5
      'def f(a: str) -> str: ...', //      6
      'def f(a):', //                      7
      '    return a', //                   8
    );
    expect(places(py)).toEqual(['member.function f 7-8']);
    expect(py.defs[0]).toMatchObject({
      sig: 'def f(a)',
      parts: [
        { l0: 3, l1: 4, sig: 'def f(a: int) -> int' },
        { l0: 5, l1: 6, sig: 'def f(a: str) -> str' },
      ],
    });
  });

  it('may be a type and the blocks that extend it, or such blocks alone', async () => {
    const facts = await rust(
      'impl A {', //                1
      '    fn f(&self) {}', //      2
      '}', //                       3
      'pub struct A;', //           4
      'impl Tr for B {', //         5
      '    fn g(&self) {}', //      6
      '}', //                       7
      'impl B {', //                8
      '    fn h(&self) {}', //      9
      '}', //                       10
    );
    expect(places(facts)).toEqual([
      'type.struct A 4-4',
      'member.method A.f 2-2',
      'ext.impl B 5-7',
      'member.method B.g 6-6',
      'member.method B.h 9-9',
    ]);
    expect(facts.defs.map((d) => d.parent)).toEqual([-1, 0, -1, 2, 2]);
    expect(bySym(facts, 'A')).toMatchObject({ sig: 'pub struct A', parts: [{ l0: 1, l1: 3, sig: 'impl A' }] });
    expect(bySym(facts, 'B')).toMatchObject({
      sig: 'impl Tr for B',
      parts: [{ l0: 8, l1: 10, sig: 'impl B' }],
      bases: [{ name: 'Tr', rel: 'conforms', line: 5 }],
    });
  });

  it('has the children of all of them', async () => {
    const facts = await python(
      'class A(Base):', //      1
      '    x = 1', //           2
      'if LATER:', //           3
      '    class A(Base):', //  4
      '        y = 2', //       5
    );
    expect(places(facts)).toEqual(['type.class A 1-2', 'member.field A.x 2-2', 'member.field A.y 5-5']);
    expect(facts.defs.map((d) => d.parent)).toEqual([-1, 0, 0]);
    expect(facts.defs[0]).toMatchObject({ parts: [{ l0: 4, l1: 5, sig: 'class A(Base)' }], bases: [{ name: 'Base', rel: 'inherits', line: 1 }] });
  });

  it('unites their bases and flags', async () => {
    const facts = await python('class A(Base):', '    x = 1', 'class A(Other, Base):', '    y = 2');
    expect(facts.defs[0]!.bases).toEqual([{ name: 'Base', rel: 'inherits', line: 1 }, { name: 'Other', rel: 'inherits', line: 3 }]);
    const ts = await typescript('function f(a: 1): void', 'export function f(a: any) {}', 'declare function g(): void', 'declare function g(a: 1): void');
    expect(ts.defs.map((d) => d.flags)).toEqual([DefFlag.exported, DefFlag.bodiless]);
  });

  it('is described by its main declaration, or by the first of the same kind', async () => {
    const facts = await rust('/// Adds to A.', 'impl A { fn f() {} }', 'struct A;', '/// Adds to B.', 'impl B { fn g() {} }', '/// More of B.', 'impl B {}', '/// A.f, slow.', '#[cfg(a)]', 'fn h() {}', '#[cfg(b)]', 'fn h() {}');
    expect(facts.defs.filter((d) => d.kind !== 'member').map((d) => [d.name, d.doc])).toEqual([['A', undefined], ['B', 'Adds to B.']]);
    const ts = await typescript('/** Reads one. */', 'function read(a: 1): void', '/** Reads. */', 'function read(a: any) {}', '/** Opens. */', 'function open(a: 1): void', 'function open(a: any) {}');
    expect(ts.defs.map((d) => d.doc)).toEqual(['Reads.', 'Opens.']);
  });
});

describe('the suffix', () => {
  it('goes to every one of several equals, and to nobody else', async () => {
    const facts = await java('class A {', '  static void f() {}', '  void f(int a) {}', '  void f(long a) {}', '  int g;', '  static void g(int a) {}', '  static void g(long a) {}', '}');
    expect(outline(facts, ['static void f()', 'void f(int a)', 'void f(long a)', 'static void g(int a)', 'static void g(long a)'])).toEqual([
      'class A 1', 'method A.f+<static void f()> 2', 'method A.f+<void f(int a)> 3', 'method A.f+<void f(long a)> 4', 'field A.g 5', 'method A.g+<static void g(int a)> 6', 'method A.g+<static void g(long a)> 7',
    ]);
  });

  it('stands on its own name inside the symbol path of the children', async () => {
    const facts = await java('class A {', '  class In<T> { int x; }', '  int In() { return 1; }', '  class In<U> { int y; }', '}');
    expect(outline(facts, ['class In<T>', 'class In<U>', 'int In()'])).toEqual([
      'class A 1', 'class A.In+<class In<T>> 2', 'field A.In+<class In<T>>.x 2', 'method A.In+<int In()> 3', 'class A.In+<class In<U>> 4', 'field A.In+<class In<U>>.y 4',
    ]);
  });

  it('grows for the whole group until two different signatures stop colliding', async () => {
    const [one, two, three] = ['def f(a37)', 'def f(a715)', 'def f(b)'];
    expect(sha(one).slice(0, 5)).toBe(sha(two).slice(0, 5));
    expect(sha(one).slice(0, 6)).not.toBe(sha(two).slice(0, 6));
    const facts = await overloads(`${one}: pass`, `${two}: pass`, `${three}: pass`);
    expect(facts.defs.map((d) => d.sym)).toEqual([one, two, three].map((sig) => `f+${sha(sig).slice(0, 6)}`));
  });

  it('stands for the full signature, not the shortened one', async () => {
    const params = Array.from({ length: 30 }, (_, i) => `parameter_number_${i}`).join(', ');
    const [one, two] = [`def long(${params}, x)`, `def long(${params}, y)`];
    const facts = await overloads(`${one}: pass`, `${two}: pass`);
    expect(facts.defs.map((d) => d.sym)).toEqual([`long+${sha(one).slice(0, 4)}`, `long+${sha(two).slice(0, 4)}`]);
    expect(facts.defs[0]!.sig).toBe(facts.defs[1]!.sig);
  });

  it('differs where the signatures do not', async () => {
    const ruby = lines(throwaway({
      grammar: 'ruby',
      structure: `
        (class name: (constant) @name) @def.type.class
        (method name: (_) @name) @def.member.method
        (singleton_class (body_statement (method name: (_) @name)) (#set! static))
        (assignment left: (constant) @name) @def.member.const
      `,
    }));
    const facts = await ruby('class A; end', 'def A', 'end', 'class << self', '  def A', '  end', 'end');
    expect(facts.defs.map((d) => d.sym)).toEqual(['A', `A+${hash('def A end')}`, `A+${hash('def A end\nmember')}`]);
  });
});
