/**
 * The TypeScript and TSX inventory of docs/query-conventions.md, part 4, on the shipped queries.
 * queries/typescript/ serves two grammars, so every case runs under both.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { DefFlag, EdgeFlag, type DefFact, type Extractor, type FileFacts } from '../../src/core/types.ts';

let extractor: Extractor;
beforeAll(async () => {
  extractor = await createExtractor();
});
afterAll(() => extractor.dispose());

/** `kind.tag sym l0-l1 | sig` for every declaration, in output order. */
const outline = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.l0}-${d.l1} | ${d.sig}`);
const bySym = (facts: FileFacts, sym: string): DefFact => {
  const found = facts.defs.find((d) => d.sym === sym);
  if (!found) throw new Error(`no declaration ${sym} among: ${facts.defs.map((d) => d.sym).join(', ')}`);
  return found;
};
const has = (def: DefFact, flag: number) => (def.flags & flag) !== 0;

describe.each(['typescript', 'tsx'])('%s structure', (lang) => {
  const parse = (lines: string[]): Promise<FileFacts> => extractor.extract(lang, lines.join('\n'));

  it('reads a class with every kind of member', async () => {
    const facts = await parse([
      'export abstract class A<T> extends Base<T> implements I {', //     1
      '  static count = 0', //                                            2
      '  #priv: number = 1', //                                           3
      '  readonly name: string', //                                       4
      '  constructor(private x: number, y: string) { super() }', //       5
      '  abstract area(): number', //                                     6
      '  get size(): number { return 1 }', //                             7
      '  set size(v: number) {}', //                                      8
      '  method(a: string): void', //                                     9
      '  method(a: any): void {}', //                                     10
      '  static create(): A<any> { return null as any }', //              11
      "  ['computed']() {}", //                                           12
      '  arrow = () => { const z = 1 }', //                               13
      "  'quoted-name' = 1", //                                           14
      '}', //                                                             15
      '',
    ]);
    expect(facts.errors).toBe(0);
    expect(outline(facts)).toEqual([
      'type.class A 1-15 | export abstract class A<T> extends Base<T> implements I',
      'member.field A.count 2-2 | static count',
      'member.field A.%23priv 3-3 | #priv: number',
      'member.field A.name 4-4 | readonly name: string',
      'member.constructor A.constructor 5-5 | constructor(private x: number, y: string)',
      'member.field A.x 5-5 | private x: number',
      'member.method A.area 6-6 | abstract area(): number',
      'member.property A.size 7-7 | get size(): number',
      'member.method A.method 10-10 | method(a: any): void',
      'member.method A.create 11-11 | static create(): A<any>',
      'member.method A.arrow 13-13 | arrow = ()',
      "member.field A.quoted-name 14-14 | 'quoted-name'",
    ]);
    expect(bySym(facts, 'A.%23priv').name).toBe('#priv');
    expect(bySym(facts, 'A.quoted-name').name).toBe('quoted-name');
    expect(bySym(facts, 'A.size').parts).toEqual([{ l0: 8, l1: 8, sig: 'set size(v: number)' }]);
    expect(bySym(facts, 'A.method').parts).toEqual([{ l0: 9, l1: 9, sig: 'method(a: string): void' }]);
    expect(has(bySym(facts, 'A'), DefFlag.exported)).toBe(true);
    expect(has(bySym(facts, 'A.area'), DefFlag.bodiless)).toBe(true);
    expect(has(bySym(facts, 'A.method'), DefFlag.bodiless)).toBe(false);
    expect(has(bySym(facts, 'A.size'), DefFlag.accessor)).toBe(true);
    expect(bySym(facts, 'A').bases).toEqual([
      { name: 'Base', rel: 'inherits', line: 1 },
      { name: 'I', rel: 'conforms', line: 1 },
    ]);
  });

  it('reads interfaces, aliases, enums and namespaces', async () => {
    const facts = await parse([
      'export interface I extends A2, B2<string> {', //                 1
      '  prop: string', //                                              2
      '  readonly ro?: number', //                                      3
      '  method(a: number): void', //                                   4
      '  (call: number): void', //                                      5
      '  [key: string]: unknown', //                                    6
      '  new (x: number): I', //                                        7
      '}', //                                                           8
      'export type Alias<T> = { a: T; b(): void }', //                  9
      'export enum E { A, B = 2 }', //                                  10
      'declare enum DE { X }', //                                       11
      'const enum CE { Y }', //                                         12
      'export namespace N {', //                                        13
      '  export const inner = 1', //                                    14
      '  export function f() {}', //                                    15
      '  namespace Deep { export class D {} }', //                      16
      '}', //                                                           17
      'module M {}', //                                                 18
      "declare module 'ambient' { export const q: number }", //         19
      'declare global { interface Window { w: number } }', //           20
      '',
    ]);
    expect(facts.errors).toBe(0);
    expect(outline(facts)).toEqual([
      'type.interface I 1-8 | export interface I extends A2, B2<string>',
      'member.property I.prop 2-2 | prop: string',
      'member.property I.ro 3-3 | readonly ro?: number',
      'member.method I.method 4-4 | method(a: number): void',
      'type.alias Alias 9-9 | export type Alias<T>',
      'type.enum E 10-10 | export enum E',
      'member.case E.A 10-10 | A',
      'member.case E.B 10-10 | B',
      'type.enum DE 11-11 | declare enum DE',
      'member.case DE.X 11-11 | X',
      'type.enum CE 12-12 | const enum CE',
      'member.case CE.Y 12-12 | Y',
      'type.namespace N 13-17 | export namespace N',
      'member.const N.inner 14-14 | export const inner',
      'member.function N.f 15-15 | export function f()',
      'type.namespace N.Deep 16-16 | namespace Deep',
      'type.class N.Deep.D 16-16 | export class D',
      'type.namespace M 18-18 | module M',
      'member.const q 19-19 | export const q: number',
      'type.interface Window 20-20 | interface Window',
      'member.property Window.w 20-20 | w: number',
    ]);
    expect(has(bySym(facts, 'I.method'), DefFlag.bodiless)).toBe(true);
    expect(has(bySym(facts, 'N.inner'), DefFlag.exported)).toBe(true);
    expect(has(bySym(facts, 'N.Deep'), DefFlag.exported)).toBe(false);
  });

  it('reads a namespace with a dotted name as namespaces inside one another', async () => {
    const facts = await parse(['namespace A.B { export const z = 1 }', 'declare module C.D { const w: number }', '']);
    expect(facts.errors).toBe(0);
    expect(outline(facts)).toEqual([
      'ext.methods A 1-1 | ',
      'type.namespace A.B 1-1 | namespace A.B',
      'member.const A.B.z 1-1 | export const z',
      'ext.methods C 2-2 | ',
      'type.namespace C.D 2-2 | declare module C.D',
      'member.const C.D.w 2-2 | const w: number',
    ]);
    expect(facts.defs.map((d) => d.name)).toEqual(['A', 'B', 'z', 'C', 'D', 'w']);
  });

  it('marks a type-only import with require', async () => {
    const facts = await parse(["import type X = require('y')", "import def, * as all from './z'", '']);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'y', alias: 'X', names: [], flags: EdgeFlag.typeOnly },
      { line: 2, spec: './z', names: [{ name: 'default', alias: 'def' }, { name: '*', alias: 'all' }], flags: 0 },
    ]);
  });

  it('reads functions, variables and what their values make of them', async () => {
    const facts = await parse([
      'export function f(a: number): number', //                1
      'export function f(a: any): any { return a }', //         2
      'function* gen() {}', //                                  3
      'export async function af(): Promise<void> {}', //        4
      'export const x1: T = make()', //                         5
      'let y1 = 1', //                                          6
      'var z1', //                                              7
      'export const fn = (a: number) => a', //                  8
      'export const fn2 = function named() {}', //              9
      'export const cls = class { m() {} }', //                 10
      'const { p, q } = obj', //                                11
      'const [m, n] = arr', //                                  12
      'const obj2 = { key: 1, method() {} }', //                13
      'declare function df(): void', //                         14
      'declare const dc: number', //                            15
      'declare class DC { m(): void }', //                      16
      'export declare namespace DN { const v: number }', //     17
      'if (cond) { function condf() {} }', //                   18
      '',
    ]);
    expect(facts.errors).toBe(0);
    expect(outline(facts)).toEqual([
      'member.function f 2-2 | export function f(a: any): any',
      'member.function gen 3-3 | function* gen()',
      'member.function af 4-4 | export async function af(): Promise<void>',
      'member.const x1 5-5 | export const x1: T',
      'member.var y1 6-6 | let y1',
      'member.var z1 7-7 | var z1',
      'member.function fn 8-8 | export const fn = (a: number)',
      'member.function fn2 9-9 | export const fn2 = function named()',
      'type.class cls 10-10 | export const cls = class',
      'member.method cls.m 10-10 | m()',
      'member.const obj2 13-13 | const obj2',
      'member.function df 14-14 | declare function df(): void',
      'member.const dc 15-15 | declare const dc: number',
      'type.class DC 16-16 | declare class DC',
      'member.method DC.m 16-16 | m(): void',
      'type.namespace DN 17-17 | export declare namespace DN',
      'member.const DN.v 17-17 | const v: number',
    ]);
    expect(bySym(facts, 'f').parts).toEqual([{ l0: 1, l1: 1, sig: 'export function f(a: number): number' }]);
    expect(has(bySym(facts, 'df'), DefFlag.bodiless)).toBe(true);
    expect(has(bySym(facts, 'DN'), DefFlag.exported)).toBe(true);
    expect(has(bySym(facts, 'fn'), DefFlag.exported)).toBe(true);
    expect(has(bySym(facts, 'y1'), DefFlag.exported)).toBe(false);
  });

  it('names an anonymous default export "default" and leaves a default expression out', async () => {
    const fn = await parse(['export default function () {}', '']);
    expect(outline(fn)).toEqual(['member.function default 1-1 | export default function ()']);
    expect(has(fn.defs[0]!, DefFlag.exported)).toBe(true);

    const cls = await parse(['export default class { m() {} }', '']);
    expect(outline(cls)).toEqual(['type.class default 1-1 | export default class', 'member.method default.m 1-1 | m()']);

    const named = await parse(['export default class Foo extends Bar {}', '']);
    expect(outline(named)).toEqual(['type.class Foo 1-1 | export default class Foo extends Bar']);
    expect(named.exports).toEqual([{ name: 'default', local: 'Foo', line: 1 }]);

    for (const expression of ['foo', '{ a: 1, run() { const x = 1 } }', '() => { const x = 1 }', 'make(class { m() {} })']) {
      expect((await parse([`export default ${expression}`, ''])).defs).toEqual([]);
    }
  });

  it('survives generic signatures that start a line after a line without a semicolon', async () => {
    const facts = await parse([
      'export interface H {', //                             1
      '  <T>(a: T): void', //                                2
      '  get<P extends string>(path: P): H', //              3
      '  <', //                                              4
      '    X,', //                                           5
      '  >(x: X): X', //                                     6
      '  put(path: string): H', //                           7
      '}', //                                                8
      'function after() {}', //                              9
      '',
    ]);
    expect(facts.errors).toBe(0);
    expect(facts.loc).toBe(9);
    expect(outline(facts)).toEqual([
      'type.interface H 1-8 | export interface H',
      'member.method H.get 3-3 | get<P extends string>(path: P): H',
      'member.method H.put 7-7 | put(path: string): H',
      'member.function after 9-9 | function after()',
    ]);
  });

  it('does not break an expression that continues on a line starting with "<"', async () => {
    const facts = await parse([
      'const f = (x: number) =>', //     1
      '  <T,>(y: T) => y', //            2
      'if (a', //                        3
      '  < b) {}', //                    4
      '',
    ]);
    expect(facts.errors).toBe(0);
    expect(outline(facts)).toEqual(['member.function f 1-2 | const f = (x: number)']);
  });

  it('counts positions in UTF-16 units: text before a declaration does not shift it', async () => {
    const facts = await parse([
      "const greeting = 'привет 😀' /* 🎉 */; function после(a: string) {}", //     1
      '/** Документация 😀. */', //                                                 2
      'class Пример {}', //                                                         3
      '',
    ]);
    expect(outline(facts)).toEqual([
      'member.const greeting 1-1 | const greeting',
      'member.function после 1-1 | function после(a: string)',
      'type.class Пример 3-3 | class Пример',
    ]);
    expect(bySym(facts, 'Пример').doc).toBe('Документация 😀.');
  });
});

/** The rows of the table of imports that speak of `require` and `import()`, and the forms next to them. */
describe.each(['typescript', 'tsx'])('%s imports with require and import()', (lang) => {
  const parse = (...lines: string[]): Promise<FileFacts> => extractor.extract(lang, `${lines.join('\n')}\n`);
  const dynamic = EdgeFlag.dynamic;
  const deferred = EdgeFlag.dynamic | EdgeFlag.lazy;

  it('takes the name of `import x = require(…)` for the alias of the module', async () => {
    const facts = await parse("import x = require('y')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', alias: 'x', names: [], flags: 0 }]);
    expect(outline(facts)).toEqual([]);
  });

  it('records a call of import() or require() inside an expression as a dynamic import without an alias', async () => {
    const facts = await parse(
      "import('./a')", //                       1
      "require('./b')", //                      2
      "start(require('./c'))", //               3
      "const d = await import('./d')", //       4
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: './a', names: [], flags: dynamic },
      { line: 2, spec: './b', names: [], flags: dynamic },
      { line: 3, spec: './c', names: [], flags: dynamic },
      { line: 4, spec: './d', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual(['member.const d 4-4 | const d']);
  });

  it('records `const x = require(…)` once, as a dynamic import with the variable for its alias', async () => {
    const facts = await parse("const fs = require('fs')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'fs', alias: 'fs', names: [], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('records what a destructuring declaration takes from `require(…)` as the imported names', async () => {
    const facts = await parse("const { a, b: c } = require('y')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', names: [{ name: 'a' }, { name: 'b', alias: 'c' }], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('reads the imported name from a key in quotes, without the quotes', async () => {
    const facts = await parse("const { a, 'b': c, \"d-e\": f = 1, 'g': g } = require('y')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'y', names: [{ name: 'a' }, { name: 'b', alias: 'c' }, { name: 'd-e', alias: 'f' }, { name: 'g' }], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual([]);
  });

  it('spells a quoted name as an import statement does', async () => {
    const facts = await parse(
      `import { 'a-b' as c, 'd\\'e' as f, '"g"' as h } from 'x'`, //        1
      `const { 'a-b': i, 'd\\'e': j, '"g"': k } = require('x')`, //         2
    );
    expect(facts.errors).toBe(0);
    const [statement, call] = facts.imports.map(({ names }) => names.map(({ name }) => name));
    expect(statement).toHaveLength(3);
    expect(call).toEqual(statement);
  });

  it('reads the imported name from a key that is a number', async () => {
    const facts = await parse("const { 0: a, 1.5: b = 2, c } = require('y')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'y', names: [{ name: '0', alias: 'a' }, { name: '1.5', alias: 'b' }, { name: 'c' }], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual([]);
  });

  it('adds lazy to an import with quoted and number keys in the body of a function', async () => {
    const facts = await parse("function load() { const { 'a-b': c, 0: d } = require('y') }");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', names: [{ name: 'a-b', alias: 'c' }, { name: '0', alias: 'd' }], flags: deferred }]);
    expect(outline(facts)).toEqual(['member.function load 1-1 | function load()']);
  });

  // A computed key has no name in the text. The rules do not speak of a pattern inside the pattern or of the rest.
  it('names nothing for a computed key, for a pattern inside the pattern and for the rest', async () => {
    const facts = await parse("const { a, [b]: c, ['d']: e, f: { g }, 'h': { i }, 0: [j], ...rest } = require('y')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', names: [{ name: 'a' }], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('takes only a call with one plain string for an import', async () => {
    const facts = await parse(
      'const a = require(name)', //                    1
      "const b = require('./plugins/' + name)", //     2
      'const c = require(`./plugins/${name}`)', //     3
      'const { d } = require(name)', //                4
      'const e = await import(name)', //               5
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([]);
    expect(outline(facts)).toEqual([
      'member.const a 1-1 | const a',
      'member.const b 2-2 | const b',
      'member.const c 3-3 | const c',
      'member.const e 5-5 | const e',
    ]);
  });

  it('adds lazy to a call in the body of a function and not to a call at the top of the file', async () => {
    const facts = await parse(
      "function load() { return require('./a') }", //        1
      "const later = () => import('./b')", //                2
      "class Loader { open() { require('./c') } }", //       3
      "require('./d')", //                                   4
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: './a', names: [], flags: deferred },
      { line: 2, spec: './b', names: [], flags: deferred },
      { line: 3, spec: './c', names: [], flags: deferred },
      { line: 4, spec: './d', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual([
      'member.function load 1-1 | function load()',
      'member.function later 2-2 | const later = ()',
      'type.class Loader 3-3 | class Loader',
      'member.method Loader.open 3-3 | open()',
    ]);
  });

  it('adds lazy to the import of a variable in the body of a function, of a method and of a function that is the value of a name', async () => {
    const facts = await parse(
      "function load() { const a = require('a') }", //               1
      "class Loader { open() { let b = require('b') } }", //         2
      "const later = () => { var c = require('c') }", //             3
      "const named = function () { const d = require('d') }", //     4
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'a', alias: 'a', names: [], flags: deferred },
      { line: 2, spec: 'b', alias: 'b', names: [], flags: deferred },
      { line: 3, spec: 'c', alias: 'c', names: [], flags: deferred },
      { line: 4, spec: 'd', alias: 'd', names: [], flags: deferred },
    ]);
    expect(outline(facts)).toEqual([
      'member.function load 1-1 | function load()',
      'type.class Loader 2-2 | class Loader',
      'member.method Loader.open 2-2 | open()',
      'member.function later 3-3 | const later = ()',
      'member.function named 4-4 | const named = function ()',
    ]);
  });

  it('adds lazy to the import of a destructuring declaration in the body of a function', async () => {
    const facts = await parse("function load() { const { a, b: c } = require('y') }");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', names: [{ name: 'a' }, { name: 'b', alias: 'c' }], flags: deferred }]);
    expect(outline(facts)).toEqual(['member.function load 1-1 | function load()']);
  });

  it.each(['let', 'var'])('takes a variable declared with %s for the alias as well', async (keyword) => {
    const facts = await parse(`${keyword} fs = require('fs')`);
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'fs', alias: 'fs', names: [], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('takes a variable with a type annotation for the alias of the module', async () => {
    const facts = await parse("const fs: FileSystem = require('fs')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'fs', alias: 'fs', names: [], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('reads the names of a destructuring declaration with a type annotation', async () => {
    const facts = await parse("const { a, b: c }: Api = require('y')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', names: [{ name: 'a' }, { name: 'b', alias: 'c' }], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('takes the variable for the alias when require has a type argument', async () => {
    const facts = await parse("const fs = require<FileSystem>('fs')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'fs', alias: 'fs', names: [], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('gives every variable of one statement an import of its own', async () => {
    const facts = await parse("const a = require('a'), b = require('b')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'a', alias: 'a', names: [], flags: dynamic },
      { line: 1, spec: 'b', alias: 'b', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual([]);
  });

  it('takes an exported variable that holds nothing but `require(…)` for the alias as well', async () => {
    const facts = await parse("export const fs = require('fs')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'fs', alias: 'fs', names: [], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('reads the names of an exported destructuring declaration', async () => {
    const facts = await parse("export const { a, b: c } = require('y')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', names: [{ name: 'a' }, { name: 'b', alias: 'c' }], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it('keeps a variable that takes a part of the module or the result of calling it an ordinary declaration', async () => {
    const facts = await parse("const d = require('d').d", "const e = require('e')()");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'd', names: [], flags: dynamic },
      { line: 2, spec: 'e', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual(['member.const d 1-1 | const d', 'member.const e 2-2 | const e']);
  });

  // The rules speak of the bare call and of a part or a call result, not of an assertion around the call.
  // structure.scm keeps such a variable a declaration, and an alias would give the same name a second time.
  it('keeps a variable whose require stands under a type assertion a declaration and gives its import no alias', async () => {
    const facts = await parse("const a = require('a') as Api", "const b = require('b')!");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'a', names: [], flags: dynamic },
      { line: 2, spec: 'b', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual(['member.const a 1-1 | const a', 'member.const b 2-2 | const b']);
  });

  // `export import` is not recorded (part 4). The grammar reads this line with an error, so `errors` is not checked.
  it('records nothing for `export import x = require(…)`', async () => {
    const facts = await parse("export import x = require('y')");
    expect(facts.imports).toEqual([]);
    expect(outline(facts)).toEqual([]);
  });

  // A comment is no argument: a call with one between its brackets is still a call with a plain string.
  it('finds the import of a call whatever comments stand before and after its string', async () => {
    const facts = await parse(
      `import(/* webpackChunkName: "a" */ './a')`, //                           1
      "import('./b' /* after */)", //                                           2
      "import(/* 1 */ /* 2 */ './c', /* 3 */ { with: { type: 'json' } })", //   3
      "require(/* before */ './d')", //                                         4
      "require('./e' /* after */)", //                                          5
      "require(/* 1 */ /* 2 */ './f' /* 3 */ /* 4 */)", //                      6
      "require('./g' /* before the comma */, /* after it */)", //               7
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: './a', names: [], flags: dynamic },
      { line: 2, spec: './b', names: [], flags: dynamic },
      { line: 3, spec: './c', names: [], flags: dynamic },
      { line: 4, spec: './d', names: [], flags: dynamic },
      { line: 5, spec: './e', names: [], flags: dynamic },
      { line: 6, spec: './f', names: [], flags: dynamic },
      { line: 7, spec: './g', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual([]);
  });

  it('gives a call with comments on lines of their own the line where the call starts', async () => {
    const facts = await parse(
      'import(', //                              1
      '  // too heavy for the first page', //    2
      '  /* webpackChunkName: "chart" */', //    3
      "  './chart'", //                          4
      ')', //                                    5
      'const fs = require(', //                  6
      '  // empty in the browser', //            7
      "  'fs', // see package.json", //          8
      ')', //                                    9
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: './chart', names: [], flags: dynamic },
      { line: 6, spec: 'fs', alias: 'fs', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual([]);
  });

  it.each([
    "const y = require(/* c */ 'y')",
    "let y = require('y' /* c */)",
    "var y: Y = require<Y>(/* c */ /* c */ 'y' /* c */ /* c */)",
    "export const y = require(/* c */ 'y' /* c */, /* c */)",
  ])('takes the variable of `%s` for the alias of the module and for no declaration', async (source) => {
    const facts = await parse(source);
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([{ line: 1, spec: 'y', alias: 'y', names: [], flags: dynamic }]);
    expect(outline(facts)).toEqual([]);
  });

  it.each(["/* c */ 'y'", "'y' /* c */", "/* c */ /* c */ 'y' /* c */, /* c */"])('reads the names a destructuring declaration takes from `require(%s)`', async (argument) => {
    const facts = await parse(`const { a, b: c, d = 1, e: f = 2 } = require(${argument})`);
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'y', names: [{ name: 'a' }, { name: 'b', alias: 'c' }, { name: 'd' }, { name: 'e', alias: 'f' }], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual([]);
  });

  it('adds lazy to a call with a comment between its brackets in the body of a function', async () => {
    const facts = await parse(
      `const Chart = lazy(() => import(/* webpackChunkName: "chart" */ './Chart'))`, //             1
      "function load() { const a = require(/* c */ 'a'); const { b } = require('b' /* c */) }", //   2
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: './Chart', names: [], flags: deferred },
      { line: 2, spec: 'a', alias: 'a', names: [], flags: deferred },
      { line: 2, spec: 'b', names: [{ name: 'b' }], flags: deferred },
    ]);
    expect(outline(facts)).toEqual(['member.const Chart 1-1 | const Chart', 'member.function load 2-2 | function load()']);
  });

  it('takes the name of `import x = require(…)` for the alias when a comment stands between the brackets', async () => {
    const facts = await parse("import a = require(/* c */ 'a')", "import b = require('b' /* c */)");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: 'a', alias: 'a', names: [], flags: 0 },
      { line: 2, spec: 'b', alias: 'b', names: [], flags: 0 },
    ]);
    expect(outline(facts)).toEqual([]);
  });

  it('takes no other call for an import because of a comment between its brackets', async () => {
    const facts = await parse(
      'const a = require(/* c */ name)', //               1
      "const b = require(/* './b' */)", //                2
      "const c = require(/* c */ './c/' + name)", //      3
      'const d = require(/* c */ `./d/${name}`)', //      4
      "const { e } = require(name /* './e' */)", //       5
      "const f = load(/* c */ './f')", //                 6
      'import(/* webpackIgnore: true */ name)', //        7
      "import(/* c */ name, /* './g' */ './g')", //       8
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([]);
    expect(outline(facts)).toEqual([
      'member.const a 1-1 | const a',
      'member.const b 2-2 | const b',
      'member.const c 3-3 | const c',
      'member.const d 4-4 | const d',
      'member.const f 6-6 | const f',
    ]);
  });

  // The rules do not speak of a second argument. Such a call is no import here, and a comment beside it changes nothing.
  it('keeps a variable whose require has a second argument a declaration, with comments and without', async () => {
    const facts = await parse(
      "const a = require('./a', 1)", //                      1
      "const b = require('./b' /* c */, 1)", //              2
      "const c = require(/* c */ './c', /* c */ 1)", //      3
      "const d = require('./d', 1 /* c */)", //              4
      "const e = require(name, './e')", //                   5
      "const { f } = require(/* c */ './f', 1)", //          6
      "require(/* c */ './g', /* c */ './h')", //            7
    );
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([]);
    expect(outline(facts)).toEqual([
      'member.const a 1-1 | const a',
      'member.const b 2-2 | const b',
      'member.const c 3-3 | const c',
      'member.const d 4-4 | const d',
      'member.const e 5-5 | const e',
    ]);
  });

  it('keeps a variable that holds the promise of import() a declaration and gives the import no alias', async () => {
    const facts = await parse("const a = import('./a')", "const b = import(/* c */ './b')");
    expect(facts.errors).toBe(0);
    expect(facts.imports).toEqual([
      { line: 1, spec: './a', names: [], flags: dynamic },
      { line: 2, spec: './b', names: [], flags: dynamic },
    ]);
    expect(outline(facts)).toEqual(['member.const a 1-1 | const a', 'member.const b 2-2 | const b']);
  });

  // Part 4 gives JavaScript the table of TypeScript, so a source without types reads the same under both.
  it('reads the imports of a CommonJS source as the JavaScript queries do', async () => {
    const source = [
      "const fs = require('fs')",
      "var a = require('a'), b = require('b')('c')",
      "const { d, e: f, g = 1, h: i = 2, ...rest } = require('y')",
      "const { [m]: n, p: { q }, r: [s] } = require('z')",
      "const [t] = require('t')",
      "function load() { const u = require('u'); return require('v').w }",
      '',
    ].join('\n');
    const facts = await extractor.extract(lang, source);
    expect(facts.errors).toBe(0);
    expect(facts.imports).toHaveLength(8);
    expect(facts.imports).toEqual((await extractor.extract('javascript', source)).imports);
  });
});

describe('tsx', () => {
  it('reads components and keeps JSX that follows an arrow on the next line', async () => {
    const facts = await extractor.extract('tsx', [
      'const App = () =>', //                        1
      '  <div>hello</div>', //                       2
      'export function List({ items }: P) {', //     3
      '  return (', //                               4
      '    <ul>', //                                 5
      '      {items.map((i) =>', //                  6
      '        <li>{i}</li>', //                     7
      '      )}', //                                 8
      '    </ul>', //                                9
      '  )', //                                      10
      '}', //                                        11
      '',
    ].join('\n'));
    expect(facts.errors).toBe(0);
    expect(outline(facts)).toEqual([
      'member.function App 1-2 | const App = ()',
      'member.function List 3-11 | export function List({ items }: P)',
    ]);
  });
});
