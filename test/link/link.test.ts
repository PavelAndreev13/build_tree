import { describe, expect, it } from 'vitest';
import { linkRepo } from '../../src/core/link/link.ts';
import { DefFlag, EdgeFlag } from '../../src/core/types.ts';
import type {
  BaseFact, Binding, DefFact, DefKind, EdgeKind, EdgeRecord, FileFacts, GraphSnapshot, ImportFact, ImportResolver, LinkedImport, LinkedTarget, ModuleFact,
  RefFact, RepoView, Target,
} from '../../src/core/types.ts';
import { bind, fake, folder, imp, language, none, orders, packageOf, registryOf, repoOf, shown, star, symbol, whole } from './facts.ts';

const registry = registryOf(
  language('own', 'file', { resolver: 'fake' }), language('pack', 'dir', { resolver: 'fake' }), language('glob', 'global', { resolver: 'fake' }),
  language('loose', 'file', { resolver: 'fake', looseNames: true }),
  language('mod', 'module', { ecosystem: 'npm' }), language('bare', 'dir'), language('stray', 'dir', { resolver: 'no-such-resolver' }),
  language('orphan', 'file', { resolver: 'no-such-resolver' }), language('proto', 'file', { resolver: 'constructor' }),
  language('python', 'file', { resolver: 'python' }),
);

function def(kind: DefKind, sym: string, extra: Partial<DefFact> = {}): DefFact {
  return { kind, tag: '', sym, name: sym.slice(sym.lastIndexOf('.') + 1).replace(/\+.*/, ''), parent: -1, l0: 1, l1: 1, sig: '', flags: 0, ...extra };
}
const base = (name: string, line = 1, rel: BaseFact['rel'] = 'inherits'): BaseFact => ({ name, rel, line });
const ref = (name: string, from: number, line = 1, qual?: string): RefFact => ({ name, from, line, ...(qual === undefined ? {} : { qual }) });
const file = (lang: string, extra: Partial<FileFacts> = {}): FileFacts => ({
  v: 1, lang, loc: 1, errors: 0, defs: [], imports: [], exports: [], refs: [], ...extra,
});
const module = (name: string, root: string, extra: Partial<ModuleFact> = {}): ModuleFact => ({
  name, root, eco: 'npm', manifest: root === '' ? 'package.json' : `${root}/package.json`, deps: [], ...extra,
});

const to = (target: Target, extra: Partial<LinkedTarget> = {}): LinkedTarget => ({ to: target, prov: 'resolved', ...extra });

const edgesOf = (graph: GraphSnapshot, kind: EdgeKind): EdgeRecord[] => graph.edges.filter((edge) => edge.kind === kind);
const node = (graph: GraphSnapshot, addr: string) => graph.nodes.find((n) => n.addr === addr);
const edge = (kind: EdgeKind, src: string, dst: string | null, extra: Partial<EdgeRecord> = {}): EdgeRecord => ({
  src, dst, kind, prov: 'resolved', file: src.split('::')[0]!, line: 1, flags: 0, detail: '', ...extra,
});

describe('nodes', () => {
  it('an empty repository is its root', () => {
    expect(linkRepo(repoOf({}), registry, {})).toEqual({
      nodes: [{ addr: '.', parent: null, kind: 'repo', tag: '', name: '.', sig: '', doc: '', docFile: null, docLine: null, l0: null, l1: null, loc: null, parts: null }],
      edges: [],
      modules: [],
    });
  });

  it('directories and files, with encoded addresses and plain names', () => {
    const graph = linkRepo(repoOf({ '@app/my file.x': file('own', { loc: 7 }), 'README': file('', { loc: 3 }) }), registry, {});
    const empty = { sig: '', doc: '', docFile: null, docLine: null, l0: null, l1: null, loc: null, parts: null };
    expect(graph.nodes.filter((n) => n.kind !== 'repo')).toEqual([
      { ...empty, addr: '%40app', parent: '.', kind: 'dir', tag: '', name: '@app' },
      { ...empty, addr: '%40app/my%20file.x', parent: '%40app', kind: 'file', tag: 'own', name: 'my file.x', loc: 7 },
      { ...empty, addr: 'README', parent: '.', kind: 'file', tag: '', name: 'README', loc: 3 },
    ]);
  });

  it('declarations under their parent declaration or under the file', () => {
    const parts = [{ l0: 5, l1: 6, sig: 'f(x)' }];
    const graph = linkRepo(repoOf({
      'd/a': file('own', { defs: [def('type', 'A', { tag: 'class', l0: 2, l1: 9, sig: 'class A', doc: 'An A.' }), def('member', 'A.f', { tag: 'method', parent: 0, l0: 3, l1: 4, sig: 'f()', parts })] }),
    }), registry, {});
    expect(node(graph, 'd/a::A')).toEqual({
      addr: 'd/a::A', parent: 'd/a', kind: 'type', tag: 'class', name: 'A', sig: 'class A', doc: 'An A.', docFile: null, docLine: null, l0: 2, l1: 9, loc: null, parts: null,
    });
    expect(node(graph, 'd/a::A.f')).toEqual({
      addr: 'd/a::A.f', parent: 'd/a::A', kind: 'member', tag: 'method', name: 'f', sig: 'f()', doc: '', docFile: null, docLine: null, l0: 3, l1: 4, loc: null, parts,
    });
  });

  it('modules of the repository under the root, tagged with their ecosystem', () => {
    const modules = [module('@s/core', 'core'), module('app', '', { eco: 'python' })];
    const graph = linkRepo(repoOf({ 'core/package.json': file(''), 'package.json': file('') }, modules), registry, {});
    expect(node(graph, '@@s/core')).toMatchObject({ parent: '.', kind: 'module', tag: 'npm', name: '@s/core' });
    expect(node(graph, '@app')).toMatchObject({ parent: '.', kind: 'module', tag: 'python', name: 'app' });
    expect(graph.modules).toEqual(modules);
  });

  it('directories that stand in for modules are modules too, declared by no manifest', () => {
    const modules = [module('src', 'src', { eco: 'folder', manifest: '' }), module('tools', 'tools', { eco: 'folder', manifest: '' })];
    const graph = linkRepo(repoOf({ 'src/a': file('mod'), 'tools/b': file('mod') }, modules), registry, {});
    expect(node(graph, '@src')).toMatchObject({ parent: '.', kind: 'module', tag: 'folder', name: 'src' });
    expect(node(graph, 'src')).toMatchObject({ kind: 'dir' });
    expect(graph.modules).toEqual(modules);
    expect(graph.edges).toEqual([]);
  });

  it('two modules of one name share one node and one record', () => {
    const modules = [module('app', 'b', { deps: ['x'] }), module('app', 'a', { eco: 'python', deps: ['y'] })];
    const graph = linkRepo(repoOf({ 'a/package.json': file(''), 'b/package.json': file('') }, modules), registry, {});
    expect(graph.modules).toEqual([modules[1]]);
    expect(node(graph, '@app')).toMatchObject({ tag: 'python' });
    expect(edgesOf(graph, 'depends').map((e) => e.dst)).toEqual(['@x', '@y']);
  });

  it('an external package only when an edge points at it', () => {
    const repo = repoOf({ a: file('own', { imports: [imp('used'), imp('bound')] }) });
    const graph = linkRepo(repo, registry, fake({ used: { targets: [to(packageOf('used'))] }, bound: { bindings: [bind('x', packageOf('bound'))] } }));
    expect(node(graph, '@used')).toEqual({
      addr: '@used', parent: '.', kind: 'external', tag: '', name: 'used', sig: '', doc: '', docFile: null, docLine: null, l0: null, l1: null, loc: null, parts: null,
    });
    expect(node(graph, '@bound')).toBeUndefined();
  });
});

