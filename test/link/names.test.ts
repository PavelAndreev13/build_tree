import { describe, expect, it } from 'vitest';
import type { DefFact, FileFacts } from '../../src/core/types.ts';
import {
  bind, file, FIRST_DECLARATION, folder, heuristic, language, module, names, none, packageOf, type Placed, registryOf, resolved, shown, star, symbol, syntax,
  whole,
} from './facts.ts';

const isType = (_path: string, def: DefFact): boolean => def.kind === 'type';

describe('step 1: around the reference', () => {
  it('finds a declaration of the body that holds the name', () => {
    const resolve = names({ a: file('own', ['type A', 'type A.B', 'member A.f']) });
    expect(resolve('a', 'B', { within: 'A' })).toEqual(resolved(symbol('a', 'A.B')));
    expect(resolve('a', 'f', { within: 'A' })).toEqual(resolved(symbol('a', 'A.f')));
  });

  it('goes outwards, and the nearest body that has the name wins', () => {
    const resolve = names({ a: file('own', ['type A', 'type A.X', 'type A.Y', 'type A.B', 'type A.B.X', 'member A.B.f', 'type X', 'type Y', 'type Z']) });
    expect(resolve('a', 'X', { within: 'A.B.f' })).toEqual(resolved(symbol('a', 'A.B.X')));
    expect(resolve('a', 'Y', { within: 'A.B.f' })).toEqual(resolved(symbol('a', 'A.Y')));
    expect(resolve('a', 'Z', { within: 'A.B.f' })).toEqual(resolved(symbol('a', 'Z')));
    expect(resolve('a', 'X', { within: 'A' })).toEqual(resolved(symbol('a', 'A.X')));
  });

  it('an extension block is a body like any other', () => {
    const resolve = names({ a: file('own', ['ext A', 'type A.B', 'type A.C']) });
    expect(resolve('a', 'B', { self: 'A.C' })).toEqual(resolved(symbol('a', 'A.B')));
  });

  it('what stands beside it under an owner that both only name is a guess: `Api::V2::Order` and `Web::V2::Page` have the same one', () => {
    const resolve = names({ a: file('own', ['methods V2', 'type V2.Order', 'type V2.Page', 'type V2.Page.Row', 'type Order.Other']) });
    expect(resolve('a', 'Order', { self: 'V2.Page' })).toEqual(heuristic(symbol('a', 'V2.Order')));
    expect(resolve('a', 'Row', { within: 'V2.Page' })).toEqual(resolved(symbol('a', 'V2.Page.Row')));
  });

  it('never finds a constructor: it is called like its class, and the name means the class', () => {
    const resolve = names({ a: file('own', ['type A', 'constructor A.A', 'constructor A.constructor', 'type A.B']) });
    expect(resolve('a', 'A', { within: 'A' })).toEqual(resolved(symbol('a', 'A')));
    expect(resolve('a', 'A', { self: 'A.B' })).toEqual(resolved(symbol('a', 'A')));
    expect(resolve('a', 'A.A')).toBeNull();
    expect(resolve('a', 'constructor', { within: 'A' })).toBeNull();
  });

  it('sees only what lies directly in those bodies', () => {
    const resolve = names({ a: file('own', ['type A', 'type A.B', 'type A.B.C', 'type A.D']) });
    expect(resolve('a', 'C', { within: 'A.D' })).toBeNull();
    expect(resolve('a', 'B.C', { within: 'A.D' })).toEqual(resolved(symbol('a', 'A.B.C')));
  });

  it('does not find a nested declaration by its bare name from the top level, where the base of a top-level type stands too', () => {
    const resolve = names({ a: file('own', ['type A', 'type A.B']) });
    expect(resolve('a', 'B')).toBeNull();
    expect(resolve('a', 'B', { self: 'A' })).toBeNull();
    expect(resolve('a', 'A.B')).toEqual(resolved(symbol('a', 'A.B')));
  });

  it('wins over the top level of the file and over an import, even over one that leads nowhere', () => {
    const files = { a: file('own', ['type A', 'type A.X', 'type X']), b: file('own', ['type X']) };
    for (const to of [symbol('b', 'X'), none]) {
      expect(names(files, { a: [bind('X', to)] })('a', 'X', { within: 'A' })).toEqual(resolved(symbol('a', 'A.X')));
    }
  });

  it('is left out for an absolute name', () => {
    const resolve = names({ a: file('glob', ['module Billing', 'class Billing.Document', 'class Document', 'class Billing.Tax']) });
    expect(resolve('a', 'Document', { within: 'Billing' })).toEqual(resolved(symbol('a', 'Billing.Document')));
    for (const name of ['::Document', '\\Document']) expect(resolve('a', name, { within: 'Billing' }), name).toEqual(resolved(symbol('a', 'Document')));
    expect(resolve('a', 'Tax', { within: 'Billing' })).toEqual(resolved(symbol('a', 'Billing.Tax')));
    expect(resolve('a', '::Tax', { within: 'Billing' })).toBeNull();
    expect(resolve('a', '::Billing::Tax', { within: 'Billing' })).toEqual(resolved(symbol('a', 'Billing.Tax')));
  });

  describe('a namespace goes on in other files', () => {
    const p = { pkg: 'p' };

    it.each(['pack', 'pkg', 'mod', 'glob'])('in those of the scope: %s', (lang) => {
      for (const word of ['module', 'namespace']) {
        const files = { 'd/a': file(lang, [`${word} N`, 'type N.A'], p), 'd/b': file(lang, [`${word} N`, 'type N.Base'], p) };
        const resolve = names(files, {}, [module('d', 'd')]);
        expect(resolve('d/a', 'Base', { within: 'N' })).toEqual(resolved(symbol('d/b', 'N.Base')));
        expect(resolve('d/a', 'Base')).toBeNull();
      }
    });

    it('in those of the star imports, and of theirs', () => {
      const files = { a: file('own', ['module N', 'type N.A']), b: file('own', ['module N', 'type N.Near']), c: file('own', ['module N', 'type N.Far']) };
      const resolve = names(files, { a: [star(whole('b'))], b: [shown(star(whole('c')))] });
      expect(resolve('a', 'Near', { within: 'N' })).toEqual(resolved(symbol('b', 'N.Near')));
      expect(resolve('a', 'Far', { within: 'N' })).toEqual(resolved(symbol('c', 'N.Far')));
      expect(names(files)('a', 'Near', { within: 'N' })).toBeNull();
    });

    it('under the same path, not under the same last name', () => {
      const files = { a: file('glob', ['module Shop', 'module Shop.Billing', 'type Shop.Billing.A']), b: file('glob', ['module Billing', 'type Billing.Base']) };
      expect(names(files)('a', 'Base', { within: 'Shop.Billing' })).toBeNull();
      const c = file('glob', ['module Shop', 'module Shop.Billing', 'type Shop.Billing.Base']);
      expect(names({ ...files, c })('a', 'Base', { within: 'Shop.Billing' })).toEqual(resolved(symbol('c', 'Shop.Billing.Base')));
    });

    it('but a class does not', () => {
      const files = (word: string) => ({ a: file('glob', [`${word} Outer`, 'type Outer.A']), b: file('glob', [`${word} Outer`, 'type Outer.Base']) });
      expect(names(files('class'))('a', 'Base', { within: 'Outer' })).toBeNull();
      expect(names(files('module'))('a', 'Base', { within: 'Outer' })).toEqual(resolved(symbol('b', 'Outer.Base')));
    });

    it('but only what is written around the reference is open: neither a class nor a merely named owner sees into a namespace called like it', () => {
      for (const body of ['class', 'methods']) {
        const files = { a: file('glob', [`${body} Admin`, 'type Admin.Report']), b: file('glob', ['module Admin', 'type Admin.Base']), c: file('glob', ['type Base']) };
        expect(names(files)('a', 'Base', { self: 'Admin.Report' }), body).toEqual(resolved(symbol('c', 'Base')));
      }
    });

    it('but not in a type whose names a star import brings', () => {
      const files = { a: file('own', ['module N', 'type X']), lib: file('own', ['type S', 'type S.X', 'type S.Y']) };
      const resolve = names(files, { a: [star(symbol('lib', 'S'))] });
      expect(resolve('a', 'X', { within: 'N' })).toEqual(resolved(symbol('a', 'X')));
      expect(resolve('a', 'Y', { within: 'N' })).toEqual(resolved(symbol('lib', 'S.Y')));
    });

    it('after the body in the same file and before the body around it', () => {
      const here = ['type Base', 'module Shop', 'type Shop.Base', 'module Shop.Billing', 'type Shop.Billing.A'];
      const there = file('glob', ['module Shop', 'module Shop.Billing', 'type Shop.Billing.Base']);
      const at = { within: 'Shop.Billing' };
      expect(names({ a: file('glob', [...here, 'type Shop.Billing.Base']), b: there })('a', 'Base', at)).toEqual(resolved(symbol('a', 'Shop.Billing.Base')));
      expect(names({ a: file('glob', here), b: there })('a', 'Base', at)).toEqual(resolved(symbol('b', 'Shop.Billing.Base')));
      expect(names({ a: file('glob', here) })('a', 'Base', at)).toEqual(resolved(symbol('a', 'Shop.Base')));
    });

    it('in the order in which the language asks other files for a name', () => {
      for (const [lang, found] of [['pack', 'p/b'], ['pkg', 'p/b'], ['mod', 'p/b'], ['glob', 'c/c']] as const) {
        const files = {
          'p/a': file(lang, ['module N', 'type N.A'], p),
          'p/b': file(lang, ['module N', 'type N.Base'], p),
          'c/c': file(lang, ['module N', 'type N.Base'], { pkg: 'c' }),
        };
        const resolve = names(files, { 'p/a': [star(whole('c/c'))] }, [module('p', 'p'), module('c', 'c')]);
        expect(resolve('p/a', 'Base', { within: 'N' }), lang).toEqual(resolved(symbol(found, 'N.Base')));
      }
    });
  });

  describe("nesting 'own'", () => {
    const decls = ['type A', 'type A.X', 'type A.B', 'type A.B.Y', 'type A.B.C', 'member A.B.f', 'type A.B.f.Local', 'type Z'];

    it('a type sees the names of the body it stands in, not of the bodies around that one', () => {
      const resolve = names({ a: file('inner', decls), b: file('own', decls) });
      expect(resolve('a', 'Y', { self: 'A.B.C' })).toEqual(resolved(symbol('a', 'A.B.Y')));
      expect(resolve('a', 'Z', { self: 'A.B.C' })).toEqual(resolved(symbol('a', 'Z')));
      expect(resolve('a', 'X', { self: 'A.B.C' })).toBeNull();
      expect(resolve('b', 'X', { self: 'A.B.C' })).toEqual(resolved(symbol('b', 'A.X')));
    });

    it('a name in the body of a member sees the names of no body', () => {
      const resolve = names({ a: file('inner', decls), b: file('own', decls) });
      expect(resolve('a', 'Z', { within: 'A.B.f' })).toEqual(resolved(symbol('a', 'Z')));
      for (const [name, sym] of [['Y', 'A.B.Y'], ['Local', 'A.B.f.Local']] as const) {
        expect(resolve('a', name, { within: 'A.B.f' })).toBeNull();
        expect(resolve('b', name, { within: 'A.B.f' })).toEqual(resolved(symbol('b', sym)));
      }
    });
  });

  describe('exportsOnly: a namespace is written in blocks', () => {
    it('a declaration without the mark is found from the block that holds it; from another block it is not there, and the search goes on outwards', () => {
      const decls = ['type C', 'namespace N', 'type N.C', 'type N.Near', 'namespace N', 'type N.Far'];
      const resolve = names({ a: file('exporting', decls), b: file('own', decls) });
      expect(resolve('a', 'C', { self: 'N.Near' })).toEqual(resolved(symbol('a', 'N.C')));
      expect(resolve('a', 'C', { self: 'N.Far' })).toEqual(resolved(symbol('a', 'C')));
      expect(resolve('b', 'C', { self: 'N.Far' })).toEqual(resolved(symbol('b', 'N.C')));
    });

    it('what is marked as exported is found from every block', () => {
      const resolve = names({ a: file('exporting', ['type C', 'namespace N', 'export type N.C', 'namespace N', 'type N.Far']) });
      expect(resolve('a', 'C', { self: 'N.Far' })).toEqual(resolved(symbol('a', 'N.C')));
    });

    it('a declaration written in two blocks is found from both, and from no third', () => {
      const resolve = names({ a: file('exporting', ['namespace N', 'type N.C', 'namespace N', 'type N.C', 'type N.Near', 'namespace N', 'type N.Far']) });
      expect(resolve('a', 'C', { self: 'N.Near' })).toEqual(resolved(symbol('a', 'N.C')));
      expect(resolve('a', 'C', { self: 'N.Far' })).toBeNull();
    });

    it('a path that enters the namespace from outside finds only what is marked', () => {
      const resolve = names({ a: file('exporting', ['namespace N', 'type N.Hidden', 'export type N.Open', 'type User']) });
      expect(resolve('a', 'N.Open', { self: 'User' })).toEqual(resolved(symbol('a', 'N.Open')));
      expect(resolve('a', 'N.Hidden', { self: 'User' })).toBeNull();
    });

    it('a type has no blocks: its members are found from everywhere', () => {
      const resolve = names({ a: file('exporting', ['type T', 'type T.In', 'type T.User', 'type Far']) });
      expect(resolve('a', 'In', { self: 'T.User' })).toEqual(resolved(symbol('a', 'T.In')));
      expect(resolve('a', 'T.In', { self: 'Far' })).toEqual(resolved(symbol('a', 'T.In')));
    });
  });

  describe("order 'text': a body runs from top to bottom", () => {
    it('has only what is made above the line of the reference; what stands below is not there, and the search goes on outwards', () => {
      const decls = ['type Late', 'type A', 'type A.Early', 'type A.User', 'type A.Late'];
      const resolve = names({ a: file('ordered', decls), b: file('own', decls) });
      expect(resolve('a', 'Early', { self: 'A.User' })).toEqual(resolved(symbol('a', 'A.Early')));
      expect(resolve('a', 'Late', { self: 'A.User' })).toEqual(resolved(symbol('a', 'Late')));
      expect(resolve('b', 'Late', { self: 'A.User' })).toEqual(resolved(symbol('b', 'A.Late')));
      // A name written below all of them sees them all.
      expect(resolve('a', 'Late', { within: 'A' })).toEqual(resolved(symbol('a', 'A.Late')));
    });

    it('a declaration is made where it ends: in its own body it is not there yet', () => {
      const decls = ['type B', 'type A', 'type A.B', 'type A.B.C'];
      const resolve = names({ a: file('ordered', decls), b: file('own', decls) });
      expect(resolve('a', 'B', { self: 'A.B.C' })).toEqual(resolved(symbol('a', 'B')));
      expect(resolve('b', 'B', { self: 'A.B.C' })).toEqual(resolved(symbol('b', 'A.B')));
    });

    it('a declaration of several parts is made where the first of them ends', () => {
      const resolve = names({
        a: file('ordered', ['type A', 'type A.Twice', 'type A.User', 'type A.Twice']), b: file('ordered', ['type A', 'type A.User', 'type A.Twice', 'type A.Twice']),
      });
      expect(resolve('a', 'Twice', { self: 'A.User' })).toEqual(resolved(symbol('a', 'A.Twice')));
      expect(resolve('b', 'Twice', { self: 'A.User' })).toBeNull();
    });
  });
});

