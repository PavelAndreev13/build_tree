/** What a signature consists of (docs/query-conventions.md, 1.1). */
import { describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { signature } from '../../src/core/extract/signature.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import type { FileFacts } from '../../src/core/types.ts';
import { throwaway } from './throwaway.ts';

const extractor = await createExtractor(loadLanguages());
const typescript = (...lines: string[]) => extractor.extract('typescript', `${lines.join('\n')}\n`);
const python = (...lines: string[]) => extractor.extract('python', `${lines.join('\n')}\n`);
const c = throwaway({
  grammar: 'c',
  spec: { docComments: 'before' },
  structure: `
    (declaration declarator: (identifier) @name @def.member.var) @statement
    (declaration declarator: (_ declarator: (_ declarator: (identifier) @name)) @def.member.var) @statement
    (declaration declarator: (init_declarator declarator: (_) @name value: (_) @body) @def.member.var) @statement
  `,
});
const sigs = (facts: FileFacts) => facts.defs.map((d) => d.sig);
const lines = (facts: FileFacts) => facts.defs.map((d) => `${d.name} ${d.l0}-${d.l1}`);

describe('the header on one line', () => {
  it('does not show how its lists were broken into lines', async () => {
    const ts = await typescript('function f<', '  T extends X,', '>(', '  a: A,', '  b?: B,', '): Map<', '  string,', '  T', '> {}');
    expect(sigs(ts)).toEqual(['function f<T extends X>(a: A, b?: B): Map<string, T>']);
    const py = await python('def f(', '    a,', '    *,', '    b=[', '        1,', '    ],', ') -> C:', '    pass');
    expect(sigs(py)).toEqual(['def f(a, *, b=[1]) -> C']);
    expect(sigs(await typescript('function f({', '  a,', '  b,', '}: P) {}'))).toEqual(['function f({ a, b }: P)']);
    expect(sigs(await typescript('function f(', '  a: A', '  , b: B', ') {}'))).toEqual(['function f(a: A, b: B)']);
  });

  it('keeps the spaces the author wrote on one line, one for each run', async () => {
    expect(sigs(await typescript('function  f( a: A,   b: B, ) {}'))).toEqual(['function f( a: A, b: B, )']);
  });

  it('keeps the backslash that continues a line, which may be a part of a string', async () => {
    expect(sigs(await typescript('function f(a = "x\\', 'y") {}'))).toEqual(['function f(a = "x\\ y")']);
    expect(sigs(await python('def f(a, \\', '    b):', '    pass'))).toEqual(['def f(a, \\ b)']);
  });

  it('closes the gap where a comment or a decorator was cut out', async () => {
    const facts = await typescript('class S {', '  m(@Inject() a: A, /* b */ b: B /* last */) {}', '  n(a: A, // first', '    b: B) {}', '  o /* why */ (a/* a */: A) {}', '}');
    expect(sigs(facts).slice(1)).toEqual(['m(a: A, b: B)', 'n(a: A, b: B)', 'o (a : A)']);
  });

  it('counts characters that take two units as one', async () => {
    const short = `function f(a: "${'😀'.repeat(200)}")`;
    expect(sigs(await typescript(`${short} {}`))).toEqual([short]);
    const [cut] = sigs(await typescript(`function f(a: "${'😀'.repeat(300)}") {}`));
    expect([...cut!].length).toBe(240);
    expect(cut!.endsWith('😀…')).toBe(true);
  });
});

describe('the end of a header', () => {
  it('loses what opens the body and a comma', () => {
    const all = (text: string, name = 1) => signature(text, [], 0, text.length, name);
    expect(all('fn f<T>() where T: Clone, ')).toBe('fn f<T>() where T: Clone');
    expect(all('def f(a) -> int :')).toBe('def f(a) -> int');
    expect(all('(a: number) => {')).toBe('(a: number)');
    expect(all('f() => = : ; { ;;')).toBe('f()');
    expect(all('const x: T = ;')).toBe('const x: T');
    expect(all('a = b, c: d')).toBe('a = b, c: d');
  });

  it('never loses a part of the name', () => {
    const named = (text: string, name: string) => signature(text, [], 0, text.length, text.indexOf(name) + name.length);
    expect(named('infix operator =~= {', '=~=')).toBe('infix operator =~=');
    expect(named('def value= ;', 'value=')).toBe('def value=');
    expect(named('bool operator=>', 'operator=>')).toBe('bool operator=>');
  });

  it('leaves the value of a field and of an enum case out', async () => {
    const facts = await typescript("class S { static #n: number = 0; x = 1; f = (a: A) => a }", "enum E { A = 'a', B }");
    expect(facts.defs.map((d) => `${d.tag} ${d.sig}`)).toEqual(['class class S', 'field static #n: number', 'field x', 'method f = (a: A)', 'enum enum E', 'case A', 'case B']);
  });
});

describe('a statement that declares several names', () => {
  it('begins the signature of each of them', async () => {
    expect(sigs(await c('static int x, *y[3], z = 1;\n'))).toEqual(['static int x', 'static int *y[3]', 'static int z']);
    expect(sigs(await typescript('export const a = 1, b: B = 2', 'let d,', '  e'))).toEqual(['export const a', 'export const b: B', 'let d', 'let e']);
  });

  it('leaves each its own lines, but gives them the comment above when they stand on the first line', async () => {
    const facts = await c('/* Sizes. */\nint x, y,\n  z;\n\nint\n  one = 1;\n');
    expect(lines(facts)).toEqual(['x 2-2', 'y 2-2', 'z 3-3', 'one 5-6']);
    expect(facts.defs.map((d) => d.doc)).toEqual(['Sizes.', 'Sizes.', undefined, undefined]);
  });

  it('is the declaration itself when it declares one', async () => {
    const facts = await typescript('/** One. */', 'export const a =', '  1 // why', 'declare let b: B');
    expect(lines(facts)).toEqual(['a 2-3', 'b 4-4']);
    expect(sigs(facts)).toEqual(['export const a', 'declare let b: B']);
    expect(facts.defs[0]!.doc).toBe('One.');
  });
});