describe('imports', () => {
  const link = (targets: LinkedTarget[], fact: Partial<ImportFact> = {}) => {
    const repo = repoOf({
      'd/a': file('own', { defs: [def('type', 'Own')], imports: [imp('spec', fact)] }),
      'd/b': file('own', { defs: [def('type', 'B')] }),
    }, [module('core', '')]);
    const graph = linkRepo(repo, registry, fake({ spec: { targets } }));
    return edgesOf(graph, 'imports');
  };

  it('one edge per target, whatever the target is', () => {
    const targets: Target[] = [symbol('d/b', 'B'), whole('d/b'), { t: 'dir', path: 'd' }, { t: 'dir', path: '' }, packageOf('core', 'npm'), packageOf('n/x')];
    expect(link(targets.map((target) => to(target)), { line: 4 })).toEqual(
      ['.', '@core', '@n/x', 'd', 'd/b', 'd/b::B'].map((dst) => edge('imports', 'd/a', dst, { line: 4 })),
    );
  });

  it('keeps provenance and detail of the target and joins its flags with those of the import', () => {
    expect(link([to(packageOf('p'), { prov: 'syntax', flags: EdgeFlag.typeOnly, detail: 'p/sub' })], { flags: EdgeFlag.lazy })).toEqual([
      edge('imports', 'd/a', '@p', { prov: 'syntax', flags: EdgeFlag.typeOnly | EdgeFlag.lazy, detail: 'p/sub' }),
    ]);
  });

  it('a name that is missing in the file it should come from: the edge leads to the file and tells the name', () => {
    expect(link([to(whole('d/b'), { detail: 'Gone' })])).toEqual([edge('imports', 'd/a', 'd/b', { detail: 'Gone' })]);
  });

  it('an unresolved target keeps the specifier, or what the resolver says was not found', () => {
    expect(link([to(none, { prov: 'syntax' })])).toEqual([edge('imports', 'd/a', null, { prov: 'syntax', detail: 'spec' })]);
    expect(link([to(none, { prov: 'syntax', detail: './x' })])).toEqual([edge('imports', 'd/a', null, { prov: 'syntax', detail: './x' })]);
  });

  it('a symbol that does not exist becomes its file', () => {
    expect(link([to(symbol('d/b', 'Gone'))])).toEqual([edge('imports', 'd/a', 'd/b')]);
  });

  it('a file, directory or module that cannot exist becomes an unresolved target', () => {
    const missing = [edge('imports', 'd/a', null, { prov: 'syntax', detail: 'spec' })];
    expect(link([to(whole('gone'))])).toEqual(missing);
    expect(link([to(symbol('gone', 'X'))])).toEqual(missing);
    expect(link([to({ t: 'dir', path: 'gone' })])).toEqual(missing);
    expect(link([to(whole('../out'))])).toEqual(missing);
    expect(link([to(packageOf(''))])).toEqual(missing);
    expect(link([to(packageOf('\ud800'))])).toEqual(missing);
  });

  it('drops an edge from a file to itself, also after the fallback from a missing symbol', () => {
    expect(link([to(whole('d/a')), to(symbol('d/a', 'Gone'))])).toEqual([]);
    expect(link([to(symbol('d/a', 'Own'))])).toEqual([edge('imports', 'd/a', 'd/a::Own')]);
  });

  it('drops exact repeats; of two that differ only in provenance keeps the certain one', () => {
    expect(link([to(whole('d/b')), to(whole('d/b'))])).toHaveLength(1);
    const guess = to(whole('d/b'), { prov: 'heuristic' });
    expect(link([guess, to(whole('d/b'))])).toEqual([edge('imports', 'd/a', 'd/b')]);
    expect(link([to(whole('d/b')), guess])).toEqual([edge('imports', 'd/a', 'd/b')]);
    expect(link([to(whole('d/b')), to(whole('d/b'), { flags: EdgeFlag.typeOnly })])).toHaveLength(2);
  });

  it('a language without a known resolver leaves every import unresolved', () => {
    for (const lang of ['mod', 'orphan', 'proto', 'unregistered']) {
      const graph = linkRepo(repoOf({ a: file(lang, { imports: [imp('./b', { line: 2 })] }), b: file(lang) }), registry, fake({}));
      expect(graph.edges).toEqual([edge('imports', 'a', null, { prov: 'syntax', line: 2, detail: './b' })]);
    }
  });

  it('prepares a resolver once and hands its state to every call', () => {
    const calls: unknown[][] = [];
    let prepared = 0;
    const resolver: ImportResolver<{ tag: string }> = {
      id: 'fake',
      prepare: () => (prepared++, { tag: 'state' }),
      link: (from, fact, view, state) => (calls.push([from, fact.spec, view, state]), { targets: [], bindings: [] }),
    };
    const repo = repoOf({ b: file('pack', { imports: [imp('z')] }), a: file('own', { imports: [imp('x'), imp('y')] }) });
    linkRepo(repo, registry, { fake: resolver as ImportResolver });
    expect(prepared).toBe(1);
    expect(calls).toEqual([['a', 'x', repo, { tag: 'state' }], ['a', 'y', repo, { tag: 'state' }], ['b', 'z', repo, { tag: 'state' }]]);
  });

  it('uses the shipped resolvers by default', () => {
    expect(() => linkRepo(repoOf({ a: file('own') }), registry)).not.toThrow();
  });
});

describe('modules of the repository and external packages', () => {
  /** Address and kind of what an import of `target` leads to in a repository with these modules. */
  function leadsTo(target: Target, modules: ModuleFact[]): [string | null, string | undefined] {
    const repo = repoOf({ a: file('own', { imports: [imp('it')] }) }, modules);
    const graph = linkRepo(repo, registry, fake({ it: { targets: [to(target)] } }));
    const { dst } = edgesOf(graph, 'imports')[0]!;
    return [dst, node(graph, dst!)?.kind];
  }

  it('a target is a module of the repository when its name and its ecosystem are those the manifest declares', () => {
    const modules = [module('core', 'js'), module('core+cargo', 'rust', { eco: 'cargo' })];
    expect(leadsTo(packageOf('core', 'npm'), modules)).toEqual(['@core', 'module']);
    expect(leadsTo(packageOf('core', 'cargo'), modules)).toEqual(['@core+cargo', 'module']);
  });

  it('any other target is external; when a module of the repository has its address, the ecosystem follows the name', () => {
    const modules = [module('errors', 'errors')];
    expect(leadsTo(packageOf('errors', 'go'), modules)).toEqual(['@errors+go', 'external']);
    expect(leadsTo(packageOf('errors'), modules)).toEqual(['@errors+external', 'external']);
    expect(leadsTo(packageOf('fmt', 'go'), modules)).toEqual(['@fmt', 'external']);
    expect(leadsTo(packageOf('fmt'), modules)).toEqual(['@fmt', 'external']);
  });

  it('of several modules with one name the nearest is meant, as a guess', () => {
    const modules = [
      module('core', 'x/core'), { ...module('core', 'y/core'), name: 'core+npm' },
      module('p', 'x/app', { deps: ['core'] }), module('q', 'y/app', { deps: ['core'] }),
    ];
    const app = (): FileFacts => file('own', { imports: [imp('core')], defs: [def('type', 'A', { bases: [base('Core')] })] });
    const files = { 'x/app/a': app(), 'y/app/a': app(), 'x/app/package.json': file(''), 'y/app/package.json': file('') };
    const answers = fake({ core: { targets: [to(packageOf('core', 'npm'))], bindings: [bind('Core', packageOf('core', 'npm'))] } });
    const { edges } = linkRepo(repoOf(files, modules), registry, answers);
    expect(edges.map(({ src, kind, dst, prov }) => [src, kind, dst, prov])).toEqual([
      ['@p', 'depends', '@core', 'heuristic'],
      ['@q', 'depends', '@core+npm', 'heuristic'],
      ['x/app/a', 'imports', '@core', 'heuristic'],
      ['x/app/a::A', 'inherits', '@core', 'heuristic'],
      ['y/app/a', 'imports', '@core+npm', 'heuristic'],
      ['y/app/a::A', 'inherits', '@core+npm', 'heuristic'],
    ]);
  });

  it('a base leads to the same place as an import', () => {
    const files = { a: file('own', { imports: [imp('it')], defs: [def('type', 'A', { bases: [base('errors.Base')] })] }) };
    const baseOf = (eco?: string): EdgeRecord[] =>
      edgesOf(linkRepo(repoOf(files, [module('errors', 'errors')]), registry, fake({ it: { bindings: [bind('errors', packageOf('errors', eco))] } })), 'inherits');
    expect(baseOf('go')).toEqual([edge('inherits', 'a::A', '@errors+go', { prov: 'syntax' })]);
    expect(baseOf()).toEqual([edge('inherits', 'a::A', '@errors+external', { prov: 'syntax' })]);
  });
});

