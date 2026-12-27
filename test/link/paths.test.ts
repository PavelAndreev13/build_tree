import { describe, expect, it } from 'vitest';
import type { ResolvedName } from '../../src/core/link/names.ts';
import type { Binding, DefFact, FileFacts, ModuleFact, Target } from '../../src/core/types.ts';
import {
  bind, exported, file, FIRST_DECLARATION, folder, heuristic, language, module, names, none, orders, packageOf, type Placed, registryOf, resolved,
  shown, star, symbol, syntax, whole,
} from './facts.ts';

describe('names of several segments', () => {
  const files = {
    a: file('own', ['type A', 'type A.B', 'member A.B.f']),
    b: file('own', ['type C', 'type C.D', 'member g+aaaa', 'member g+bbbb']),
    'd/x': file('own', ['type E']),
  };
  const resolve = names(files, { a: [bind('m', whole('b')), bind('d', folder('d')), bind('np', packageOf('numpy')), bind('C', symbol('b', 'C'))] });

  it('are split at ".", "::" and "\\"', () => {
    for (const name of ['A.B', 'A::B', 'A\\B']) expect(resolve('a', name), name).toEqual(resolved(symbol('a', 'A.B')));
    for (const name of ['A::B.f', 'A\\B::f', 'm::C.D']) expect(resolve('a', name), name).not.toBeNull();
  });

  it('walk from the first segment to children of what it found', () => {
    expect(resolve('a', 'A.B')).toEqual(resolved(symbol('a', 'A.B')));
    expect(resolve('a', 'A.B.f')).toEqual(resolved(symbol('a', 'A.B.f')));
    expect(resolve('a', 'm.C.D')).toEqual(resolved(symbol('b', 'C.D')));
    expect(resolve('a', 'C.D')).toEqual(resolved(symbol('b', 'C.D')));
    expect(resolve('a', 'd.E')).toEqual(resolved(symbol('d/x', 'E')));
  });

  it('stay at an external package', () => {
    expect(resolve('a', 'np.linalg.norm')).toEqual(syntax(packageOf('numpy')));
  });

  it('are not found when any segment is missing', () => {
    expect(resolve('a', 'A.Z')).toBeNull();
    expect(resolve('a', 'A.Z.f')).toBeNull();
    expect(resolve('a', 'zz.C')).toBeNull();
  });

  it('are a guess when any segment is one', () => {
    expect(resolve('a', 'm.g')).toEqual(heuristic(symbol('b', 'g+aaaa')));
    const guess = names({ x: file('mod'), 'p/y': file('mod', ['type T', 'type T.U']), 'q/y': file('mod', ['type T']) });
    expect(guess('x', 'T.U')).toEqual(heuristic(symbol('p/y', 'T.U')));
  });
});

describe('dotted local names of imports', () => {
  const files = {
    app: file('own'),
    'a/init': file('own', ['type b', 'type b.C', 'type x', 'type x.C', 'type b.Only']),
    'a/b/init': file('own', ['type C']),
    'a/b/c': file('own', ['type Cls', 'type Cls.In']),
  };
  const a = bind('a', whole('a/init'));
  const ab = bind('a.b', whole('a/b/init'));
  const abc = bind('a.b.c', whole('a/b/c'));

  it('the longest one that starts the name wins, in any order of imports', () => {
    for (const app of [[a, ab, abc], [abc, ab, a]]) {
      const resolve = names(files, { app });
      expect(resolve('app', 'a.b.c.Cls')).toEqual(resolved(symbol('a/b/c', 'Cls')));
      expect(resolve('app', 'a.b.c.Cls.In')).toEqual(resolved(symbol('a/b/c', 'Cls.In')));
      expect(resolve('app', 'a.b.C')).toEqual(resolved(symbol('a/b/init', 'C')));
      expect(resolve('app', 'a.x.C')).toEqual(resolved(symbol('a/init', 'x.C')));
      expect(resolve('app', 'a.b.c')).toEqual(resolved(whole('a/b/c')));
      expect(resolve('app', 'a')).toEqual(resolved(whole('a/init')));
    }
  });

  it('the search does not go back to a shorter one when the longest one leads nowhere', () => {
    expect(names(files, { app: [a] })('app', 'a.b.Only')).toEqual(resolved(symbol('a/init', 'b.Only')));
    expect(names(files, { app: [a, ab] })('app', 'a.b.Only')).toBeNull();
    expect(names(files, { app: [a, bind('a.b', none)] })('app', 'a.b.C')).toBeNull();
  });

  it('match whole segments only', () => {
    const resolve = names(files, { app: [a, ab] });
    expect(resolve('app', 'a.bc.C')).toBeNull();
    expect(resolve('app', 'ab.C')).toBeNull();
    expect(names(files, { app: [ab] })('app', 'a')).toBeNull();
    expect(names(files, { app: [ab] })('app', 'a.x.C')).toBeNull();
  });

  it('a declaration called like the first segment is a rival: the whole path decides, then the first one that leads to a declaration', () => {
    const resolve = names({ ...files, app: file('own', ['type a', 'type a.b']) }, { app: [ab] });
    expect(resolve('app', 'a.b')).toEqual(heuristic(symbol('app', 'a.b')));
    expect(resolve('app', 'a.b.C')).toEqual(heuristic(symbol('a/b/init', 'C')));
  });

  it('the filter is asked about an import that covers the whole name, not about one that starts it', () => {
    const resolve = names(files, { app: [bind('a.b', symbol('a/init', 'b'))] });
    const accept = (_path: string, def: DefFact): boolean => def.sym !== 'b';
    expect(resolve('app', 'a.b.C', { accept })).toEqual(resolved(symbol('a/init', 'b.C')));
    expect(resolve('app', 'a.b', { accept })).toBeNull();
  });
});

describe('the whole path first', () => {
  it('of several declarations in one file the one that holds the rest wins', () => {
    const resolve = (word: string) => names({ a: file('own', [`${word} N`, `${word} N+aaaa`, 'type N+aaaa.B']) })('a', 'N.B');
    expect(resolve('type')).toEqual(heuristic(symbol('a', 'N+aaaa.B')));
    expect(resolve('namespace')).toEqual(resolved(symbol('a', 'N+aaaa.B')));
  });

  it('of a declaration and an import in one file the one that holds the rest wins, wherever they stand', () => {
    const b = file('own', ['type N', 'type N.Far']);
    for (const line of [1, 900]) {
      const resolve = names({ a: file('own', ['type N', 'type N.Near']), b }, { a: [{ ...bind('N', symbol('b', 'N')), line }] });
      expect(resolve('a', 'N.Near')).toEqual(heuristic(symbol('a', 'N.Near')));
      expect(resolve('a', 'N.Far')).toEqual(heuristic(symbol('b', 'N.Far')));
    }
    const lost = names({ a: file('own', ['type N', 'type N.Near']) }, { a: [bind('N', none)] });
    expect(lost('a', 'N.Near')).toEqual(heuristic(symbol('a', 'N.Near')));
    expect(lost('a', 'N.Far')).toBeNull();
  });

  it('of several files the one that holds the rest wins over a nearer one', () => {
    const files = (word: string) => ({ 'src/a': file('glob'), 'src/b': file('glob', [`${word} N`]), 'lib/c': file('glob', [`${word} N`, 'type N.Base']) });
    expect(names(files('class'))('src/a', 'N.Base')).toEqual(heuristic(symbol('lib/c', 'N.Base')));
    expect(names(files('module'))('src/a', 'N.Base')).toEqual(resolved(symbol('lib/c', 'N.Base')));
    expect(names(files('module'))('src/a', 'N')).toEqual(heuristic(symbol('src/b', 'N')));
  });

  it('of several star imports the one that holds the rest wins', () => {
    const files = { a: file('own'), b: file('own', ['type X']), c: file('own', ['type X', 'type X.In']) };
    expect(names(files, { a: [star(whole('b')), star(whole('c'))] })('a', 'X.In')).toEqual(heuristic(symbol('c', 'X.In')));
  });

  it('a path whose last segment the filter rejects does not hold the rest', () => {
    const files = { a: file('glob'), b: file('glob', ['module N', 'member N.X']), c: file('glob', ['module N', 'type N.X']) };
    expect(names(files)('a', 'N.X', { accept: (_path, def) => def.kind === 'type' })).toEqual(resolved(symbol('c', 'N.X')));
  });
});