describe('step 2: the top level of the file', () => {
  it('finds a top-level declaration', () => {
    expect(names({ a: file('own', ['type A']) })('a', 'A')).toEqual(resolved(symbol('a', 'A')));
  });

  it('takes the first of several overloads as a guess', () => {
    expect(names({ a: file('own', ['member f+bbbb', 'member f+aaaa']) })('a', 'f')).toEqual(heuristic(symbol('a', 'f+bbbb')));
  });

  it('does not take an extension block for the declaration of the type it extends', () => {
    const resolve = names({ 'p/a': file('pack', ['ext A']), 'p/b': file('pack', ['type A']), 'q/a': file('pack', ['ext String']) });
    expect(resolve('p/a', 'A')).toEqual(resolved(symbol('p/b', 'A')));
    expect(resolve('q/a', 'String')).toBeNull();
  });

  it('is not confused by names of Object.prototype', () => {
    const resolve = names({ a: file('mod', ['type A']) });
    expect(resolve('a', 'constructor')).toBeNull();
    expect(resolve('a', '__proto__')).toBeNull();
  });

  it('knows nothing about a file outside the repository', () => {
    expect(names({ a: file('own', ['type A']) })('gone', 'A')).toBeNull();
  });

  it('returns the target of an import, whatever its kind', () => {
    const resolve = names({ a: file('own'), b: file('own', ['type B']), 'd/x': file('own') }, {
      a: [bind('B', symbol('b', 'B')), bind('m', whole('b')), bind('d', folder('d')), bind('np', packageOf('numpy'))],
    });
    expect(resolve('a', 'B')).toEqual(resolved(symbol('b', 'B')));
    expect(resolve('a', 'm')).toEqual(resolved(whole('b')));
    expect(resolve('a', 'd')).toEqual(resolved(folder('d')));
    expect(resolve('a', 'np')).toEqual(syntax(packageOf('numpy')));
  });

  it('of a declaration and an import with one name takes the first in the text, as a guess', () => {
    const files = { a: file('own', ['type A']), b: file('own', ['type A']) };
    const importedAt = (line: number) => names(files, { a: [{ ...bind('A', symbol('b', 'A')), line }] });
    expect(importedAt(FIRST_DECLARATION - 1)('a', 'A')).toEqual(heuristic(symbol('b', 'A')));
    expect(importedAt(FIRST_DECLARATION + 1)('a', 'A')).toEqual(heuristic(symbol('a', 'A')));
  });

  describe("order 'text': a declaration beside imports of its name", () => {
    const far = file('own', ['type E', 'type E.In']);
    const first = bind('E', symbol('b', 'E'));
    const at = (lang: string, bound: Placed[], decls = ['type E', 'type Last']) => names({ a: file(lang, decls), b: far, app: file('own') }, { a: bound, app: [bind('ns', whole('a'))] });

    it('below the declaration the name means the declaration, as a guess; its own base means the import', () => {
      expect(at('ordered', [first])('a', 'E', { self: 'E' })).toEqual(resolved(symbol('b', 'E')));
      expect(at('ordered', [first])('a', 'E', { self: 'Last' })).toEqual(heuristic(symbol('a', 'E')));
      // Where the order of the text says nothing, the first that leads to a declaration is taken.
      expect(at('own', [first])('a', 'E', { self: 'Last' })).toEqual(heuristic(symbol('b', 'E')));
    });

    it('the one made last above the reference is meant, an import as well', () => {
      const resolve = at('ordered', [{ ...first, line: 120 }]);
      expect(resolve('a', 'E', { line: 110 })).toEqual(heuristic(symbol('a', 'E')));
      expect(resolve('a', 'E', { line: 150 })).toEqual(heuristic(symbol('b', 'E')));
    });

    it('a declaration is made where it ends: inside it the name still means the import', () => {
      const resolve = at('ordered', [first], ['type E', 'type E.Nested', 'type Last']);
      expect(resolve('a', 'E', { self: 'E.Nested' })).toEqual(heuristic(symbol('b', 'E')));
    });

    it('when none of them is made above the reference, the first that leads to a declaration is taken', () => {
      expect(at('ordered', [{ ...first, line: 60 }])('a', 'E', { line: 50 })).toEqual(heuristic(symbol('b', 'E')));
    });

    it('only one that holds the whole name counts', () => {
      expect(at('ordered', [first])('a', 'E.In', { self: 'Last' })).toEqual(heuristic(symbol('b', 'E.In')));
    });

    it('an import whose name its file does not have makes nothing', () => {
      const lost = { ...bind('E', whole('b'), { partial: true }), line: 120 };
      expect(at('ordered', [first, lost])('a', 'E', { line: 150 })).toEqual(heuristic(symbol('a', 'E')));
    });

    it('other files do not read the text from top to bottom: for them the first that leads to a declaration is meant', () => {
      expect(at('ordered', [shown(first)])('app', 'ns.E')).toEqual(heuristic(symbol('b', 'E')));
    });
  });

  it('wins over star imports and over the scope', () => {
    const files = { 'p/a': file('pack'), 'p/b': file('pack', ['type X']), c: file('pack', ['type X']), d: file('pack', ['type X']) };
    expect(names(files, { 'p/a': [star(whole('c')), bind('X', symbol('d', 'X'))] })('p/a', 'X')).toEqual(resolved(symbol('d', 'X')));
    const declared = { ...files, 'p/a': file('glob', ['type X']), 'p/b': file('glob', ['type X']) };
    expect(names(declared, { 'p/a': [star(whole('c'))] })('p/a', 'X')).toEqual(resolved(symbol('p/a', 'X')));
  });

  it('a name imported from an unknown place ends the search: no namesake of a later step replaces it', () => {
    for (const lang of ['pack', 'mod', 'glob', 'loose']) {
      const files = { 'p/a': file(lang), 'p/b': file(lang, ['type X', 'type Y']), c: file(lang, ['type X', 'type Y']) };
      const resolve = names(files, { 'p/a': [bind('X', none), star(whole('c'))] });
      expect(resolve('p/a', 'X'), lang).toBeNull();
      expect(resolve('p/a', 'X.In'), lang).toBeNull();
      expect(resolve('p/a', 'Y'), lang).not.toBeNull();
    }
  });
});