describe('a language without a resolver', () => {
  /** Bases of the types of `d/a`, whose neighbour `d/b` declares a type of every name that is asked for. */
  function baseOf(lang: string, imports: ImportFact[], name: string): string | null {
    const files = { 'd/a': file(lang, { imports, defs: [def('type', 'A', { bases: [base(name)] })] }), 'd/b': file(lang, { defs: [def('type', name)] }) };
    return edgesOf(linkRepo(repoOf(files), registry, {}), 'inherits')[0]!.dst;
  }

  it.each(['bare', 'stray'])('an imported name is not the neighbour of that name: nobody knows from where it comes (%s)', (lang) => {
    expect(baseOf(lang, [imp('Far.Logger', { names: [{ name: 'Logger' }] })], 'Logger')).toBeNull();
    expect(baseOf(lang, [imp('Far', { names: [{ name: 'Clock' }, { name: 'Logger' }] })], 'Logger')).toBeNull();
    expect(baseOf(lang, [imp('Far', { names: [{ name: 'Log', alias: 'Logger' }] })], 'Logger')).toBeNull();
    expect(baseOf(lang, [imp('Far', { names: [{ name: '*', alias: 'Logger' }] })], 'Logger')).toBeNull();
    expect(baseOf(lang, [imp('Far.Log', { alias: 'Logger' })], 'Logger')).toBeNull();
    expect(baseOf(lang, [], 'Logger')).toBe('d/b::Logger');
  });

  it('an import without names binds none', () => {
    expect(baseOf('bare', [imp('Far', { flags: EdgeFlag.star }), imp('Logger')], 'Logger')).toBe('d/b::Logger');
    expect(baseOf('bare', [imp('Far', { names: [{ name: '*' }] })], 'Logger')).toBe('d/b::Logger');
  });

  it('a name that the file calls by an alias is not taken', () => {
    expect(baseOf('bare', [imp('Far', { names: [{ name: 'Logger', alias: 'Log' }] })], 'Logger')).toBe('d/b::Logger');
  });
});