describe('a namespace that several files open', () => {
  const files = {
    'src/a': file('glob'), 'src/b': file('glob', ['module N', 'module N.Deep']),
    'lib/c': file('glob', ['module N', 'type N.Base', 'module N.Deep', 'type N.Deep.X']), 'lib/d': file('glob', ['module N', 'module N.Deep', 'type N.Deep.Y']),
  };

  it('is one, on every level: a name in it is certain, whichever file has it', () => {
    const resolve = names(files);
    for (const from of ['src/a', 'src/b', 'lib/d']) {
      expect(resolve(from, 'N.Base'), from).toEqual(resolved(symbol('lib/c', 'N.Base')));
      expect(resolve(from, 'N.Deep.X'), from).toEqual(resolved(symbol('lib/c', 'N.Deep.X')));
      expect(resolve(from, 'N.Deep.Y'), from).toEqual(resolved(symbol('lib/d', 'N.Deep.Y')));
      expect(resolve(from, 'N.Deep.Z'), from).toBeNull();
    }
  });

  it('is declared by all of them, so that its own name leads to the nearest, as a guess', () => {
    expect(names(files)('src/a', 'N.Deep')).toEqual(heuristic(symbol('src/b', 'N.Deep')));
    expect(names(files)('lib/d', 'N.Deep')).toEqual(resolved(symbol('lib/d', 'N.Deep')));
  });

  it('may have the names of members that name it as their owner: a guess, because of that name only the end is known', () => {
    const owned = file('glob', ['methods N', 'type N.Report', 'type N.Report.Row']);
    const resolve = names({ ...files, 'lib/e': owned });
    expect(resolve('src/a', 'N.Report')).toEqual(heuristic(symbol('lib/e', 'N.Report')));
    expect(resolve('src/b', 'Report.Row', { within: 'N' })).toEqual(heuristic(symbol('lib/e', 'N.Report.Row')));
    expect(names({ 'src/a': file('glob'), 'lib/e': owned })('src/a', 'N.Report'), 'no file opens N').toBeNull();
  });

  it('is a guess in the same way below such an owner: `module N::Deep` and `module Other::N::Deep` look the same', () => {
    const resolve = names({ ...files, 'lib/e': file('glob', ['methods N', 'module N.Deep', 'type N.Deep.Own', 'type N.Deep.User']) });
    expect(resolve('src/a', 'N.Deep.Own')).toEqual(heuristic(symbol('lib/e', 'N.Deep.Own')));
    expect(resolve('src/b', 'Own', { within: 'N.Deep' })).toEqual(heuristic(symbol('lib/e', 'N.Deep.Own')));
    expect(resolve('lib/e', 'X', { within: 'N.Deep' })).toEqual(heuristic(symbol('lib/c', 'N.Deep.X')));
    expect(resolve('lib/e', 'Own', { self: 'N.Deep.User' })).toEqual(resolved(symbol('lib/e', 'N.Deep.Own')));
  });

  it('does not go on in a block that extends a type of that name', () => {
    const resolve = names({ ...files, 'lib/e': file('glob', ['ext N', 'type N.Report']) });
    expect(resolve('src/a', 'N.Report')).toBeNull();
    expect(resolve('src/b', 'Report', { within: 'N' })).toBeNull();
  });

  it('does not go on in a class of that name: from inside, the names of the class are not seen', () => {
    const others = { 'src/b': file('glob', ['class N', 'type N.X']), 'lib/c': file('glob', ['type X']) };
    const resolve = names({ 'src/a': file('glob', ['module N']), ...others });
    expect(resolve('src/a', 'X', { within: 'N' })).toEqual(resolved(symbol('lib/c', 'X')));
  });

  it('is another thing than a class of that name in a third file: then its names are guesses', () => {
    const resolve = names({ ...files, 'lib/e': file('glob', ['class N', 'type N.Own']) });
    expect(resolve('src/a', 'N.Base')).toEqual(heuristic(symbol('lib/c', 'N.Base')));
    expect(resolve('src/a', 'N.Own')).toEqual(resolved(symbol('lib/e', 'N.Own')));
    const deeper = names({ ...files, 'lib/e': file('glob', ['module N', 'class N.Deep']) });
    expect(deeper('src/a', 'N.Deep.X')).toEqual(heuristic(symbol('lib/c', 'N.Deep.X')));
    expect(deeper('src/a', 'N.Base')).toEqual(resolved(symbol('lib/c', 'N.Base')));
  });

  it('may have a namesake in one of the files, which is asked too', () => {
    const f = file('glob', ['module N', 'class N+aaaa', 'type N+aaaa.B']);
    expect(names({ 'src/a': file('glob'), f, g: file('glob', ['module N', 'type N.C']) })('src/a', 'N.B')).toEqual(resolved(symbol('f', 'N+aaaa.B')));
    const alone = names({ 'src/a': file('glob'), f: file('glob', ['module N+aaaa', 'type N+aaaa.B']), g: file('glob', ['module N', 'type N.C']) });
    expect(alone('src/a', 'N.B')).toEqual(resolved(symbol('f', 'N+aaaa.B')));
    expect(alone('src/a', 'N.C')).toEqual(resolved(symbol('g', 'N.C')));
  });

  it('is another thing than an import of that name in the same file', () => {
    const b = file('own', ['namespace N', 'type N.Far']);
    const resolve = names({ a: file('own', ['namespace N', 'type N.Near']), b }, { a: [bind('N', symbol('b', 'N'))] });
    expect(resolve('a', 'N.Near')).toEqual(heuristic(symbol('a', 'N.Near')));
    expect(resolve('a', 'N.Far')).toEqual(heuristic(symbol('b', 'N.Far')));
  });
});

describe('a declaration that does not hold the rest of the path', () => {
  interface Way {
    files: Record<string, FileFacts>;
    bindings?: Record<string, Placed[]>;
    /** The file that asks, and the declaration in whose body it does. */
    path?: string;
    within?: string;
    found: Target;
  }
  const full = ['type N', 'type N.Base'];
  /** Every way from a declaration `N` without a `Base`, written with the given word, to a later place that has `N.Base`. */
  const ways: Record<string, (word: string) => Way> = {
    'from a body to the body around it': (word) => ({
      files: { a: file('own', ['type A', 'type A.N', 'type A.N.Base', 'type A.B', `${word} A.B.N`]) }, within: 'A.B', found: symbol('a', 'A.N.Base'),
    }),
    'from a body to the top level': (word) => ({ files: { a: file('own', ['type A', `${word} A.N`, ...full]) }, within: 'A', found: symbol('a', 'N.Base') }),
    'from a body to an import': (word) => ({
      files: { a: file('own', ['type A', `${word} A.N`]), b: file('own', full) }, bindings: { a: [bind('N', symbol('b', 'N'))] }, within: 'A', found: symbol('b', 'N.Base'),
    }),
    'from the top level to a star import': (word) => ({
      files: { a: file('own', [`${word} N`]), b: file('own', full) }, bindings: { a: [star(whole('b'))] }, found: symbol('b', 'N.Base'),
    }),
    'from the top level to the scope': (word) => ({ files: { a: file('pack', [`${word} N`]), b: file('pack', full) }, found: symbol('b', 'N.Base') }),
    'from the scope to a star import': (word) => ({
      files: { 'p/a': file('pack'), 'p/b': file('pack', [`${word} N`]), c: file('pack', full) },
      bindings: { 'p/a': [star(whole('c'))] }, path: 'p/a', found: symbol('c', 'N.Base'),
    }),
    'from a star import to the scope': (word) => ({
      files: { a: file('glob'), b: file('own', [`${word} N`]), c: file('glob', full) }, bindings: { a: [star(whole('b'))] }, found: symbol('c', 'N.Base'),
    }),
    'from a star import to the star import of its target': (word) => ({
      files: { a: file('own'), b: file('own', [`${word} N`]), c: file('own', full) },
      bindings: { a: [star(whole('b'))], b: [shown(star(whole('c')))] }, found: symbol('c', 'N.Base'),
    }),
  };

  it.each(Object.entries(ways))('lets the search go on, %s; what it finds is a guess unless the declaration was a namespace', (_way, build) => {
    for (const word of ['class', 'module', 'namespace']) {
      const { files, bindings, path = 'a', within, found } = build(word);
      const at = within === undefined ? {} : { within };
      expect(names(files, bindings)(path, 'N.Base', at), word).toEqual(word === 'class' ? heuristic(found) : resolved(found));
    }
  });

  it('is one also inside a namespace, and when a namespace without the rest comes after it', () => {
    for (const word of ['class', 'module']) {
      const expected = word === 'class' ? heuristic : resolved;
      const inside = { a: file('own', ['module N', `${word} N.C`]), b: file('own', ['module N', `${word} N.C`, 'type N.C.X']) };
      expect(names(inside, { a: [star(whole('b'))] })('a', 'N.C.X'), word).toEqual(expected(symbol('b', 'N.C.X')));
      const before = { a: file('glob', ['type A', `${word} A.N`, 'module N']), b: file('glob', ['module N', 'type N.Base']) };
      expect(names(before)('a', 'N.Base', { within: 'A' }), word).toEqual(expected(symbol('b', 'N.Base')));
    }
  });

  it('is no answer when nothing later holds it', () => {
    expect(names({ a: file('glob', ['module N']), b: file('glob', ['module N', 'type Base']) })('a', 'N.Base')).toBeNull();
  });
});