describe('steps 3 and 4: star imports and the scope of the language', () => {
  /** `p/a` has a star import of `c/c`. The scope of `p/a` holds `p/b`; `c/c` is outside it in every language but `glob`. */
  const asked = (lang: string) => names(
    { 'p/a': file(lang, [], { pkg: 'p' }), 'p/b': file(lang, ['type X'], { pkg: 'p' }), 'c/c': file(lang, ['type X', 'type Y'], { pkg: 'c' }) },
    { 'p/a': [star(whole('c/c'))] },
    [module('p', 'p'), module('c', 'c')],
  );

  it.each(['pack', 'pkg', 'mod'])('%s: the scope comes first', (lang) => {
    expect(asked(lang)('p/a', 'X')).toEqual(resolved(symbol('p/b', 'X')));
    expect(asked(lang)('p/a', 'Y')).toEqual(resolved(symbol('c/c', 'Y')));
  });

  it('glob: the star imports come first, because an import tells which namesake is meant', () => {
    expect(asked('glob')('p/a', 'X')).toEqual(resolved(symbol('c/c', 'X')));
  });

  it('own: only the star imports are asked', () => {
    expect(asked('own')('p/a', 'X')).toEqual(resolved(symbol('c/c', 'X')));
    expect(names({ 'p/a': file('own'), 'p/b': file('own', ['type X']) })('p/a', 'X')).toBeNull();
  });
});