describe('base types', () => {
  it('an edge of the kind the source states, from the declaration to what the name refers to', () => {
    const graph = linkRepo(repoOf({
      a: file('own', {
        imports: [imp('b'), imp('abc')],
        defs: [def('type', 'A', { bases: [base('B', 3), base('I', 4, 'conforms'), base('abc.ABC', 5)] }), def('type', 'I')],
      }),
      b: file('own', { defs: [def('type', 'B')] }),
    }), registry, fake({ b: { bindings: [bind('B', symbol('b', 'B'))] }, abc: { bindings: [bind('abc', packageOf('abc'))] } }));
    expect(graph.edges).toEqual([
      edge('conforms', 'a::A', 'a::I', { line: 4 }),
      edge('inherits', 'a::A', '@abc', { prov: 'syntax', line: 5 }),
      edge('inherits', 'a::A', 'b::B', { line: 3 }),
    ]);
    expect(node(graph, '@abc')).toMatchObject({ kind: 'external' });
  });

  it('a base that is not found stays as an unresolved edge with its name', () => {
    const graph = linkRepo(repoOf({ a: file('own', { defs: [def('type', 'A', { bases: [base('x.B', 2)] })] }) }), registry, {});
    expect(graph.edges).toEqual([edge('inherits', 'a::A', null, { prov: 'syntax', line: 2, detail: 'x.B' })]);
  });

  it('a guess is marked as one', () => {
    const graph = linkRepo(repoOf({
      a: file('mod', { defs: [def('type', 'A', { bases: [base('B')] })] }),
      x: file('mod', { defs: [def('type', 'B')] }),
      y: file('mod', { defs: [def('type', 'B')] }),
    }), registry, {});
    expect(graph.edges).toEqual([edge('inherits', 'a::A', 'x::B', { prov: 'heuristic' })]);
  });

  it('a type that has the name of its base does not inherit from itself', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { imports: [imp('b')], defs: [def('type', 'Client', { bases: [base('Client')] })] }),
      b: file('own', { defs: [def('type', 'Client')] }),
      c: file('own', { defs: [def('type', 'Lone', { bases: [base('Lone')] })] }),
    }), registry, fake({ b: { bindings: [bind('Client', symbol('b', 'Client'))] } }));
    expect(edgesOf(graph, 'inherits')).toEqual([
      edge('inherits', 'a::Client', 'b::Client'),
      edge('inherits', 'c::Lone', null, { prov: 'syntax', detail: 'Lone' }),
    ]);
  });

  it('a type that has the name of the first segment of its base looks past itself', () => {
    const own = (name: string, extra: DefFact[] = []): FileFacts =>
      file('own', { imports: [imp('it')], defs: [def('type', name.split('.')[0]!, { bases: [base(name)] }), ...extra] });
    const lib = file('own', { defs: [def('type', 'Node'), def('type', 'Node.Base', { parent: 0 })] });
    const node = fake({ it: { bindings: [bind('Node', symbol('lib', 'Node'))] } });
    const inherits = (files: Record<string, FileFacts>, answers: Record<string, ImportResolver>): EdgeRecord[] =>
      edgesOf(linkRepo(repoOf(files), registry, answers), 'inherits');
    // from lib import Node; class Node(Node.Base)
    expect(inherits({ app: own('Node.Base'), lib }, node)).toEqual([edge('inherits', 'app::Node', 'lib::Node.Base')]);
    // Its own member of that name is not the answer either.
    expect(inherits({ app: own('Node.Base', [def('type', 'Node.Base', { parent: 0 })]), lib }, node)).toEqual([edge('inherits', 'app::Node', 'lib::Node.Base')]);
    // import thing; class thing(thing.Base)
    const thing = fake({ it: { bindings: [bind('thing', whole('thing'))] } });
    expect(inherits({ app: own('thing.Base'), thing: file('own', { defs: [def('type', 'Base')] }) }, thing)).toEqual([edge('inherits', 'app::thing', 'thing::Base')]);
  });

  it('a binding to something missing falls back like an import target does', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { imports: [imp('b')], defs: [def('type', 'A', { bases: [base('B', 1), base('C', 2)] })] }),
      b: file('own'),
    }), registry, fake({ b: { bindings: [bind('B', symbol('b', 'Gone')), bind('C', symbol('gone', 'C'))] } }));
    expect(edgesOf(graph, 'inherits')).toEqual([
      edge('inherits', 'a::A', null, { prov: 'syntax', line: 2, detail: 'C' }),
      edge('inherits', 'a::A', 'b', { prov: 'heuristic', line: 1 }),
    ]);
  });

  it('a binding to something missing is no place for a longer name', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { imports: [imp('b')], defs: [def('type', 'A', { bases: [base('B.In')] })] }),
      b: file('own', { defs: [def('type', 'In')] }),
    }), registry, fake({ b: { bindings: [bind('B', symbol('b', 'Gone'))] } }));
    expect(edgesOf(graph, 'inherits')).toEqual([edge('inherits', 'a::A', 'b', { prov: 'heuristic' })]);
  });

  it('a base of which only the file or the directory is known is a guess', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { imports: [imp('b')], defs: [def('type', 'A', { bases: [base('F', 1), base('D', 2, 'conforms'), base('P.In', 3)] })] }),
      b: file('own', { defs: [def('type', 'In')] }),
      'd/c': file('own'),
    }), registry, fake({ b: { bindings: [bind('F', whole('b')), bind('D', folder('d')), bind('P', whole('b'), { partial: true })] } }));
    expect(graph.edges).toEqual([
      edge('conforms', 'a::A', 'd', { prov: 'heuristic', line: 2 }),
      edge('inherits', 'a::A', 'b', { prov: 'heuristic', line: 1 }),
      edge('inherits', 'a::A', 'b', { prov: 'heuristic', line: 3 }),
    ]);
  });

  it('is looked up from the body in which the type is written, not from its own', () => {
    const graph = linkRepo(repoOf({
      a: file('own', {
        defs: [
          def('type', 'A'), def('type', 'A.B', { parent: 0 }),
          def('type', 'A.C', { parent: 0, bases: [base('B', 3), base('D', 4)] }), def('type', 'A.C.D', { parent: 2 }),
        ],
      }),
    }), registry, {});
    expect(graph.edges).toEqual([
      edge('inherits', 'a::A.C', null, { prov: 'syntax', line: 4, detail: 'D' }),
      edge('inherits', 'a::A.C', 'a::A.B', { line: 3 }),
    ]);
  });

  it('may be the type around it', () => {
    const graph = linkRepo(repoOf({ a: file('own', { defs: [def('type', 'A'), def('type', 'A.B', { parent: 0, bases: [base('A')] })] }) }), registry, {});
    expect(graph.edges).toEqual([edge('inherits', 'a::A.B', 'a::A')]);
  });

  it('of an import and a declaration with one name takes the one that stands first in the text, as a guess', () => {
    const importedAt = (line: number): EdgeRecord[] => edgesOf(linkRepo(repoOf({
      a: file('own', { imports: [imp('b', { line })], defs: [def('type', 'X', { l0: 5 }), def('type', 'A', { l0: 6, bases: [base('X', 6)] })] }),
      b: file('own', { defs: [def('type', 'X')] }),
    }), registry, fake({ b: { bindings: [bind('X', symbol('b', 'X'))] } })), 'inherits');
    expect(importedAt(4)).toEqual([edge('inherits', 'a::A', 'b::X', { prov: 'heuristic', line: 6 })]);
    expect(importedAt(7)).toEqual([edge('inherits', 'a::A', 'a::X', { prov: 'heuristic', line: 6 })]);
  });

  it('is a guess when no manifest says which files are built together', () => {
    const files = { 'app/a': file('mod', { defs: [def('type', 'A', { bases: [base('B')] }), def('ext', 'B')] }), 'app/b': file('mod', { defs: [def('type', 'B')] }) };
    const provOf = (modules: ModuleFact[]) => linkRepo(repoOf(files, modules), registry, {}).edges.map(({ kind, dst, prov }) => [kind, dst, prov]);
    for (const modules of [[], [module('app', 'app', { eco: 'folder', manifest: '' })]]) {
      expect(provOf(modules)).toEqual([['inherits', 'app/b::B', 'heuristic'], ['extends', 'app/b::B', 'heuristic']]);
    }
    expect(provOf([module('app', 'app')])).toEqual([['inherits', 'app/b::B', 'resolved'], ['extends', 'app/b::B', 'resolved']]);
  });

  it('is never more certain than the import through which it was found', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { imports: [imp('b')], defs: [def('type', 'A', { bases: [base('X', 1), base('Y', 2)] })] }),
      b: file('own', { defs: [def('type', 'X'), def('type', 'Y')] }),
    }), registry, fake({ b: { bindings: [bind('X', symbol('b', 'X'), { prov: 'heuristic' }), bind('Y', symbol('b', 'Y'))] } }));
    expect(edgesOf(graph, 'inherits')).toEqual([edge('inherits', 'a::A', 'b::X', { prov: 'heuristic', line: 1 }), edge('inherits', 'a::A', 'b::Y', { line: 2 })]);
  });
});

describe('bases re-exported by a package', () => {
  const app = (name: string, specs: string[]): FileFacts => file('own', { imports: specs.map((spec) => imp(spec)), defs: [def('type', 'X', { bases: [base(name)] })] });
  const found = (dst: string): EdgeRecord[] => [edge('inherits', 'app.py::X', dst)];
  const lost = (detail: string): EdgeRecord[] => [edge('inherits', 'app.py::X', null, { prov: 'syntax', detail })];

  it('a name of the package that its __init__ imported', () => {
    const graph = linkRepo(repoOf({
      'app.py': app('pkg.Base', ['pkg']),
      'pkg/__init__.py': file('own', { imports: [imp('._base')] }),
      'pkg/_base.py': file('own', { defs: [def('type', 'Base')] }),
    }), registry, fake({ pkg: { bindings: [bind('pkg', whole('pkg/__init__.py'))] }, '._base': { bindings: [shown(bind('Base', symbol('pkg/_base.py', 'Base')))] } }));
    expect(edgesOf(graph, 'inherits')).toEqual(found('pkg/_base.py::Base'));
  });

  it('a module imported by its dotted name', () => {
    const files = (specs: string[]): Record<string, FileFacts> => ({
      'app.py': app('a.b.c.Cls', specs),
      'a/__init__.py': file('own'),
      'a/b/__init__.py': file('own'),
      'a/b/c.py': file('own', { defs: [def('type', 'Cls')] }),
    });
    const answers = fake({
      a: { bindings: [bind('a', whole('a/__init__.py'))] },
      'a.b': { bindings: [bind('a.b', whole('a/b/__init__.py'))] },
      'a.b.c': { bindings: [bind('a.b.c', whole('a/b/c.py'))] },
    });
    expect(edgesOf(linkRepo(repoOf(files(['a', 'a.b', 'a.b.c'])), registry, answers), 'inherits')).toEqual(found('a/b/c.py::Cls'));
    expect(edgesOf(linkRepo(repoOf(files(['a'])), registry, answers), 'inherits')).toEqual(lost('a.b.c.Cls'));
  });

  it('a name that a star import takes from the imports of its target', () => {
    const graph = linkRepo(repoOf({
      'app.py': app('Name', ['pkg']),
      'pkg/__init__.py': file('own', { imports: [imp('.impl')] }),
      'pkg/impl.py': file('own', { defs: [def('type', 'Name')] }),
    }), registry, fake({ pkg: { bindings: [star(whole('pkg/__init__.py'))] }, '.impl': { bindings: [shown(bind('Name', symbol('pkg/impl.py', 'Name')))] } }));
    expect(edgesOf(graph, 'inherits')).toEqual(found('pkg/impl.py::Name'));
  });

  it('a name that two files only take from each other, or whose import is unresolved, stays unresolved', () => {
    const files = { 'app.py': app('x.N', ['x']), 'x.py': file('own', { imports: [imp('from y')] }), 'y.py': file('own', { imports: [imp('from x')] }) };
    const x = { bindings: [bind('x', whole('x.py'))] };
    const mutual = fake({ x, 'from y': { bindings: [shown(star(whole('y.py')))] }, 'from x': { bindings: [shown(star(whole('x.py')))] } });
    expect(edgesOf(linkRepo(repoOf(files), registry, mutual), 'inherits')).toEqual(lost('x.N'));
    const open = fake({
      x, 'from y': { bindings: [shown(star(whole('y.py')))] }, 'from x': { bindings: [shown(star(whole('x.py'))), shown(bind('N', symbol('z.py', 'N')))] },
    });
    const withSource = repoOf({ ...files, 'z.py': file('own', { defs: [def('type', 'N')] }) });
    expect(edgesOf(linkRepo(withSource, registry, open), 'inherits')).toEqual(found('z.py::N'));
    const missing = fake({ x, 'from y': { bindings: [shown(bind('N', whole('gone.py')))] }, 'from x': {} });
    expect(edgesOf(linkRepo(repoOf(files), registry, missing), 'inherits')).toEqual(lost('x.N'));
  });
});