describe('an import that does not hold the rest of the path', () => {
  it('ends the search, whatever it leads to', () => {
    const files = { 'p/a': file('glob'), 'p/b': file('glob', ['type N', 'type N.Base']), 'c/c': file('own', ['type N']), s: file('own', ['type N', 'type N.Base']) };
    for (const to of [symbol('c/c', 'N'), whole('c/c'), folder('c')]) {
      expect(names(files, { 'p/a': [bind('N', to), star(whole('s'))] })('p/a', 'N.Base')).toBeNull();
    }
    expect(names(files, { 'p/a': [star(whole('s'))] })('p/a', 'N.Base')).toEqual(resolved(symbol('s', 'N.Base')));
    expect(names(files)('p/a', 'N.Base')).toEqual(resolved(symbol('p/b', 'N.Base')));
  });

  it('ends it beside a declaration that does not hold the rest either', () => {
    const files = { a: file('glob', ['type N']), b: file('glob', ['type N', 'type N.Base']) };
    expect(names(files)('a', 'N.Base')).toEqual(heuristic(symbol('b', 'N.Base')));
    expect(names(files, { a: [bind('N', none)] })('a', 'N.Base')).toBeNull();
  });
});

describe('who can use an imported name', () => {
  const files = { a: file('own'), b: file('own'), c: file('own', ['type X']) };
  const named = bind('X', symbol('c', 'X'));
  const all = star(whole('c'));

  it.each<[Binding['reach'], boolean, boolean]>([[undefined, true, false], ['file', true, false], ['importers', false, true], ['both', true, true]])(
    'reach %s: the file itself %s, files that look into it %s',
    (reach, itself, importers) => {
      const answer = (seen: boolean) => (seen ? resolved(symbol('c', 'X')) : null);
      for (const binding of [named, all]) {
        const resolve = names(files, { a: [star(whole('b')), bind('ns', whole('b'))], b: [{ ...binding, ...(reach && { reach }) }] });
        expect(resolve('b', 'X')).toEqual(answer(itself));
        expect(resolve('a', 'X')).toEqual(answer(importers));
        expect(resolve('a', 'ns.X')).toEqual(answer(importers));
      }
    },
  );

  it('a name that only others can use is no rival in the file itself and ends no search there', () => {
    const rival = { ...bind('X', symbol('c', 'X')), reach: 'importers' as const };
    expect(names({ ...files, b: file('own', ['type X']) }, { b: [rival] })('b', 'X')).toEqual(resolved(symbol('b', 'X')));
    expect(names(files, { b: [{ ...bind('X', none), reach: 'importers' }, all] })('b', 'X')).toEqual(resolved(symbol('c', 'X')));
  });

  it('a name that only the file itself can use ends no search of the others', () => {
    expect(names(files, { a: [bind('ns', whole('b'))], b: [bind('X', none), shown(all)] })('a', 'ns.X')).toEqual(resolved(symbol('c', 'X')));
  });
});