describe('star imports', () => {
  it('find a top-level declaration in a target file', () => {
    const resolve = names({ a: file('own'), b: file('own', ['type B', 'member B.f']) }, { a: [star(whole('b'))] });
    expect(resolve('a', 'B')).toEqual(resolved(symbol('b', 'B')));
    expect(resolve('a', 'f')).toBeNull();
  });

  it('find a top-level declaration in any file directly inside a target directory', () => {
    const resolve = names({ a: file('own'), 'd/x': file('own'), 'd/y': file('own', ['type B']), 'd/sub/z': file('own', ['type C']) }, { a: [star(folder('d'))] });
    expect(resolve('a', 'B')).toEqual(resolved(symbol('d/y', 'B')));
    expect(resolve('a', 'C')).toBeNull();
  });

  it('find the children of a target symbol', () => {
    const resolve = names({ a: file('own'), b: file('own', ['type E', 'type E.X']) }, { a: [star(symbol('b', 'E'))] });
    expect(resolve('a', 'X')).toEqual(resolved(symbol('b', 'E.X')));
  });

  it('offer no name and end no search when they lead outside the repository or nowhere', () => {
    const resolve = names({ 'p/a': file('glob'), 'p/b': file('glob', ['type X']) }, { 'p/a': [star(packageOf('fmt')), star(none)] });
    expect(resolve('p/a', 'X')).toEqual(resolved(symbol('p/b', 'X')));
    expect(resolve('p/a', 'Y')).toBeNull();
  });

  it('prefer a direct target to one reached through it, and guess between equals', () => {
    const files = { a: file('own'), b: file('own'), c: file('own', ['type X']), d: file('own', ['type X']) };
    expect(names(files, { a: [star(whole('b')), star(whole('d'))], b: [shown(star(whole('c')))] })('a', 'X')).toEqual(resolved(symbol('d', 'X')));
    expect(names(files, { a: [star(whole('b'))], b: [shown(star(whole('c')))] })('a', 'X')).toEqual(resolved(symbol('c', 'X')));
    expect(names(files, { a: [star(whole('d')), star(whole('c'))] })('a', 'X')).toEqual(heuristic(symbol('c', 'X')));
  });

  it('are followed from target to target at most 8 deep', () => {
    const files: Record<string, FileFacts> = { a: file('own') };
    const bindings: Record<string, Placed[]> = { a: [star(whole('f0'))] };
    for (let i = 0; i <= 9; i++) {
      files[`f${i}`] = file('own', [`type T${i}`]);
      bindings[`f${i}`] = [shown(star(whole(`f${i + 1}`)))];
    }
    const resolve = names(files, bindings);
    expect(resolve('a', 'T8')).toEqual(resolved(symbol('f8', 'T8')));
    expect(resolve('a', 'T9')).toBeNull();
  });

  it('survive a cycle', () => {
    const files = { a: file('own'), b: file('own'), c: file('own', ['type C']) };
    const resolve = names(files, { a: [star(whole('b')), star(none)], b: [shown(star(whole('a'))), shown(star(whole('b'))), shown(star(whole('c')))] });
    expect(resolve('a', 'X')).toBeNull();
    expect(resolve('a', 'C')).toEqual(resolved(symbol('c', 'C')));
  });
});