describe('an import inside a function body', () => {
  const lazy = { flags: EdgeFlag.lazy };

  it('keeps its edge but binds no name of the file, neither for the file itself nor for others', () => {
    const graph = linkRepo(repoOf({
      app: file('own', { imports: [imp('mid'), imp('* mid')], defs: [def('type', 'P', { bases: [base('mid.X', 1)] }), def('type', 'Q', { bases: [base('X', 2)] })] }),
      mid: file('own', {
        imports: [imp('other', { ...lazy, line: 3 })],
        defs: [def('type', 'R', { bases: [base('X', 4)] }), def('ext', 'X')],
        refs: [ref('X', 0, 5), ref('In', 0, 6, 'X')],
      }),
      other: file('own', { defs: [def('type', 'X'), def('type', 'X.In', { parent: 0 })] }),
    }), registry, fake({
      mid: { bindings: [bind('mid', whole('mid'))] },
      '* mid': { bindings: [star(whole('mid'))] },
      other: { targets: [to(symbol('other', 'X'))], bindings: [bind('X', symbol('other', 'X'))] },
    }));
    const lost = { prov: 'syntax' } as const;
    expect(graph.edges).toEqual([
      edge('inherits', 'app::P', null, { ...lost, detail: 'mid.X' }),
      edge('inherits', 'app::Q', null, { ...lost, line: 2, detail: 'X' }),
      edge('imports', 'mid', 'other::X', { ...lazy, line: 3 }),
      edge('inherits', 'mid::R', null, { ...lost, line: 4, detail: 'X' }),
    ]);
  });

  it.each<[NonNullable<Binding['reach']>, boolean, boolean]>([['file', true, false], ['importers', false, true], ['both', true, true]])(
    'binds the name all the same when the resolver says who can use it: %s',
    (reach, itself, others) => {
      const graph = linkRepo(repoOf({
        app: file('own', { imports: [imp('mid')], defs: [def('type', 'P', { bases: [base('mid.X')] })] }),
        mid: file('own', { imports: [imp('other', lazy)], defs: [def('type', 'R', { bases: [base('X')] })] }),
        other: file('own', { defs: [def('type', 'X')] }),
      }), registry, fake({ mid: { bindings: [bind('mid', whole('mid'))] }, other: { bindings: [bind('X', symbol('other', 'X'), { reach })] } }));
      const found = (src: string, seen: boolean, name: string): EdgeRecord =>
        (seen ? edge('inherits', src, 'other::X') : edge('inherits', src, null, { prov: 'syntax', detail: name }));
      expect(edgesOf(graph, 'inherits')).toEqual([found('app::P', others, 'mid.X'), found('mid::R', itself, 'X')]);
    },
  );

  it('does not hide a star import of the same file', () => {
    // def f(): from other import X
    // from real import *
    const X = file('own', { defs: [def('type', 'X')] });
    const graph = linkRepo(repoOf({
      app: file('own', { imports: [imp('mid'), imp('* mid')], defs: [def('type', 'P', { bases: [base('mid.X')] }), def('type', 'Q', { bases: [base('X')] })] }),
      mid: file('own', { imports: [imp('other', lazy), imp('* real', { line: 2 })] }),
      other: X, real: X,
    }), registry, fake({
      mid: { bindings: [bind('mid', whole('mid'))] }, '* mid': { bindings: [star(whole('mid'))] },
      other: { bindings: [bind('X', symbol('other', 'X'))] }, '* real': { bindings: [shown(star(whole('real')))] },
    }));
    expect(edgesOf(graph, 'inherits')).toEqual([edge('inherits', 'app::P', 'real::X'), edge('inherits', 'app::Q', 'real::X')]);
  });

  it('does not compete with a top-level import of the same name', () => {
    const X = file('own', { defs: [def('type', 'X')] });
    const graph = linkRepo(repoOf({
      app: file('own', { imports: [imp('pkg')], defs: [def('type', 'Q', { bases: [base('pkg.X')] })] }),
      pkg: file('own', { imports: [imp('.old', lazy), imp('.new', { line: 2 })] }),
      old: X, new: X,
    }), registry, fake({
      pkg: { bindings: [bind('pkg', whole('pkg'))] }, '.old': { bindings: [bind('X', symbol('old', 'X'))] }, '.new': { bindings: [shown(bind('X', symbol('new', 'X')))] },
    }));
    expect(edgesOf(graph, 'inherits')).toEqual([edge('inherits', 'app::Q', 'new::X')]);
  });

  describe('in Python', () => {
    const python = (imports: ImportFact[], ...defs: DefFact[]): FileFacts => file('python', { imports, defs });
    const from = (spec: string, name: string, extra: Partial<ImportFact> = {}): ImportFact => imp(spec, { names: [{ name }], ...extra });
    const X = python([], def('type', 'X'));
    /** The edge of `class Q(name)` in app.py. */
    const baseOf = (name: string, imports: ImportFact[], files: Record<string, FileFacts>): EdgeRecord[] =>
      edgesOf(linkRepo(repoOf({ 'app.py': python(imports, def('type', 'Q', { bases: [base(name)] })), ...files }), registry), 'inherits');
    const found = (dst: string): EdgeRecord[] => [edge('inherits', 'app.py::Q', dst)];
    const lost = (detail: string): EdgeRecord[] => [edge('inherits', 'app.py::Q', null, { prov: 'syntax', detail })];

    it('does not give the module a name it does not have', () => {
      const files = { 'mid.py': python([from('other', 'X', lazy), imp('sys', lazy), imp('other', { ...lazy, flags: EdgeFlag.lazy | EdgeFlag.star })]), 'other.py': X };
      expect(baseOf('mid.X', [imp('mid')], files)).toEqual(lost('mid.X'));
      expect(baseOf('mid.sys', [imp('mid')], files)).toEqual(lost('mid.sys'));
    });

    it('is not seen by the classes of its own file', () => {
      expect(baseOf('X', [from('other', 'X', lazy)], { 'other.py': X })).toEqual(lost('X'));
      expect(baseOf('X', [from('other', 'X', lazy), from('real', 'X')], { 'other.py': X, 'real.py': X })).toEqual(found('real.py::X'));
    });
  });
});