describe('what a file shows to others', () => {
  const ns = [bind('ns', whole('lib')), star(whole('lib'))];
  const impl = file('own', ['type Impl', 'type Impl.In']);

  it('names it exports lead to a declaration or to an import of the file', () => {
    const lib = file('own', ['type Local', 'type Local.In'], exported({ Public: 'Local', Far: 'Remote', default: 'Local' }));
    const resolve = names({ app: file('own'), lib, impl }, { app: ns, lib: [bind('Remote', symbol('impl', 'Impl'))] });
    for (const prefix of ['ns.', '']) {
      expect(resolve('app', `${prefix}Public`)).toEqual(resolved(symbol('lib', 'Local')));
      expect(resolve('app', `${prefix}Public.In`)).toEqual(resolved(symbol('lib', 'Local.In')));
      expect(resolve('app', `${prefix}Far.In`)).toEqual(resolved(symbol('impl', 'Impl.In')));
      expect(resolve('app', `${prefix}Remote`)).toBeNull();
    }
    expect(resolve('app', 'ns.default')).toEqual(resolved(symbol('lib', 'Local')));
  });

  it('names it exports are not names of the file itself', () => {
    const lib = file('own', ['type Local'], exported({ Public: 'Local' }));
    expect(names({ lib })('lib', 'Public')).toBeNull();
  });

  it('a name it exports wins over a declaration and an import of that name, and these over its star imports', () => {
    const lib = file('own', ['type A', 'type B', 'type C'], exported({ A: 'B' }));
    const far = file('own', ['type A', 'type C', 'type D', 'type E']);
    const resolve = names({ app: file('own'), lib, impl, far }, {
      app: ns, lib: [shown(bind('A', symbol('impl', 'Impl'))), shown(bind('D', symbol('impl', 'Impl'))), shown(star(whole('far')))],
    });
    for (const prefix of ['ns.', '']) {
      expect(resolve('app', `${prefix}A`)).toEqual(resolved(symbol('lib', 'B')));
      expect(resolve('app', `${prefix}C`)).toEqual(resolved(symbol('lib', 'C')));
      expect(resolve('app', `${prefix}D`)).toEqual(resolved(symbol('impl', 'Impl')));
      expect(resolve('app', `${prefix}E`)).toEqual(resolved(symbol('far', 'E')));
    }
  });

  it('a name it exports from nowhere known ends the search: its star imports show a namesake', () => {
    const far = file('own', ['type A', 'type B']);
    const resolve = names({ app: file('own'), lib: file('own', [], exported({ A: 'Gone' })), far }, { app: ns, lib: [shown(star(whole('far')))] });
    for (const prefix of ['ns.', '']) {
      expect(resolve('app', `${prefix}A`)).toBeNull();
      expect(resolve('app', `${prefix}B`)).toEqual(resolved(symbol('far', 'B')));
    }
  });

  it('a declaration and an import of one name are rivals here too: the first in the text wins, as a guess', () => {
    const lib = file('own', ['type A']);
    const importedAt = (line: number) => names({ app: file('own'), lib, impl }, { app: ns, lib: [{ ...shown(bind('A', symbol('impl', 'Impl'))), line }] })('app', 'ns.A');
    expect(importedAt(FIRST_DECLARATION - 1)).toEqual(heuristic(symbol('impl', 'Impl')));
    expect(importedAt(FIRST_DECLARATION + 1)).toEqual(heuristic(symbol('lib', 'A')));
  });

  it('nothing for an absolute name when it declares a package: all its names are names of that package', () => {
    const lib = (extra: Partial<FileFacts>) => file('glob', ['type A', 'type Local'], { ...exported({ X: 'Local' }), ...extra });
    const far = file('glob', ['type A', 'type X']);
    const at = (pkg: Partial<FileFacts>) => names({ app: file('glob'), lib: lib(pkg), far }, { app: [star(whole('lib'))] });
    for (const [name, own] of [['A', 'A'], ['X', 'Local']] as const) {
      expect(at({})('app', `::${name}`)).toEqual(resolved(symbol('lib', own)));
      expect(at({ pkg: 'p' })('app', name)).toEqual(resolved(symbol('lib', own)));
      expect(at({ pkg: 'p' })('app', `::${name}`)).toEqual(resolved(symbol('far', name)));
    }
  });

  it('an absolute name is not one that a file with a package imports; behind its first segment packages do not matter', () => {
    const files = (own: Partial<FileFacts>) => ({ a: file('own', [], own), lib: file('own', ['type A'], { pkg: 'p' }) });
    const imports = { a: [bind('A', symbol('lib', 'A')), bind('lib', whole('lib'))] };
    for (const [name, sym] of [['A', 'A'], ['lib::A', 'A']] as const) {
      expect(names(files({}), imports)('a', `::${name}`)).toEqual(resolved(symbol('lib', sym)));
      expect(names(files({ pkg: 'q' }), imports)('a', `::${name}`)).toBeNull();
      expect(names(files({ pkg: 'q' }), imports)('a', name)).toEqual(resolved(symbol('lib', sym)));
    }
  });

  it('the names that its star imports show, exported ones included', () => {
    const more = file('own', ['type L'], exported({ X: 'L' }));
    const resolve = names({ app: file('own'), lib: file('own'), more }, { app: ns, lib: [star(whole('more'), { reach: 'importers' })] });
    expect(resolve('app', 'ns.X')).toEqual(resolved(symbol('more', 'L')));
    expect(resolve('app', 'X')).toEqual(resolved(symbol('more', 'L')));
  });

  it('with exportsOnly, of its declarations only those marked as exported; a name it exports still leads to one that is not', () => {
    const lib = file('exporting', ['type Hidden', 'export type Open', 'export namespace N', 'type N.Hidden', 'export type N.Open'], exported({ Seen: 'Hidden' }));
    const resolve = names({ app: file('exporting'), lib }, { app: ns });
    for (const prefix of ['ns.', '']) {
      expect(resolve('app', `${prefix}Open`)).toEqual(resolved(symbol('lib', 'Open')));
      expect(resolve('app', `${prefix}Seen`)).toEqual(resolved(symbol('lib', 'Hidden')));
      expect(resolve('app', `${prefix}Hidden`)).toBeNull();
      expect(resolve('app', `${prefix}N.Open`)).toEqual(resolved(symbol('lib', 'N.Open')));
      expect(resolve('app', `${prefix}N.Hidden`)).toBeNull();
    }
    expect(resolve('lib', 'Hidden')).toEqual(resolved(symbol('lib', 'Hidden')));
  });

  it('with exportsOnly, a declaration that the file keeps to itself does not hide the namesake that its star imports show', () => {
    const lib = file('exporting', ['type Base']);
    const resolve = names({ app: file('exporting'), lib, far: file('exporting', ['export type Base']) }, { app: ns, lib: [star(whole('far'), { reach: 'importers' })] });
    expect(resolve('app', 'ns.Base')).toEqual(resolved(symbol('far', 'Base')));
    expect(resolve('lib', 'Base')).toEqual(resolved(symbol('lib', 'Base')));
  });

  it('only children of a declaration are inside it, not its neighbours', () => {
    const resolve = names({ app: file('own'), lib: file('own', ['type A', 'type A.In', 'type B']) }, { app: [bind('A', symbol('lib', 'A'))] });
    expect(resolve('app', 'A.In')).toEqual(resolved(symbol('lib', 'A.In')));
    expect(resolve('app', 'A.B')).toBeNull();
  });
});

describe('names re-exported by a target file', () => {
  /** `p/app` sees the X of `p/near` without an import, so a search that falls through finds that one. */
  const near = { 'p/app': file('glob'), 'p/near': file('glob', ['type X']) };

  it('a file reached through an import offers its own imports to the next segment', () => {
    const resolve = names({ app: file('own'), pkg: file('own'), sub: file('own'), impl: file('own', ['type X']) }, {
      app: [bind('pkg', whole('pkg'))], pkg: [shown(bind('sub', whole('sub'))), shown(bind('pkg', whole('pkg'))), shown(bind('np', packageOf('numpy')))],
      sub: [shown(bind('X', symbol('impl', 'X')))],
    });
    expect(resolve('app', 'pkg.sub')).toEqual(resolved(whole('sub')));
    expect(resolve('app', 'pkg.sub.X')).toEqual(resolved(symbol('impl', 'X')));
    // A package that imports itself is entered twice for two segments; that is not a cycle.
    expect(resolve('app', 'pkg.pkg.sub.X')).toEqual(resolved(symbol('impl', 'X')));
    expect(resolve('app', 'pkg.np.ndarray')).toEqual(syntax(packageOf('numpy')));
    expect(resolve('app', 'pkg.Gone')).toBeNull();
  });

  it('a star target offers its named imports, and they win over its star imports', () => {
    const files = { app: file('own'), pkg: file('own'), impl: file('own', ['type X', 'type X.In']), far: file('own', ['type X']) };
    const resolve = names(files, { app: [star(whole('pkg'))], pkg: [shown(star(whole('far'))), shown(bind('X', symbol('impl', 'X')))] });
    expect(resolve('app', 'X')).toEqual(resolved(symbol('impl', 'X')));
    expect(resolve('app', 'X.In')).toEqual(resolved(symbol('impl', 'X.In')));
  });

  it('one thing offered twice is certain, two things are a guess', () => {
    const files = { app: file('own'), p: file('own'), q: file('own'), impl1: file('own', ['type X']), impl2: file('own', ['type X']) };
    const app = [star(whole('p')), star(whole('q'))];
    const p = [shown(bind('X', symbol('impl1', 'X')))];
    const q = [shown(bind('X', symbol('impl2', 'X')))];
    expect(names(files, { app, p, q: p })('app', 'X')).toEqual(resolved(symbol('impl1', 'X')));
    expect(names(files, { app, p, q })('app', 'X')).toEqual(heuristic(symbol('impl1', 'X')));
    expect(names(files, { app: [bind('p', whole('p'))], p: [...q, ...p] })('app', 'p.X')).toEqual(heuristic(symbol('impl2', 'X')));
  });

  it('the filter is asked about a re-exported declaration too', () => {
    const resolve = names({ app: file('own'), pkg: file('own'), impl: file('own', ['member X']) }, {
      app: [bind('pkg', whole('pkg'))], pkg: [shown(bind('X', symbol('impl', 'X')))],
    });
    expect(resolve('app', 'pkg.X')).toEqual(resolved(symbol('impl', 'X')));
    expect(resolve('app', 'pkg.X', { accept: (_path, def) => def.kind === 'type' })).toBeNull();
  });

  it('two files that re-export a name from each other do not have it', () => {
    const files = { app: file('own'), x: file('own'), y: file('own'), z: file('own', ['type N']) };
    const app = [bind('x', whole('x')), star(whole('x'))];
    const stars = { app, x: [shown(star(whole('y')))], y: [shown(star(whole('x')))] };
    const named = { app, x: [shown(bind('N', symbol('y', 'N')))], y: [shown(bind('N', symbol('x', 'N')))] };
    for (const bindings of [stars, named]) {
      expect(names(files, bindings)('app', 'x.N')).toBeNull();
      expect(names(files, bindings)('app', 'N')).toBeNull();
    }
    const open = names(files, { ...stars, y: [shown(star(whole('x'))), shown(bind('N', symbol('z', 'N')))] });
    expect(open('app', 'x.N')).toEqual(resolved(symbol('z', 'N')));
    expect(open('app', 'N')).toEqual(resolved(symbol('z', 'N')));
  });

  it('every file is entered once for a segment, however many star imports lead to it', () => {
    const paths = Array.from({ length: 40 }, (_, i) => `f${i}`);
    const all = paths.map((path) => shown(star(whole(path))));
    const files = Object.fromEntries(['app', ...paths].map((path) => [path, file('own')]));
    // Every file imports every other: walking each path separately would take 40 ** 8 steps.
    expect(names(files, Object.fromEntries(['app', ...paths].map((path) => [path, all])))('app', 'N')).toBeNull();
  });

  it('an import without a known target ends the search', () => {
    const files = { ...near, pkg: file('own'), mid: file('own'), far: file('own', ['type X']) };
    const app = [star(whole('pkg')), bind('pkg', whole('pkg'))];
    const through = (pkg: Binding[], mid: Binding[] = []) => names(files, { 'p/app': app, pkg: pkg.map(shown), mid: mid.map(shown) });
    // Neither the star imports of the same file nor the neighbours of the importing one replace it.
    for (const resolve of [through([bind('X', none), star(whole('far'))]), through([star(whole('mid'))], [bind('X', none), star(whole('far'))])]) {
      expect(resolve('p/app', 'X')).toBeNull();
      expect(resolve('p/app', 'pkg.X')).toBeNull();
    }
    expect(through([star(whole('mid'))], [star(whole('far'))])('p/app', 'pkg.X')).toEqual(resolved(symbol('far', 'X')));
    expect(through([star(whole('mid'))])('p/app', 'X')).toEqual(resolved(symbol('p/near', 'X')));
  });

  it('a star target that has the name wins over an equally near one that imports it from nowhere, as a guess', () => {
    const resolve = names({ ...near, pkg: file('own'), far: file('own', ['type X']) }, {
      'p/app': [star(whole('pkg')), star(whole('far'))], pkg: [shown(bind('X', none))],
    });
    expect(resolve('p/app', 'X')).toEqual(heuristic(symbol('far', 'X')));
  });

  describe('at most 8 imports of target files are followed for one name', () => {
    const files: Record<string, FileFacts> = { ...near, impl: file('own', ['type X']) };
    const named: Record<string, Placed[]> = { 'p/app': [bind('m', whole('f0'))] };
    const stars: Record<string, Placed[]> = { 'p/app': [bind('m', whole('f0')), star(whole('f0'))] };
    for (let i = 0; i <= 9; i++) {
      files[`f${i}`] = file('own', [`type T${i}`]);
      named[`f${i}`] = [shown(bind('m', whole(`f${i + 1}`)))];
      stars[`f${i}`] = [shown(star(whole(`f${i + 1}`)))];
    }
    const path = (hops: number, last: string): string => `m${'.m'.repeat(hops)}.${last}`;

    it('segment by segment', () => {
      const resolve = names(files, named);
      expect(resolve('p/app', path(8, 'T8'))).toEqual(resolved(symbol('f8', 'T8')));
      expect(resolve('p/app', path(9, 'T9'))).toBeNull();
    });

    it('through star imports', () => {
      const resolve = names(files, stars);
      expect(resolve('p/app', 'm.T8')).toEqual(resolved(symbol('f8', 'T8')));
      expect(resolve('p/app', 'm.T9')).toBeNull();
    });

    it('through both, counted together', () => {
      const ending = (at: number): Record<string, Placed[]> => ({ ...stars, [`f${at}`]: [shown(bind('X', symbol('impl', 'X'))), shown(bind('sub', whole('impl')))] });
      expect(names(files, ending(7))('p/app', 'X')).toEqual(resolved(symbol('impl', 'X')));
      expect(names(files, ending(7))('p/app', 'm.X')).toEqual(resolved(symbol('impl', 'X')));
      expect(names(files, ending(7))('p/app', 'm.sub.X')).toEqual(resolved(symbol('impl', 'X')));
      // The name is imported, only too far away: a neighbour must not stand in for it.
      expect(names(files, ending(8))('p/app', 'X')).toBeNull();
      expect(names(files, ending(8))('p/app', 'm.X')).toBeNull();
      expect(names(files, { ...named, f3: stars.f3!, f4: stars.f4! })('p/app', 'm.m.m.m.m.m.m.T8')).toEqual(resolved(symbol('f8', 'T8')));
      expect(names(files, { ...named, f3: stars.f3!, f4: stars.f4! })('p/app', 'm.m.m.m.m.m.m.m.T9')).toBeNull();
    });
  });
});