describe('the scope: names that need no import', () => {
  it('file: other files are invisible', () => {
    expect(names({ 'p/a': file('own'), 'p/b': file('own', ['type X']) })('p/a', 'X')).toBeNull();
  });

  it('dir: files of the same language in the same directory', () => {
    const resolve = names({
      'p/a': file('pack'),
      'p/b': file('pack', ['type X']),
      'p/c': file('own', ['type Y']),
      'p/sub/d': file('pack', ['type Z']),
      e: file('pack', ['type W']),
    });
    expect(resolve('p/a', 'X')).toEqual(resolved(symbol('p/b', 'X')));
    expect(resolve('p/a', 'Y')).toBeNull();
    expect(resolve('p/a', 'Z')).toBeNull();
    expect(resolve('p/a', 'W')).toBeNull();
  });

  it('dir: only files that declare the same package, or none at all as this one does', () => {
    const x = { pkg: 'x' };
    const test = { pkg: 'x_test' };
    const resolve = names({
      'p/a': file('pack', [], x), 'p/b': file('pack', ['type T'], test), 'p/c': file('pack', ['type T', 'type U'], x), 'p/d': file('pack', ['type V'], test),
      'p/e': file('pack', []), 'p/f': file('pack', ['type W']),
    });
    expect(resolve('p/a', 'T')).toEqual(resolved(symbol('p/c', 'T')));
    expect(resolve('p/a', 'V')).toBeNull();
    expect(resolve('p/b', 'U')).toBeNull();
    expect(resolve('p/e', 'W')).toEqual(resolved(symbol('p/f', 'W')));
    expect(resolve('p/e', 'U')).toBeNull();
    expect(resolve('p/a', 'W')).toBeNull();
  });

  it('package: files with the same package inside one module, in any directory', () => {
    const files = {
      'core/main/a': file('pkg', [], { pkg: 'shop' }),
      'core/main/b': file('pkg', ['type Other'], { pkg: 'shop.tax' }),
      'core/test/c': file('pkg', ['type Near'], { pkg: 'shop' }),
      'app/main/d': file('pkg', ['type Far'], { pkg: 'shop' }),
    };
    const resolve = names(files, {}, [module('core', 'core', 'gradle'), module('app', 'app', 'gradle')]);
    expect(resolve('core/main/a', 'Near')).toEqual(resolved(symbol('core/test/c', 'Near')));
    expect(resolve('core/main/a', 'Other')).toBeNull();
    expect(resolve('core/main/a', 'Far')).toBeNull();
    expect(names(files)('core/main/a', 'Far')).toEqual(resolved(symbol('app/main/d', 'Far')));
  });

  it('module: files of the same language under the same module', () => {
    const files = { 'm/a/x': file('mod'), 'm/ab/y': file('mod', ['type X']), 'm/a/z/w': file('mod', ['type Z']), 'm/a/q': file('own', ['type Q']) };
    const resolve = names(files, {}, [module('a', 'm/a'), module('ab', 'm/ab')]);
    expect(resolve('m/a/x', 'Z')).toEqual(resolved(symbol('m/a/z/w', 'Z')));
    expect(resolve('m/a/x', 'X')).toBeNull();
    expect(resolve('m/a/x', 'Q')).toBeNull();
    // A directory whose name only begins like that of the module is outside it.
    expect(names(files, {}, [module('a', 'm/a')])('m/a/x', 'X')).toBeNull();
  });

  it('module: a file belongs to the innermost module that contains it', () => {
    const files = { x: file('mod'), y: file('mod', ['type Y']), 'in/z': file('mod', ['type Z']) };
    const resolve = names(files, {}, [module('inner', 'in'), module('outer', '')]);
    expect(resolve('x', 'Y')).toEqual(resolved(symbol('y', 'Y')));
    expect(resolve('x', 'Z')).toBeNull();
    expect(resolve('in/z', 'Y')).toBeNull();
  });

  it('module: the whole repository when there are no modules', () => {
    expect(names({ 'a/x': file('mod'), 'b/y': file('mod', ['type Y']) })('a/x', 'Y')).toEqual(heuristic(symbol('b/y', 'Y')));
  });

  it('module: files outside every module share one scope', () => {
    const files = { x: file('mod'), 'a/y': file('mod', ['type Y']), 'b/z': file('mod', ['type Z']), 'm/w': file('mod', ['type W']) };
    const resolve = names(files, {}, [module('m', 'm')]);
    expect(resolve('x', 'Y')).toEqual(heuristic(symbol('a/y', 'Y')));
    expect(resolve('b/z', 'Y')).toEqual(heuristic(symbol('a/y', 'Y')));
    expect(resolve('x', 'W')).toBeNull();
    expect(resolve('m/w', 'Y')).toBeNull();
  });

  it.each(['mod', 'pkg'])('%s: only modules of the ecosystem of the language, and directories that stand for modules, are a border', (lang) => {
    const files = { 'app/x': file(lang), 'app/lib/y': file(lang, ['type Y']) };
    const own = lang === 'mod' ? 'npm' : 'gradle';
    const border = (eco: 'npm' | 'gradle' | 'python' | 'folder') => names(files, {}, [module('app', 'app', own), module('lib', 'app/lib', eco)])('app/x', 'Y');
    expect(border('python')).toEqual(resolved(symbol('app/lib/y', 'Y')));
    expect(border(own)).toBeNull();
    expect(border('folder')).toBeNull();
  });

  it('module: in a language that names no ecosystem only directories that stand for modules are a border', () => {
    const files = { 'app/x': file('plain'), 'lib/y': file('plain', ['type Y']) };
    const under = (eco: 'npm' | 'folder') => names(files, {}, [module('app', 'app', eco), module('lib', 'lib', eco)], registryOf(language('plain', 'module')))('app/x', 'Y');
    expect(under('npm')).toEqual(heuristic(symbol('lib/y', 'Y')));
    expect(under('folder')).toBeNull();
  });

  it('global: every file of the language, whatever its directory, package or module', () => {
    const files = { 'app/x': file('glob', [], { pkg: 'a' }), 'lib/deep/y': file('glob', ['type Y'], { pkg: 'b' }), 'lib/z': file('own', ['type Z']) };
    const resolve = names(files, {}, [module('app', 'app'), module('lib', 'lib', 'folder')]);
    expect(resolve('app/x', 'Y')).toEqual(resolved(symbol('lib/deep/y', 'Y')));
    expect(resolve('app/x', 'Z')).toBeNull();
  });

  it.each(['package', 'module', 'global'] as const)('%s: languages with one resolver see each other, languages without a resolver do not', (scope) => {
    const languages = registryOf(
      language('java', scope, { resolver: 'jvm', ecosystem: 'npm' }), language('kotlin', scope, { resolver: 'jvm', ecosystem: 'npm' }),
      language('php', scope, { ecosystem: 'npm' }), language('sharp', scope, { ecosystem: 'npm' }),
    );
    const files = {
      'd/a': file('java', ['type A'], { pkg: 'p' }), 'd/b': file('kotlin', ['type B'], { pkg: 'p' }),
      'd/c': file('php', ['type C'], { pkg: 'p' }), 'd/d': file('sharp', ['type D'], { pkg: 'p' }),
    };
    const resolve = names(files, {}, [module('d', 'd')], languages);
    expect(resolve('d/a', 'B')).toEqual(resolved(symbol('d/b', 'B')));
    expect(resolve('d/b', 'A')).toEqual(resolved(symbol('d/a', 'A')));
    expect(resolve('d/a', 'C')).toBeNull();
    expect(resolve('d/c', 'D')).toBeNull();
  });

  it.each(['pack', 'pkg', 'mod', 'glob'])('%s: what a neighbour imports is not a name of the scope', (lang) => {
    const files = { 'p/a': file(lang), 'p/b': file(lang, ['type Y']), c: file('own', ['type X']) };
    const resolve = names(files, { 'p/b': [bind('X', symbol('c', 'X')), star(whole('c'))] }, [module('p', 'p')]);
    expect(resolve('p/a', 'X')).toBeNull();
    expect(resolve('p/a', 'Y')).toEqual(resolved(symbol('p/b', 'Y')));
  });

  it('dir: a shared resolver opens nothing', () => {
    const languages = registryOf(language('one', 'dir', { resolver: 'r' }), language('two', 'dir', { resolver: 'r' }));
    const resolve = names({ 'd/a': file('one'), 'd/b': file('two', ['type X']), 'd/c': file('one', ['type Y']) }, {}, [], languages);
    expect(resolve('d/a', 'X')).toBeNull();
    expect(resolve('d/a', 'Y')).toEqual(resolved(symbol('d/c', 'Y')));
  });
});