describe('extends', () => {
  it('leads from an extension block to the type of that name', () => {
    const graph = linkRepo(repoOf({
      a: file('mod', { defs: [def('ext', 'S', { l0: 8 })] }),
      b: file('mod', { defs: [def('ext', 'S'), def('member', 'S+aaaa')] }),
      c: file('mod', { defs: [def('type', 'S')] }),
    }, [module('app', '')]), registry, {});
    expect(graph.edges).toEqual([edge('extends', 'a::S', 'c::S', { line: 8 }), edge('extends', 'b::S', 'c::S')]);
  });

  it('is absent when no such type is known', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { imports: [imp('b')], defs: [def('ext', 'S'), def('ext', 'T'), def('ext', 'V')] }),
      b: file('own', { defs: [def('member', 'T')] }),
    }), registry, fake({ b: { bindings: [bind('T', symbol('b', 'T')), bind('V', packageOf('v'))] } }));
    expect(graph.edges).toEqual([]);
    expect(node(graph, '@v')).toBeUndefined();
  });

  it('is a guess when only the file or the directory of the type is known', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { imports: [imp('b')], defs: [def('ext', 'S'), def('ext', 'T')] }),
      b: file('own'),
      'd/c': file('own'),
    }), registry, fake({ b: { bindings: [bind('S', whole('b'), { partial: true }), bind('T', folder('d'))] } }));
    expect(graph.edges).toEqual([edge('extends', 'a::S', 'b', { prov: 'heuristic' }), edge('extends', 'a::T', 'd', { prov: 'heuristic' })]);
  });

  it('leads past other blocks and members of that name to the type, in the body that holds the block first', () => {
    const graph = linkRepo(repoOf({
      a: file('own', {
        defs: [
          def('type', 'S'), def('type', 'A'),
          def('member', 'A.S+aaaa', { parent: 1 }), def('type', 'A.S+bbbb', { parent: 1 }), def('ext', 'A.S', { parent: 1, l0: 5 }),
        ],
      }),
    }), registry, {});
    expect(graph.edges).toEqual([edge('extends', 'a::A.S', 'a::A.S+bbbb', { line: 5 })]);
  });
});

describe('uses', () => {
  it('leads from the declaration that holds the reference, or from the file, and is always a guess', () => {
    const graph = linkRepo(repoOf({
      'p/a': file('pack', {
        imports: [imp('q')],
        defs: [def('type', 'A'), def('member', 'A.f', { parent: 0 })],
        refs: [ref('B', 1, 5), ref('B', -1, 6), ref('Client', 0, 7, 'web')],
      }),
      'p/b': file('pack', { defs: [def('type', 'B')] }),
      'q/c': file('pack', { defs: [def('type', 'Client')] }),
    }), registry, fake({ q: { bindings: [bind('web', { t: 'dir', path: 'q' })] } }));
    expect(graph.edges).toEqual([
      edge('uses', 'p/a', 'p/b::B', { prov: 'heuristic', line: 6 }),
      edge('uses', 'p/a::A', 'q/c::Client', { prov: 'heuristic', line: 7 }),
      edge('uses', 'p/a::A.f', 'p/b::B', { prov: 'heuristic', line: 5 }),
    ]);
  });

  it('skips references to itself, to an ancestor, to a descendant and to nothing', () => {
    const graph = linkRepo(repoOf({
      'd/a': file('own', {
        imports: [imp('d')],
        defs: [def('type', 'A'), def('member', 'A.f', { parent: 0 }), def('type', 'A.I', { parent: 0 })],
        refs: [ref('A', 0), ref('A', 1), ref('A.I', 0), ref('A', -1), ref('here', 1), ref('Gone', 1)],
      }),
    }), registry, fake({ d: { bindings: [bind('here', { t: 'dir', path: 'd' })] } }));
    expect(graph.edges).toEqual([]);
  });

  it('leads from a method declared away from its type to that type, not to the container made for the method', () => {
    const graph = linkRepo(repoOf({
      'p/a': file('pack', { defs: [def('ext', 'Server', { flags: DefFlag.synthetic }), def('member', 'Server.run', { parent: 0 })], refs: [ref('Server', 1, 3)] }),
      'p/b': file('pack', { defs: [def('type', 'Server')] }),
    }), registry, {});
    expect(graph.edges).toEqual([
      edge('extends', 'p/a::Server', 'p/b::Server'),
      edge('uses', 'p/a::Server.run', 'p/b::Server', { prov: 'heuristic', line: 3 }),
    ]);
  });

  it('sees the names of the bodies that hold the reference', () => {
    const graph = linkRepo(repoOf({
      a: file('own', {
        defs: [def('type', 'A'), def('type', 'A.Opt', { parent: 0 }), def('member', 'A.f', { parent: 0 }), def('type', 'Opt'), def('member', 'g')],
        refs: [ref('Opt', 2, 3), ref('Opt', 4, 4)],
      }),
    }), registry, {});
    expect(graph.edges).toEqual([
      edge('uses', 'a::A.f', 'a::A.Opt', { prov: 'heuristic', line: 3 }),
      edge('uses', 'a::g', 'a::Opt', { prov: 'heuristic', line: 4 }),
    ]);
  });

  it('puts the qualifier in front of the name, whatever the qualifier is', () => {
    const graph = linkRepo(repoOf({
      a: file('own', {
        imports: [imp('q')],
        defs: [def('type', 'Box'), def('type', 'Box.Opt', { parent: 0 }), def('member', 'f')],
        refs: [ref('Opt', 2, 1, 'Box'), ref('Client', 2, 2, 'web.http'), ref('Client', 2, 3, 'gone')],
      }),
      'q/http': file('own', { defs: [def('type', 'Client')] }),
    }), registry, fake({ q: { bindings: [bind('web.http', whole('q/http')), bind('Client', whole('q/http'))] } }));
    expect(graph.edges).toEqual([
      edge('uses', 'a::f', 'a::Box.Opt', { prov: 'heuristic', line: 1 }),
      edge('uses', 'a::f', 'q/http::Client', { prov: 'heuristic', line: 2 }),
    ]);
  });

  it('keeps references between siblings', () => {
    const graph = linkRepo(repoOf({
      a: file('own', { defs: [def('type', 'A'), def('type', 'A.I', { parent: 0 }), def('member', 'A.f', { parent: 0 })], refs: [ref('A.I', 2)] }),
    }), registry, {});
    expect(graph.edges).toEqual([edge('uses', 'a::A.f', 'a::A.I', { prov: 'heuristic' })]);
  });
});