describe('many star imports', () => {
  const crowd = Array.from({ length: 30 }, (_, i) => `x/f${i}`);
  const files: Record<string, FileFacts> = { app: file('own', ['module N']), impl: file('own', ['type Impl', 'type Impl.In']) };
  for (const path of crowd) files[path] = file('own', ['type Own']);

  /** What `app` finds through star imports of two files and of all thirty: how many there are must make no difference. */
  function found(name: string, lib: FileFacts, more: { bound?: Placed[]; files?: Record<string, FileFacts>; within?: string } = {}): ResolvedName | null {
    const through = (paths: string[]) => {
      const resolve = names({ ...files, ...more.files, 'x/f17': lib }, { app: paths.map((path) => star(whole(path))), 'x/f17': more.bound ?? [] });
      return resolve('app', name, more.within === undefined ? {} : { within: more.within });
    };
    const few = through(['x/f3', 'x/f17']);
    expect(through(crowd)).toEqual(few);
    return few;
  }

  it('find a name in the one file that shows it, however it does', () => {
    expect(found('X', file('own', ['type X']))).toEqual(resolved(symbol('x/f17', 'X')));
    expect(found('X', file('own', ['type Local'], exported({ X: 'Local' })))).toEqual(resolved(symbol('x/f17', 'Local')));
    expect(found('X.In', file('own'), { bound: [shown(bind('X', symbol('impl', 'Impl')))] })).toEqual(resolved(symbol('impl', 'Impl.In')));
    expect(found('x.y.Impl', file('own'), { bound: [shown(bind('x.y', whole('impl')))] })).toEqual(resolved(symbol('impl', 'Impl')));
    expect(found('X', file('own', ['module N', 'type N.X']), { within: 'N' })).toEqual(resolved(symbol('x/f17', 'N.X')));
  });

  it('do not take a class for a part of the namespace that has its name', () => {
    expect(found('X', file('own', ['class N', 'type N.X']), { within: 'N' })).toBeNull();
  });

  it('do not pass over a file that has the name from nowhere known', () => {
    const bound = [shown(bind('X', none))];
    expect(found('X', file('own'), { bound })).toBeNull();
    expect(found('X', file('own'), { bound, files: { 'x/f3': file('own', ['type X']) } })).toEqual(heuristic(symbol('x/f3', 'X')));
  });

  it('give the same answer whatever the order of the files, also when two of them lead into one file', () => {
    const own = { ...files, impl: file('own', ['type A', 'type B']) };
    const bindings = {
      app: crowd.map((path) => star(whole(path))), 'x/f3': [shown(bind('X', symbol('impl', 'B')))], 'x/f17': [shown(bind('X', symbol('impl', 'A')))],
    };
    for (const inOrder of orders) {
      const resolve = names(Object.fromEntries(inOrder(Object.entries(own))), bindings);
      expect(resolve('app', 'X')).toEqual(heuristic(symbol('impl', 'A')));
    }
  });

  it('are asked level by level, too', () => {
    const passes = (path: string) => [path, [shown(star(whole(path.replace('x/', 'y/'))))]] as const;
    const behind = Object.fromEntries(crowd.map((path, i) => [path.replace('x/', 'y/'), file('own', i === 5 ? ['type X', 'type Own'] : [])]));
    const resolve = names({ ...files, ...behind }, { app: crowd.map((path) => star(whole(path))), ...Object.fromEntries(crowd.map(passes)) });
    expect(resolve('app', 'X')).toEqual(resolved(symbol('y/f5', 'X')));
    expect(resolve('app', 'Own')).toEqual(heuristic(symbol('x/f0', 'Own')));
    expect(resolve('app', 'Gone')).toBeNull();
  });

  it('of one file say nothing about another, although both import the same', () => {
    const lists = { a: [star(whole('x/f1'))], b: [star(whole('x/f1'))], c: [star(whole('impl'))], d: [star(whole('impl'), { prov: 'heuristic' as const })] };
    const resolve = names({ ...files, a: file('own'), b: file('own'), c: file('own'), d: file('own') }, lists);
    for (const path of ['a', 'b', 'a']) expect(resolve(path, 'Own')).toEqual(resolved(symbol('x/f1', 'Own')));
    for (const path of ['a', 'b']) expect(resolve(path, 'Impl')).toBeNull();
    expect(resolve('c', 'Impl')).toEqual(resolved(symbol('impl', 'Impl')));
    expect(resolve('d', 'Impl')).toEqual(heuristic(symbol('impl', 'Impl')));
    expect(resolve('c', 'Own')).toBeNull();
  });
});