describe('a scope whose border is guessed gives guesses', () => {
  const files = (lang: string): Record<string, FileFacts> => ({
    'app/in/x': file(lang, ['module N', 'type N.User'], { pkg: 'p' }), 'app/in/y': file(lang, ['type Y', 'module N', 'type N.Base'], { pkg: 'p' }),
  });
  const own = resolved;

  it.each([
    ['a module of the ecosystem of the language', [module('all', '')], own],
    ['nothing', [], heuristic],
    ['a directory that stands in for a module', [module('app', 'app', 'folder')], heuristic],
    ['a module of another ecosystem', [module('app', 'app', 'gradle')], heuristic],
    ['such a directory inside a module of the ecosystem', [module('all', ''), module('app', 'app', 'folder')], heuristic],
    ['a module of the ecosystem inside such a directory', [module('app', 'app', 'folder'), module('in', 'app/in')], own],
    ['both, with one root', [module('app', 'app', 'folder'), module('App', 'app')], own],
  ])('module: bounded by %s', (_border, modules, answer) => {
    for (const order of [modules, [...modules].reverse()]) {
      const resolve = names(files('mod'), {}, order);
      expect(resolve('app/in/x', 'Y')).toEqual(answer(symbol('app/in/y', 'Y')));
      expect(resolve('app/in/x', 'N.Base')).toEqual(answer(symbol('app/in/y', 'N.Base')));
      // The body of a namespace goes on in the same files.
      expect(resolve('app/in/x', 'Base', { within: 'N' })).toEqual(answer(symbol('app/in/y', 'N.Base')));
    }
  });

  it.each(['pack', 'pkg', 'glob'])('%s: the directory, the package or the language itself makes the name visible, whatever the modules are', (lang) => {
    for (const modules of [[], [module('app', 'app', 'folder')]]) {
      const resolve = names(files(lang), {}, modules);
      expect(resolve('app/in/x', 'Y')).toEqual(resolved(symbol('app/in/y', 'Y')));
      expect(resolve('app/in/x', 'Base', { within: 'N' })).toEqual(resolved(symbol('app/in/y', 'N.Base')));
    }
  });

  it('what the file itself declares or imports is as certain as ever', () => {
    const resolve = names({ ...files('mod'), lib: file('own', ['type Far', 'type Named']) }, { 'app/in/x': [star(whole('lib')), bind('Named', symbol('lib', 'Named'))] });
    expect(resolve('app/in/x', 'N.User')).toEqual(resolved(symbol('app/in/x', 'N.User')));
    expect(resolve('app/in/x', 'Named')).toEqual(resolved(symbol('lib', 'Named')));
    expect(resolve('app/in/x', 'Far')).toEqual(resolved(symbol('lib', 'Far')));
  });
});