describe('depends', () => {
  it('leads from a module to every dependency its manifest declares', () => {
    const modules = [module('app', '', { deps: ['core', '@s/ext', 'core', ''] }), module('core', 'core')];
    const graph = linkRepo(repoOf({ 'package.json': file(''), 'core/package.json': file('') }, modules), registry, {});
    expect(graph.edges).toEqual([
      edge('depends', '@app', '@@s/ext', { prov: 'manifest', file: 'package.json', line: 0 }),
      edge('depends', '@app', '@core', { prov: 'manifest', file: 'package.json', line: 0 }),
    ]);
    expect(node(graph, '@@s/ext')).toMatchObject({ kind: 'external' });
    expect(node(graph, '@core')).toMatchObject({ kind: 'module' });
  });

  it('looks a name up in the ecosystem of the module that declares it', () => {
    const modules = [
      module('app', 'app', { eco: 'cargo', deps: ['core', 'util'] }), module('web', 'web', { deps: ['core', 'util'] }),
      module('core', 'core'), module('util', 'util'), module('util+cargo', 'crates/util', { eco: 'cargo' }),
    ];
    const graph = linkRepo(repoOf({ 'app/package.json': file(''), 'web/package.json': file('') }, modules), registry, {});
    const declared = (src: string, dst: string, path: string): EdgeRecord => edge('depends', src, dst, { prov: 'manifest', file: `${path}/package.json`, line: 0 });
    expect(graph.edges).toEqual([
      declared('@app', '@core+cargo', 'app'), declared('@app', '@util+cargo', 'app'), declared('@web', '@core', 'web'), declared('@web', '@util', 'web'),
    ]);
    expect(node(graph, '@core+cargo')).toMatchObject({ kind: 'external' });
    expect(node(graph, '@util+cargo')).toMatchObject({ kind: 'module' });
  });

  it('is absent when the manifest, its only evidence, is not in the index', () => {
    const graph = linkRepo(repoOf({}, [module('app', '', { deps: ['x'] })]), registry, {});
    expect(graph.edges).toEqual([]);
    expect(graph.nodes.map((n) => n.addr)).toEqual(['.', '@app']);
  });
});

describe('names written out in full', () => {
  /** A resolver that knows some names by heart, and what it was asked about. */
  function knowing(known: Record<string, LinkedTarget>, answers: Record<string, Partial<LinkedImport>> = {}) {
    const asked: string[] = [];
    const locate = (_from: string, name: string): LinkedTarget | null => (asked.push(name), known[name] ?? null);
    return { asked, resolvers: { fake: { ...fake(answers)['fake']!, locate } } };
  }
  const user = (lang: string, names: string[], extra: Partial<FileFacts> = {}): FileFacts =>
    file(lang, { ...extra, defs: [...(extra.defs ?? []), def('type', 'User', { l0: 9, bases: names.map((name, i) => base(name, i + 1)) })] });
  const inherits = (files: Record<string, FileFacts>, resolvers: Record<string, ImportResolver>): EdgeRecord[] =>
    edgesOf(linkRepo(repoOf(files), registry, resolvers), 'inherits');
  const lost = (name: string, line = 1): EdgeRecord => edge('inherits', 'a::User', null, { prov: 'syntax', line, detail: name });

  it('lead to what the resolver says, as certain as it says', () => {
    const { resolvers } = knowing({
      'crate::store::Store': to(symbol('store', 'Store')), 'crate::store::Maybe': to(symbol('store', 'Store'), { prov: 'heuristic' }),
      'crate::store::Gone': to(whole('store')), 'serde::Serialize': to(packageOf('serde', 'cargo'), { prov: 'syntax' }),
    });
    const files = {
      a: user('own', ['crate::store::Store', 'crate::store::Maybe', 'crate::store::Gone', 'serde::Serialize']),
      store: file('own', { defs: [def('type', 'Store')] }),
    };
    expect(inherits(files, resolvers)).toEqual([
      edge('inherits', 'a::User', '@serde', { prov: 'syntax', line: 4 }),
      edge('inherits', 'a::User', 'store', { prov: 'heuristic', line: 3 }),
      edge('inherits', 'a::User', 'store::Store', { line: 1 }),
      edge('inherits', 'a::User', 'store::Store', { prov: 'heuristic', line: 2 }),
    ]);
  });

  it('are asked about only when the first segment is neither declared nor imported', () => {
    const { asked, resolvers } = knowing({}, { it: { bindings: [bind('Bound', symbol('far', 'Bound')), bind('Lost', none), star(whole('far'))] } });
    const known = ['Declared.In', 'Bound.In', 'Starred.In', 'Near.In', 'Lost.In', 'Bound', 'Lost', 'Near'];
    const pair = (name: string, at: number): DefFact[] => [def('type', name), def('type', `${name}.In`, { parent: at })];
    inherits({
      'p/a': user('pack', [...known, 'crate.Gone', 'Gone'], { imports: [imp('it')], defs: pair('Declared', 0) }),
      'p/b': file('pack', { defs: pair('Near', 0) }),
      far: file('own', { defs: [...pair('Bound', 0), ...pair('Starred', 2)] }),
    }, resolvers);
    expect(asked).toEqual(['crate.Gone', 'Gone']);
  });

  it('are nothing when the resolver does not know them: its answer is final', () => {
    const files = { a: user('loose', ['net::Base'], { defs: [def('type', 'Base')] }) };
    expect(inherits(files, fake({}))).toEqual([edge('inherits', 'a::User', 'a::Base', { prov: 'heuristic' })]);
    expect(inherits(files, knowing({}).resolvers)).toEqual([lost('net::Base')]);
  });

  it('are asked about with the file, the name as written, its line and the state that the resolver prepared once', () => {
    const calls: unknown[][] = [];
    let prepared = 0;
    const resolver: ImportResolver<{ tag: string }> = {
      id: 'fake',
      prepare: () => (prepared++, { tag: 'state' }),
      link: () => ({ targets: [], bindings: [] }),
      locate: (from: string, name: string, line: number, view: RepoView, state: { tag: string }) => (calls.push([from, name, line, view, state]), null),
    };
    const repo = repoOf({
      a: file('own', { imports: [imp('it')], defs: [def('type', 'A', { bases: [base('java.util.List', 4)] })], refs: [ref('List', 0, 6, 'java.awt')] }),
      b: file('own', { defs: [def('type', 'B', { bases: [base('crate::B', 2, 'conforms')] })] }),
    });
    linkRepo(repo, registry, { fake: resolver as ImportResolver });
    expect(prepared).toBe(1);
    const state = { tag: 'state' };
    expect(calls).toEqual([['a', 'java.util.List', 4, repo, state], ['a', 'java.awt.List', 6, repo, state], ['b', 'crate::B', 2, repo, state]]);
  });

  it('never lead to the declaration that names them, nor to something that is not in the repository', () => {
    const { resolvers } = knowing({ 'app.User': to(symbol('a', 'User')), 'app.Gone': to(whole('gone')) });
    expect(inherits({ a: user('own', ['app.User', 'app.Gone']) }, resolvers)).toEqual([lost('app.User'), lost('app.Gone', 2)]);
  });

  it('lead from a reference and from an extension block too, from the latter only to a type', () => {
    const { resolvers } = knowing({ Store: to(symbol('store', 'Store')), 'crate.open': to(symbol('store', 'open')), open: to(symbol('store', 'open')) });
    const graph = linkRepo(repoOf({
      a: file('own', { defs: [def('ext', 'Store'), def('ext', 'open')], refs: [ref('open', -1, 7, 'crate')] }),
      store: file('own', { defs: [def('type', 'Store'), def('member', 'open')] }),
    }), registry, resolvers);
    expect(graph.edges).toEqual([edge('uses', 'a', 'store::open', { prov: 'heuristic', line: 7 }), edge('extends', 'a::Store', 'store::Store')]);
  });
});