describe('directories and modules as targets', () => {
  const files = (lang: string) => ({
    'app/a': file(lang), 'lib/x': file('own', ['type Top']), 'lib/sub/y': file(lang, ['type Deep']), 'lib/sub/z': file(lang, ['type Side', 'type Side.In']),
  });

  it('a directory offers the declarations of its own files, and of deeper ones to a language in which a module is one scope', () => {
    for (const lang of ['own', 'pack', 'pkg', 'glob', 'mod']) {
      // Two modules, so that no scope reaches from app to lib.
      const modules = [module('app', 'app'), module('lib', 'lib')];
      const beside = { 'library/x': file(lang, ['type Beside']), 'app/a': file(lang, [], { pkg: 'app' }) };
      const resolve = names({ ...files(lang), ...beside }, { 'app/a': [bind('lib', folder('lib'))] }, modules);
      expect(resolve('app/a', 'lib.Beside'), lang).toBeNull();
      expect(resolve('app/a', 'lib.Top'), lang).toEqual(resolved(symbol('lib/x', 'Top')));
      expect(resolve('app/a', 'lib.Side.In'), lang).toEqual(lang === 'mod' ? resolved(symbol('lib/sub/z', 'Side.In')) : null);
    }
  });

  it('a module of the repository offers the declarations of its files in the asking language', () => {
    const modules = [module('app', 'app'), module('core', 'lib'), module('inner', 'lib/inner')];
    const repo = { ...files('mod'), 'lib/inner/w': file('mod', ['type Inner']) };
    const resolve = names(repo, { 'app/a': [bind('Core', packageOf('core', 'npm')), star(packageOf('core', 'npm'))] }, modules);
    for (const prefix of ['Core.', '']) {
      expect(resolve('app/a', `${prefix}Deep`)).toEqual(resolved(symbol('lib/sub/y', 'Deep')));
      expect(resolve('app/a', `${prefix}Side.In`)).toEqual(resolved(symbol('lib/sub/z', 'Side.In')));
      expect(resolve('app/a', `${prefix}Top`)).toBeNull();
      expect(resolve('app/a', `${prefix}Inner`)).toBeNull();
    }
    expect(resolve('app/a', 'Core')).toEqual(resolved(packageOf('core', 'npm')));
  });

  it('the names of a directory that stands in for a module are guesses, whatever the import claims', () => {
    const modules = [module('app', 'app', 'folder'), module('Core', 'lib', 'folder')];
    const resolve = names(files('mod'), { 'app/a': [bind('Core', packageOf('Core', 'folder')), star(packageOf('Core', 'folder'))] }, modules);
    expect(resolve('app/a', 'Core')).toEqual(resolved(packageOf('Core', 'folder')));
    for (const prefix of ['Core.', '']) expect(resolve('app/a', `${prefix}Side.In`)).toEqual(heuristic(symbol('lib/sub/z', 'Side.In')));
  });

  it('only to a language in which a module is one scope', () => {
    const modules = [module('app', 'app', 'gradle'), module('core', 'lib', 'gradle')];
    for (const lang of ['own', 'pack', 'pkg', 'glob']) {
      const resolve = names(files(lang), { 'app/a': [bind('Core', packageOf('core', 'gradle'))] }, modules);
      expect(resolve('app/a', 'Core'), lang).toEqual(resolved(packageOf('core', 'gradle')));
      expect(resolve('app/a', 'Core.Deep'), lang).toBeNull();
    }
    const family = registryOf(language('scoped', 'module', { resolver: 'x', ecosystem: 'gradle' }), language('plain', 'file', { resolver: 'x', ecosystem: 'gradle' }));
    const lib = file('scoped', ['type Deep']);
    for (const [lang, found] of [['scoped', resolved(symbol('lib/x', 'Deep'))], ['plain', null]] as const) {
      const resolve = names({ 'app/a': file(lang), 'lib/x': lib }, { 'app/a': [bind('Core', packageOf('core', 'gradle'))] }, modules, family);
      expect(resolve('app/a', 'Core.Deep'), lang).toEqual(found);
    }
  });

  it('a module is one of the repository only under its name and its ecosystem', () => {
    const modules = [module('app', 'app'), module('core', 'lib')];
    for (const to of [packageOf('core'), packageOf('core', 'go'), packageOf('other', 'npm')]) {
      expect(names(files('mod'), { 'app/a': [bind('Core', to)] }, modules)('app/a', 'Core.Deep')).toEqual(syntax(to));
    }
  });

  it('of several modules with one name the nearest is asked, as a guess', () => {
    const modules: ModuleFact[] = [module('core', 'x/core'), { ...module('core', 'y/core'), name: 'core+npm' }, module('p', 'x/app'), module('q', 'y/app')];
    const core = file('mod', ['type T']);
    const uses = [bind('Core', packageOf('core', 'npm'))];
    const resolve = names({ 'x/app/a': file('mod'), 'y/app/b': file('mod'), 'x/core/t': core, 'y/core/t': core }, { 'x/app/a': uses, 'y/app/b': uses }, modules);
    expect(resolve('x/app/a', 'Core.T')).toEqual(heuristic(symbol('x/core/t', 'T')));
    expect(resolve('y/app/b', 'Core.T')).toEqual(heuristic(symbol('y/core/t', 'T')));
    for (const list of [modules, [...modules].reverse()]) {
      const far = names({ 'z/a': file('mod'), 'x/core/t': core, 'y/core/t': core }, { 'z/a': uses }, list);
      expect(far('z/a', 'Core.T')).toEqual(heuristic(symbol('x/core/t', 'T')));
    }
  });

  it('a module that was renamed because its name was taken is still found under its own name', () => {
    const modules: ModuleFact[] = [module('core', 'go', 'go'), { ...module('core', 'lib'), name: 'core+npm' }, module('app', 'app')];
    const resolve = names(files('mod'), { 'app/a': [bind('Core', packageOf('core', 'npm'))] }, modules);
    expect(resolve('app/a', 'Core.Deep')).toEqual(resolved(symbol('lib/sub/y', 'Deep')));
  });
});

describe('a name that was not found in the place that should have it', () => {
  const files = { 'p/a': file('glob'), 'p/b': file('glob', ['type X', 'type X.In']), lib: file('own', ['type In', 'type Y', 'type Y.In']) };
  const lost = bind('X', whole('lib'), { partial: true });

  it('leads to that place, as a guess', () => {
    expect(names(files, { 'p/a': [lost] })('p/a', 'X')).toEqual(heuristic(whole('lib')));
    expect(names(files, { 'p/a': [{ ...lost, prov: 'resolved' }] })('p/a', 'X')).toEqual(heuristic(whole('lib')));
  });

  it('ends a longer name there: the rest is not looked up inside', () => {
    const resolve = names(files, { 'p/a': [lost, bind('Whole', whole('lib')), bind('Z', symbol('lib', 'Y'), { partial: true })] });
    expect(resolve('p/a', 'X.In')).toEqual(heuristic(whole('lib')));
    expect(resolve('p/a', 'X.Gone.Far')).toEqual(heuristic(whole('lib')));
    expect(resolve('p/a', 'Whole.In')).toEqual(resolved(symbol('lib', 'In')));
    expect(resolve('p/a', 'Z.In')).toEqual(heuristic(symbol('lib', 'Y')));
  });

  it('ends it also when another file re-exports the name', () => {
    const through = { 'p/a': [bind('ns', whole('mid')), star(whole('mid'))], mid: [shown(lost)] };
    const resolve = names({ ...files, mid: file('own') }, through);
    expect(resolve('p/a', 'ns.X.In')).toEqual(heuristic(whole('lib')));
    expect(resolve('p/a', 'X.In')).toEqual(heuristic(whole('lib')));
  });

  it('gives way to a rival in the same file that leads to a declaration', () => {
    const resolve = names(files, { 'p/a': [lost, bind('X', symbol('lib', 'Y'))] });
    expect(resolve('p/a', 'X')).toEqual(heuristic(symbol('lib', 'Y')));
    expect(resolve('p/a', 'X.In')).toEqual(heuristic(symbol('lib', 'Y.In')));
  });

  it('gives way to a later import of the name whose target exists, whatever that is: at run time the import of the lost name fails', () => {
    for (const other of [whole('p/b'), packageOf('x'), symbol('lib', 'Y')]) {
      expect(names(files, { 'p/a': [lost, bind('X', other)] })('p/a', 'X')).toEqual(heuristic(other));
    }
  });

  it('is the answer when the other imports of the name lead nowhere, and of two such places the first', () => {
    expect(names(files, { 'p/a': [bind('X', none), lost] })('p/a', 'X')).toEqual(heuristic(whole('lib')));
    expect(names(files, { 'p/a': [lost, bind('X', whole('p/b'), { partial: true })] })('p/a', 'X')).toEqual(heuristic(whole('lib')));
  });
});