describe('step 5: names that may begin with an unknown namespace', () => {
  it('the last segment alone goes through the steps before, and what it finds is a guess', () => {
    const files = { a: file('loose', ['type A', 'type A.Inner', 'type A.Top', 'type Top']), b: file('loose', ['type Stream', 'type Bound']) };
    const resolve = names(files, { a: [star(whole('b')), bind('Socket', symbol('b', 'Bound'))] });
    expect(resolve('a', 'net::Inner', { within: 'A' })).toEqual(heuristic(symbol('a', 'A.Inner')));
    expect(resolve('a', 'net::Top', { within: 'A' })).toEqual(heuristic(symbol('a', 'A.Top')));
    expect(resolve('a', 'net::Top')).toEqual(heuristic(symbol('a', 'Top')));
    expect(resolve('a', 'net::Socket')).toEqual(heuristic(symbol('b', 'Bound')));
    expect(resolve('a', 'net::Stream')).toEqual(heuristic(symbol('b', 'Stream')));
    expect(resolve('a', 'net::io::Stream')).toEqual(heuristic(symbol('b', 'Stream')));
    expect(resolve('a', 'net::Gone')).toBeNull();
    const sharp = registryOf(language('sharp', 'module', { looseNames: true }));
    expect(names({ 'a/x': file('sharp'), 'b/y': file('sharp', ['type Base']) }, {}, [], sharp)('a/x', 'Shop.Orders.Base')).toEqual(heuristic(symbol('b/y', 'Base')));
  });

  it('only in a language with loose names', () => {
    const decls = ['type Top'];
    const resolve = names({ a: file('own', decls), b: file('loose', decls) });
    expect(resolve('a', 'net::Top')).toBeNull();
    expect(resolve('b', 'net::Top')).toEqual(heuristic(symbol('b', 'Top')));
  });

  it('not for an absolute name', () => {
    const resolve = names({ a: file('loose', ['type Top']) });
    expect(resolve('a', '::net::Top')).toBeNull();
    expect(resolve('a', '::Top')).toEqual(resolved(symbol('a', 'Top')));
    expect(resolve('a', 'net::Top')).toEqual(heuristic(symbol('a', 'Top')));
  });

  it('not when the first segment is known, wherever it was found', () => {
    const files = {
      a: file('loose', ['type A', 'type A.Nested', 'type Declared', 'type Top', 'module Space']), b: file('loose', ['type Starred', 'module StarredSpace']),
      c: file('glob', ['type Visible', 'module VisibleSpace']),
    };
    const bindings = { a: [star(whole('b')), bind('Bound', symbol('b', 'Starred')), bind('Gone', none)] };
    const together = registryOf(language('loose', 'global', { looseNames: true, resolver: 'x' }), language('glob', 'global', { resolver: 'x' }));
    const resolve = names(files, bindings, [], together);
    for (const first of ['Declared', 'Space', 'Starred', 'StarredSpace', 'Visible', 'VisibleSpace', 'Bound', 'Gone']) {
      expect(resolve('a', `${first}::Top`), first).toBeNull();
    }
    expect(resolve('a', 'Nested::Top', { within: 'A' })).toBeNull();
    expect(resolve('a', 'Nested::Top')).toEqual(heuristic(symbol('a', 'Top')));
  });

  it('an import of the last segment that leads nowhere ends this search too', () => {
    const files = { a: file('loose'), b: file('loose', ['type X', 'type Y']) };
    const resolve = names(files, { a: [bind('X', none), star(whole('b'))] });
    expect(resolve('a', 'net::X')).toBeNull();
    expect(resolve('a', 'net::Y')).toEqual(heuristic(symbol('b', 'Y')));
  });
});