describe('the order of files, directories, modules and imports', () => {
  const namespace = (...names: string[]): DefFact[] => [def('type', 'N', { tag: 'namespace' }), ...names.map((name) => def('type', `N.${name}`, { parent: 0 }))];
  /** A tie for every rule that has to choose: imports and a declaration of one name, star imports, files of one scope, names of modules. */
  const files: Record<string, FileFacts> = {
    'app/package.json': file(''), 'lib/package.json': file(''),
    'app/user': file('glob', {
      imports: [imp('one', { line: 1 }), imp('two', { line: 2 }), imp('stars', { line: 3 }), imp('errors', { line: 4 }), imp('late', { line: 40 })],
      defs: [
        def('type', 'Rival', { l0: 9 }),
        def('type', 'User', { l0: 20, bases: ['Rival', 'Starred', 'N.Base', 'N.Only', 'Far', 'errors.E'].map((name, i) => base(name, 20 + i)) }),
      ],
      refs: [ref('Far', 1, 30), ref('Rival', -1, 31)],
    }),
    'app/n': file('glob', { defs: namespace() }), 'lib/n1': file('glob', { defs: namespace('Base') }), 'lib/n2': file('glob', { defs: namespace('Base', 'Only') }),
    'lib/y': file('glob', { defs: [def('type', 'Far'), def('type', 'Starred')] }), 'lib/x': file('glob', { defs: [def('type', 'Far'), def('type', 'Starred')] }),
  };
  const modules = [
    module('errors', 'app', { deps: ['errors', 'core'] }), module('errors', 'lib'),
    module('core', 'lib', { deps: ['errors'] }), module('core+cargo', 'lib', { eco: 'cargo', deps: ['errors', 'core'] }), module('core+npm', 'app'),
  ];
  const answers = fake({
    one: { targets: [to(symbol('lib/y', 'Far'))], bindings: [bind('Rival', symbol('lib/y', 'Far'))] },
    two: { targets: [to(symbol('lib/x', 'Far'))], bindings: [bind('Rival', symbol('lib/x', 'Far'))] },
    stars: { targets: [to(whole('lib/y')), to(whole('lib/x'))], bindings: [star(whole('lib/y')), star(whole('lib/x'))] },
    errors: { targets: [to(packageOf('errors', 'go'), { prov: 'syntax' })], bindings: [bind('errors', packageOf('errors', 'go'))] },
    late: { bindings: [bind('Rival', whole('lib/n1'))] },
  });
  const inOrder = (order: (typeof orders)[number]): GraphSnapshot => {
    const entries = order(Object.entries(files)).map(([path, facts]) => [path, { ...facts, imports: order(facts.imports) }]);
    const repo = repoOf(Object.fromEntries(entries) as Record<string, FileFacts>, order(modules));
    return linkRepo({ ...repo, dirs: new Set(order([...repo.dirs])) }, registry, answers);
  };
  const graph = inOrder((list) => [...list]);

  it('has ties to decide', () => {
    expect(edgesOf(graph, 'inherits')).toEqual([
      edge('inherits', 'app/user::User', '@errors+go', { prov: 'syntax', line: 25 }),
      edge('inherits', 'app/user::User', 'lib/n1::N.Base', { prov: 'heuristic', line: 22 }),
      edge('inherits', 'app/user::User', 'lib/n2::N.Only', { line: 23 }),
      edge('inherits', 'app/user::User', 'lib/x::Far', { prov: 'heuristic', line: 24 }),
      edge('inherits', 'app/user::User', 'lib/x::Starred', { prov: 'heuristic', line: 21 }),
      edge('inherits', 'app/user::User', 'lib/y::Far', { prov: 'heuristic', line: 20 }),
    ]);
  });

  it.each(orders.map((order, i) => [i, order] as const))('makes no difference: order %i', (_i, order) => {
    expect(inOrder(order)).toEqual(graph);
  });
});

describe('the whole graph', () => {
  const files: Record<string, FileFacts> = {
    'package.json': file(''),
    'web/package.json': file(''),
    'web/@x/a b.ts': file('own', {
      imports: [imp('./b', { line: 1 }), imp('ext', { line: 2 }), imp('./gone', { line: 3 }), imp('star', { line: 4, flags: EdgeFlag.star })],
      defs: [
        def('type', 'A', { bases: [base('B'), base('Nope', 9), base('ns.Thing', 9)] }),
        def('member', 'A.f', { parent: 0 }),
        def('member', 'g+aaaa'), def('member', 'g+bbbb'),
      ],
      refs: [ref('g', 0, 12), ref('Shared', 1, 13)],
    }),
    'web/b.ts': file('own', { defs: [def('type', 'B'), def('type', 'Shared')] }),
    'app/one': file('mod', { imports: [imp('UIKit')], defs: [def('ext', 'S'), def('ext', 'String')], refs: [ref('T', -1, 3)] }),
    'app/two': file('mod', { defs: [def('type', 'S'), def('type', 'T')] }),
    'app/three': file('mod', { defs: [def('type', 'T')] }),
  };
  const modules = [module('root', '', { deps: ['web', 'left-pad'] }), module('web', 'web', { deps: ['ext'] })];
  const answers = fake({
    './b': { targets: [to(symbol('web/b.ts', 'B')), to(symbol('web/b.ts', 'Gone'))], bindings: [bind('B', symbol('web/b.ts', 'B'))] },
    ext: { targets: [to(packageOf('ext'), { prov: 'syntax' })], bindings: [bind('ns', packageOf('ext'))] },
    './gone': { targets: [to(none, { prov: 'syntax' }), to(whole('gone.ts'))], bindings: [] },
    star: { targets: [to(whole('web/b.ts')), to(packageOf('web', 'npm'))], bindings: [star(whole('web/b.ts'))] },
  });
  const graph = linkRepo(repoOf(files, modules), registry, answers);

  it('exercises every kind of node and of edge', () => {
    expect(new Set(graph.nodes.map((n) => n.kind))).toEqual(new Set(['repo', 'module', 'dir', 'file', 'type', 'ext', 'member', 'external']));
    expect(new Set(graph.edges.map((e) => e.kind))).toEqual(new Set(['imports', 'inherits', 'extends', 'uses', 'depends']));
    expect(graph.edges.some((e) => e.dst === null)).toBe(true);
  });

  it('every address in an edge and every parent is the address of a node', () => {
    const kinds = new Map(graph.nodes.map((n) => [n.addr, n.kind]));
    expect(kinds.size).toBe(graph.nodes.length);
    for (const e of graph.edges) {
      expect(kinds.has(e.src), e.src).toBe(true);
      if (e.dst !== null) expect(kinds.has(e.dst), e.dst).toBe(true);
      expect(kinds.get(e.file), e.file).toBe('file');
    }
    for (const n of graph.nodes) {
      if (n.kind === 'repo') expect(n.parent).toBeNull();
      else expect(kinds.has(n.parent!), n.addr).toBe(true);
    }
  });

  it('nodes are sorted by address, edges by (src, kind, dst, file, line, flags, detail) with a null dst first', () => {
    const addrs = graph.nodes.map((n) => n.addr);
    expect(addrs).toEqual([...addrs].sort());
    const key = (e: EdgeRecord) => [e.src, e.kind, e.dst ?? '', e.file, String(e.line).padStart(6, '0'), String(e.flags).padStart(6, '0'), e.detail].join('\0');
    const keys = graph.edges.map(key);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('does not depend on the order of files, directories and modules, and leaves its input alone', () => {
    const backward = repoOf(Object.fromEntries(Object.entries(files).reverse()), [...modules].reverse());
    const before = structuredClone(files);
    expect(linkRepo({ ...backward, dirs: new Set([...backward.dirs].reverse()) }, registry, answers)).toEqual(graph);
    expect(files).toEqual(before);
  });

  it('gives every directory above a file a node even when the view does not list it', () => {
    const { nodes } = linkRepo({ ...repoOf({ 'x/y/z': file('') }), dirs: new Set() }, registry, {});
    expect(nodes.map((n) => [n.addr, n.parent])).toEqual([['.', null], ['x', '.'], ['x/y', 'x'], ['x/y/z', 'x/y']]);
  });
});