describe('several candidates in one place', () => {
  it('equal targets are one', () => {
    const files = { a: file('own'), b: file('own', ['type X']), 'd/c': file('own', ['type X']) };
    const toB = bind('X', symbol('b', 'X'));
    expect(names(files, { a: [toB, { ...toB }] })('a', 'X')).toEqual(resolved(symbol('b', 'X')));
    expect(names(files, { a: [star(whole('d/c')), star(folder('d'))] })('a', 'X')).toEqual(resolved(symbol('d/c', 'X')));
    const [npm, python] = [bind('X', packageOf('x', 'npm')), bind('X', packageOf('x', 'python'))];
    expect(names(files, { a: [npm, npm] })('a', 'X')).toEqual(syntax(packageOf('x', 'npm')));
    expect(names(files, { a: [npm, python] })('a', 'X')).toEqual(heuristic(packageOf('x', 'npm')));
  });

  it('a candidate that was chosen from several stays a guess, also when another way leads to it alone', () => {
    const files = { app: file('own'), 'd/f': file('own', ['type X']), 'd/g': file('own', ['type X']) };
    expect(names(files, { app: [star(whole('d/f')), star(folder('d'))] })('app', 'X')).toEqual(heuristic(symbol('d/f', 'X')));
    const f = file('glob', ['module N', 'type N.X', 'member N+aaaa']);
    expect(names({ app: file('glob'), f, g: file('glob', ['module N', 'type N.X']) })('app', 'N.X')).toEqual(heuristic(symbol('f', 'N.X')));
    expect(names({ app: file('glob'), f })('app', 'N.X')).toEqual(resolved(symbol('f', 'N.X')));
  });

  it('of the declarations in one container the one without a suffix is the answer, and it is certain', () => {
    const decls = ['type A', 'member A.f+aaaa', 'member A.f', 'type T+bbbb', 'type T'];
    const files = { 'p/a': file('pack', decls), 'p/b': file('pack', ['type User']), c: file('pack') };
    const resolve = names(files, { c: [star(whole('p/a')), bind('m', whole('p/a'))] });
    expect(resolve('p/a', 'T')).toEqual(resolved(symbol('p/a', 'T')));
    expect(resolve('p/a', 'f', { within: 'A' })).toEqual(resolved(symbol('p/a', 'A.f')));
    expect(resolve('p/a', 'A.f')).toEqual(resolved(symbol('p/a', 'A.f')));
    expect(resolve('p/b', 'T')).toEqual(resolved(symbol('p/a', 'T')));
    expect(resolve('c', 'T')).toEqual(resolved(symbol('p/a', 'T')));
    expect(resolve('c', 'm.T')).toEqual(resolved(symbol('p/a', 'T')));
  });

  it('when all have a suffix, the first in the text is a guess', () => {
    const resolve = names({ a: file('own', ['type A', 'member A.f+bbbb', 'member A.f+aaaa', 'type T+bbbb', 'type T+aaaa']) });
    expect(resolve('a', 'T')).toEqual(heuristic(symbol('a', 'T+bbbb')));
    expect(resolve('a', 'A.f')).toEqual(heuristic(symbol('a', 'A.f+bbbb')));
  });

  it('a suffix above the last segment makes no difference', () => {
    const resolve = names({ a: file('own', ['type A+aaaa', 'member A+aaaa.f+bbbb', 'member A+aaaa.f']) });
    expect(resolve('a', 'f', { within: 'A+aaaa' })).toEqual(resolved(symbol('a', 'A+aaaa.f')));
  });

  it('of several imports of one name the first in the text whose target exists wins, as a guess: a declaration, a file or a package', () => {
    const files = { a: file('own'), b: file('own', ['type X']), c: file('own', ['type X', 'type X.In']) };
    const [toB, toC] = [bind('X', symbol('b', 'X')), bind('X', symbol('c', 'X'))];
    expect(names(files, { a: [toC, toB] })('a', 'X')).toEqual(heuristic(symbol('c', 'X')));
    for (const other of [whole('b'), packageOf('x')]) {
      expect(names(files, { a: [bind('X', other), toC, toB] })('a', 'X')).toEqual(heuristic(other));
      expect(names(files, { a: [toB, bind('X', other)] })('a', 'X')).toEqual(heuristic(symbol('b', 'X')));
    }
    expect(names(files, { a: [bind('X', none), toC, toB] })('a', 'X')).toEqual(heuristic(symbol('c', 'X')));
  });

  it('the declaration that asks is no rival of the imports of its name: they are imports alone', () => {
    const files = { a: file('own', ['type X']), b: file('own', ['type X']) };
    const resolve = names(files, { a: [bind('X', packageOf('x')), bind('X', symbol('b', 'X'))] });
    expect(resolve('a', 'X', { self: 'X' })).toEqual(heuristic(packageOf('x')));
    // For every other reference the declaration is a rival, and then the first that leads to a declaration is taken.
    expect(resolve('a', 'X')).toEqual(heuristic(symbol('b', 'X')));
  });

  it('of several imports the first that holds the rest of the name wins; a package holds whatever follows', () => {
    const files = { a: file('own'), b: file('own', ['type X']), c: file('own', ['type X', 'type X.In']) };
    const [toB, toC] = [bind('X', symbol('b', 'X')), bind('X', symbol('c', 'X'))];
    expect(names(files, { a: [toB, toC] })('a', 'X.In')).toEqual(heuristic(symbol('c', 'X.In')));
    expect(names(files, { a: [bind('X', packageOf('x')), toC] })('a', 'X.In')).toEqual(heuristic(packageOf('x')));
  });

  it('when none of them leads to a declaration, the first wins, as a guess', () => {
    const files = { a: file('own'), b: file('own'), 'd/c': file('own') };
    const first = (...targets: Placed['to'][]) => names(files, { a: targets.map((to) => bind('X', to)) })('a', 'X');
    expect(first(whole('b'), folder('d'))).toEqual(heuristic(whole('b')));
    expect(first(packageOf('fast'), packageOf('slow'))).toEqual(heuristic(packageOf('fast')));
  });

  it('an import from an unknown place is no answer while it has a rival', () => {
    const files = { a: file('own', ['type D']), b: file('own') };
    for (const bound of [[bind('X', none), bind('X', whole('b'))], [bind('X', whole('b')), bind('X', none)]]) {
      expect(names(files, { a: bound })('a', 'X')).toEqual(heuristic(whole('b')));
    }
    expect(names(files, { a: [bind('D', none)] })('a', 'D')).toEqual(heuristic(symbol('a', 'D')));
  });

  it('the text decides by line, not by the order of the list', () => {
    const files = { a: file('own'), b: file('own', ['type X']), c: file('own', ['type X']) };
    const resolve = names(files, { a: [{ ...bind('X', symbol('b', 'X')), line: 7 }, { ...bind('X', symbol('c', 'X')), line: 2 }] });
    expect(resolve('a', 'X')).toEqual(heuristic(symbol('c', 'X')));
  });

  it('of several files the one that shares most directories with the asking file wins, then the first by path; both are guesses', () => {
    const resolve = names({
      'src/ui/a': file('mod'),
      'lib/n': file('mod', ['type N', 'type M']),
      'src/uix/n': file('mod', ['type N']),
      'src/ui/deep/n': file('mod', ['type N']),
      'app/n': file('mod', ['type M']),
    });
    expect(resolve('src/ui/a', 'N')).toEqual(heuristic(symbol('src/ui/deep/n', 'N')));
    expect(resolve('src/ui/a', 'M')).toEqual(heuristic(symbol('app/n', 'M')));
  });

  it('that path is the one of what was found, whatever that is and whichever file led to it', () => {
    const files = { a: file('own'), p: file('own'), q: file('own'), 'n/a': file('own', ['type X']), 'n/b': file('own') };
    const resolve = names(files, { a: [star(whole('p')), star(whole('q'))], p: [shown(bind('X', whole('n/b')))], q: [shown(bind('X', symbol('n/a', 'X')))] });
    expect(resolve('a', 'X')).toEqual(heuristic(symbol('n/a', 'X')));
  });

  it('the same choice is made among star imports and among the files of a directory', () => {
    const files = { 'src/ui/a': file('own'), 'lib/n': file('own', ['type N', 'type M']), 'src/x/n': file('own', ['type N']), 'lib/m': file('own', ['type M']) };
    const resolve = names(files, { 'src/ui/a': [star(whole('lib/n')), star(whole('src/x/n')), bind('lib', folder('lib'))] });
    expect(resolve('src/ui/a', 'N')).toEqual(heuristic(symbol('src/x/n', 'N')));
    expect(resolve('src/ui/a', 'lib.M')).toEqual(heuristic(symbol('lib/m', 'M')));
  });
});