describe('filter', () => {
  it('skips declarations it rejects at every step', () => {
    const member = ['member X'];
    const files = { 'p/a': file('pack', ['type A', 'member A.X', ...member]), s: file('pack', member), t: file('pack', ['type X']), 'p/b': file('pack', member) };
    const inScope = names({ ...files, 'p/c': file('pack', ['type X']) }, { 'p/a': [star(whole('s'))] });
    expect(inScope('p/a', 'X', { accept: isType, within: 'A' })).toEqual(resolved(symbol('p/c', 'X')));
    const byStar = names(files, { 'p/a': [star(whole('s')), star(whole('t'))] });
    expect(byStar('p/a', 'X', { accept: isType, within: 'A' })).toEqual(resolved(symbol('t', 'X')));
  });

  it('skips the targets of imports it rejects', () => {
    const files = { a: file('own'), b: file('own', ['member X', 'type T']) };
    const resolve = names(files, { a: [bind('X', symbol('b', 'X')), bind('T', symbol('b', 'T'))] });
    expect(resolve('a', 'X', { accept: isType })).toBeNull();
    expect(resolve('a', 'T', { accept: isType })).toEqual(resolved(symbol('b', 'T')));
  });

  it('applies to the last segment only', () => {
    const resolve = names({ a: file('own', ['type A', 'type A.B']) });
    expect(resolve('a', 'A.B', { accept: (_path, def) => def.sym !== 'A' })).toEqual(resolved(symbol('a', 'A.B')));
    expect(resolve('a', 'A.B', { accept: (_path, def) => def.sym !== 'A.B' })).toBeNull();
  });

  it('applies to the last segment that is looked up alone', () => {
    const resolve = names({ a: file('loose', ['member X', 'type Y']) });
    expect(resolve('a', 'net::X', { accept: isType })).toBeNull();
    expect(resolve('a', 'net::Y', { accept: isType })).toEqual(heuristic(symbol('a', 'Y')));
  });
});

describe('the declaration whose base is looked up', () => {
  const lib = file('own', ['type Node', 'type Node.Base']);
  const imported = shown(bind('Node', symbol('lib', 'Node')));

  it('is not the answer for the first segment: the import it hides from others is', () => {
    const resolve = names({ app: file('own', ['type Node', 'type Node.Base', 'type Other']), lib }, { app: [imported] });
    expect(resolve('app', 'Node.Base', { self: 'Node' })).toEqual(resolved(symbol('lib', 'Node.Base')));
    expect(resolve('app', 'Node', { self: 'Node' })).toEqual(resolved(symbol('lib', 'Node')));
    // For any other declaration the name has two meanings in this file, and the import comes first in the text.
    expect(resolve('app', 'Node.Base', { self: 'Other' })).toEqual(heuristic(symbol('lib', 'Node.Base')));
    expect(resolve('app', 'Node.Base')).toEqual(heuristic(symbol('lib', 'Node.Base')));
  });

  it('leaves another declaration of the same name in force', () => {
    const resolve = names({ app: file('own', ['type Node', 'type Node+aaaa', 'type Node+aaaa.Base']) });
    expect(resolve('app', 'Node.Base', { self: 'Node' })).toEqual(resolved(symbol('app', 'Node+aaaa.Base')));
  });

  it('is not the answer for a later segment, nor when a binding leads back to it', () => {
    const app = file('own', ['type Node', 'type Node.Base']);
    expect(names({ app, lib }, { app: [bind('app', whole('app')), imported] })('app', 'app.Node.Base', { self: 'Node' })).toEqual(resolved(symbol('lib', 'Node.Base')));
    const back = names({ app, lib: file('own') }, { app: [star(whole('lib'))], lib: [shown(bind('Node', symbol('app', 'Node')))] });
    expect(back('app', 'Node.Base', { self: 'Node' })).toBeNull();
    expect(back('app', 'Node.Base')).toEqual(resolved(symbol('app', 'Node.Base')));
  });

  it('is passed over at the other steps too: star imports and the scope', () => {
    const app = file('pack', ['type Node']);
    const near = file('pack', ['type Node', 'type Node.Base']);
    expect(names({ app, lib }, { app: [star(whole('lib'))] })('app', 'Node.Base', { self: 'Node' })).toEqual(resolved(symbol('lib', 'Node.Base')));
    expect(names({ app, near })('app', 'Node.Base', { self: 'Node' })).toEqual(resolved(symbol('near', 'Node.Base')));
  });

  it('is passed over around the reference: a nested type may be called like its base', () => {
    const resolve = names({ a: file('own', ['type App', 'type App.Error', 'type App.Other', 'type Error']) });
    expect(resolve('a', 'Error', { self: 'App.Error' })).toEqual(resolved(symbol('a', 'Error')));
    expect(resolve('a', 'Error', { self: 'App.Other' })).toEqual(resolved(symbol('a', 'App.Error')));
  });

  it('is passed over when it is a namespace that other files open too', () => {
    const app = file('glob', ['module N', 'type N.Base']);
    expect(names({ app, more: file('glob', ['module N']) })('app', 'N.Base', { self: 'N' })).toBeNull();
    expect(names({ app, more: file('glob', ['module N', 'type N.Base']) })('app', 'N.Base', { self: 'N' })).toEqual(resolved(symbol('more', 'N.Base')));
  });

  it('is passed over when the last segment is looked up alone', () => {
    const files = { a: file('loose', ['type Widget']), b: file('loose', ['type Widget']) };
    expect(names(files, { a: [star(whole('b'))] })('a', 'detail::Widget', { self: 'Widget' })).toEqual(heuristic(symbol('b', 'Widget')));
    expect(names(files)('a', 'detail::Widget', { self: 'Widget' })).toBeNull();
    expect(names(files)('a', 'detail::Widget')).toEqual(heuristic(symbol('a', 'Widget')));
  });
});