describe('certainty', () => {
  const files = { a: file('own'), b: file('own', ['type X', 'type X.In', 'member f+aaaa', 'member f+bbbb']) };

  it('is never higher than what an import on the way claims', () => {
    for (const [prov, answer] of [['resolved', resolved], ['syntax', syntax], ['heuristic', heuristic]] as const) {
      const direct = names(files, { a: [bind('X', symbol('b', 'X'), { prov }), bind('m', whole('b'), { prov })] });
      expect(direct('a', 'X')).toEqual(answer(symbol('b', 'X')));
      expect(direct('a', 'X.In')).toEqual(answer(symbol('b', 'X.In')));
      expect(direct('a', 'm.X.In')).toEqual(answer(symbol('b', 'X.In')));
      expect(names(files, { a: [star(whole('b'), { prov })] })('a', 'X')).toEqual(answer(symbol('b', 'X')));
      const through = names({ ...files, mid: file('own') }, {
        a: [bind('m', whole('mid')), star(whole('mid'))], mid: [shown(bind('Y', symbol('b', 'X'), { prov })), shown(star(whole('b'), { prov }))],
      });
      expect(through('a', 'm.Y.In')).toEqual(answer(symbol('b', 'X.In')));
      expect(through('a', 'X')).toEqual(answer(symbol('b', 'X')));
    }
  });

  it('is the weakest along the way', () => {
    const chain = (first: 'syntax' | 'heuristic', second: 'syntax' | 'heuristic') =>
      names({ ...files, mid: file('own') }, { a: [bind('m', whole('mid'), { prov: first })], mid: [shown(bind('X', symbol('b', 'X'), { prov: second }))] })('a', 'm.X');
    expect(chain('syntax', 'syntax')).toEqual(syntax(symbol('b', 'X')));
    expect(chain('syntax', 'heuristic')).toEqual(heuristic(symbol('b', 'X')));
    expect(chain('heuristic', 'syntax')).toEqual(heuristic(symbol('b', 'X')));
    expect(names(files, { a: [bind('m', whole('b'), { prov: 'syntax' })] })('a', 'm.f')).toEqual(heuristic(symbol('b', 'f+aaaa')));
  });

  it('is the weakest along a way of star imports too, and of two imports of one file the surer one counts', () => {
    const chain = (first: 'resolved' | 'syntax' | 'heuristic', second: 'resolved' | 'syntax' | 'heuristic') =>
      names({ ...files, mid: file('own') }, { a: [star(whole('mid'), { prov: first })], mid: [shown(star(whole('b'), { prov: second }))] })('a', 'X');
    expect(chain('resolved', 'resolved')).toEqual(resolved(symbol('b', 'X')));
    expect(chain('heuristic', 'syntax')).toEqual(heuristic(symbol('b', 'X')));
    expect(chain('syntax', 'resolved')).toEqual(syntax(symbol('b', 'X')));
    expect(chain('resolved', 'heuristic')).toEqual(heuristic(symbol('b', 'X')));
    const twice = [star(whole('b'), { prov: 'heuristic' }), star(whole('b'))];
    for (const a of [twice, [...twice].reverse()]) expect(names(files, { a })('a', 'X')).toEqual(resolved(symbol('b', 'X')));
  });

  it('of an external package is syntax, or less when the import claims less', () => {
    const resolve = names(files, { a: [bind('np', packageOf('numpy')), bind('guess', packageOf('numpy'), { prov: 'heuristic' })] });
    expect(resolve('a', 'np')).toEqual(syntax(packageOf('numpy')));
    expect(resolve('a', 'guess.ndarray')).toEqual(heuristic(packageOf('numpy')));
  });

  it('of a module of the repository is that of any other target', () => {
    const resolve = names(files, { a: [bind('core', packageOf('core', 'npm'))] }, [module('core', '')]);
    expect(resolve('a', 'core')).toEqual(resolved(packageOf('core', 'npm')));
  });
});

describe('answers do not depend on the order', () => {
  const files = {
    'a/x': file('mod'), 'a/y': file('mod', ['type T', 'namespace N', 'type N.Only']), 'a/z': file('mod', ['type T', 'namespace N', 'type N.Both']),
    'b/y': file('mod', ['type T', 'type Far']), 'b/z': file('mod', ['type N', 'type N.Both', 'type Far']),
    'd/2': file('own', ['type S']), 'd/1': file('own', ['type S']), 'd/sub/3': file('own', ['type S']),
  };
  const bindings: Record<string, Placed[]> = {
    'a/x': [star(folder('d')), bind('p', whole('d/1')), bind('q', whole('d/2'))],
    'd/1': [shown(star(whole('b/y'))), shown(star(whole('b/z')))],
    'd/2': [shown(star(whole('b/z'))), shown(star(whole('b/y')))],
  };
  const modules = [module('a', 'a'), module('b', 'b'), module('all', ''), module('d', 'd', 'folder')];
  const reordered = <T>(record: Record<string, T>, order: (typeof orders)[number]): Record<string, T> => Object.fromEntries(order(Object.entries(record)));

  it.each(orders.map((order, i) => [i, order] as const))('of files, of modules and of the imports of different files: order %i', (_i, order) => {
    const resolve = names(reordered(files, order), reordered(bindings, order), order(modules));
    expect(resolve('a/x', 'T')).toEqual(heuristic(symbol('a/y', 'T')));
    expect(resolve('a/x', 'N')).toEqual(heuristic(symbol('a/y', 'N')));
    expect(resolve('a/x', 'N.Only')).toEqual(resolved(symbol('a/y', 'N.Only')));
    expect(resolve('a/x', 'N.Both')).toEqual(resolved(symbol('a/z', 'N.Both')));
    expect(resolve('a/x', 'S')).toEqual(heuristic(symbol('d/1', 'S')));
    expect(resolve('a/x', 'p.Far')).toEqual(heuristic(symbol('b/y', 'Far')));
    expect(resolve('a/x', 'q.Far')).toEqual(heuristic(symbol('b/y', 'Far')));
    expect(resolve('b/y', 'N.Both')).toEqual(resolved(symbol('b/z', 'N.Both')));
  });
});
