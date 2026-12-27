import { describe, expect, it } from 'vitest';
import { pythonResolver } from '../../src/core/link/resolvers/python.ts';
import type { Binding, DefFact, FileFacts, ImportFact, LinkedImport, RepoView, Target } from '../../src/core/types.ts';
import { EdgeFlag, FACTS_VERSION } from '../../src/core/types.ts';

interface FileSpec {
  /** Top-level names; `Owner.child` declares a member of the earlier `Owner`. */
  defs?: string[];
  imports?: ImportFact[];
}

function facts(path: string, spec: FileSpec): FileFacts {
  const names = spec.defs ?? [];
  const defs: DefFact[] = names.map((full, i) => {
    const [name, child] = full.split('.');
    return {
      kind: child ? 'member' : 'type',
      tag: child ? 'method' : 'class',
      name: child ?? name!,
      sym: full,
      parent: child ? names.indexOf(name!) : -1,
      l0: i + 1,
      l1: i + 1,
      sig: full,
      flags: 0,
    };
  });
  const lang = /\.pyi?$/.test(path) ? 'python' : '';
  return { v: FACTS_VERSION, lang, loc: 1, errors: 0, defs, imports: spec.imports ?? [], exports: [], refs: [] };
}

function repoOf(files: Record<string, FileSpec>): RepoView {
  const map = new Map(Object.entries(files).map(([path, spec]) => [path, facts(path, spec)]));
  const dirs = new Set(['']);
  for (const path of map.keys()) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  return { files: map, dirs, modules: [], readText: () => null };
}

/** `import spec` or, with names, `from spec import a, b as c`. */
function imp(spec: string, names: string[] = [], extra: Partial<ImportFact> = {}): ImportFact {
  return {
    line: 1,
    spec,
    names: names.map((n) => {
      const [name, alias] = n.split(' as ');
      return alias ? { name: name!, alias } : { name: name! };
    }),
    flags: 0,
    ...extra,
  };
}

const star = (spec: string): ImportFact => imp(spec, [], { flags: EdgeFlag.star });

function link(repo: RepoView, from: string, fact: ImportFact): LinkedImport {
  return pythonResolver.link(from, fact, repo, pythonResolver.prepare(repo));
}

const file = (path: string): Target => ({ t: 'file', path });
const dir = (path: string): Target => ({ t: 'dir', path });
const sym = (path: string, name: string): Target => ({ t: 'sym', file: path, sym: name });
const external = (name: string): Target => ({ t: 'module', name, eco: 'python' });
/** A name that the module has, for itself and for those who import from it. */
const bound = (local: string, to: Target): Binding => ({ local, to, reach: 'both' });

const targets = (l: LinkedImport): Target[] => l.targets.map((t) => t.to);
const resolved = (to: Target) => ({ to, prov: 'resolved' });

describe('source roots', () => {
  it('finds modules from the repository root in a flat layout', () => {
    const repo = repoOf({ 'main.py': {}, 'pkg/__init__.py': {}, 'pkg/a.py': {} });
    expect(link(repo, 'main.py', imp('pkg.a')).targets).toEqual([resolved(file('pkg/a.py'))]);
    expect(targets(link(repo, 'pkg/a.py', imp('pkg')))).toEqual([file('pkg/__init__.py')]);
  });

  it('finds modules under src/', () => {
    const repo = repoOf({ 'tests/test_a.py': {}, 'src/pkg/__init__.py': {}, 'src/pkg/a.py': {} });
    expect(targets(link(repo, 'tests/test_a.py', imp('pkg.a')))).toEqual([file('src/pkg/a.py')]);
  });

  it('takes the directory above the topmost package of a nested project as a root', () => {
    const repo = repoOf({
      'services/api/app/__init__.py': {},
      'services/api/app/core/__init__.py': {},
      'services/api/app/core/db.py': {},
      'services/api/tests/test_db.py': {},
    });
    const want = [file('services/api/app/core/db.py')];
    expect(targets(link(repo, 'services/api/app/core/__init__.py', imp('app.core.db')))).toEqual(want);
    expect(targets(link(repo, 'services/api/tests/test_db.py', imp('app.core.db')))).toEqual(want);
  });

  it('searches the root of the importing file first', () => {
    const repo = repoOf({ 'util.py': {}, 'tools/run.py': {}, 'tools/util.py': {} });
    expect(targets(link(repo, 'tools/run.py', imp('util')))).toEqual([file('tools/util.py')]);
    expect(targets(link(repo, 'util.py', imp('util')))).toEqual([file('util.py')]);
  });

  it('does not put the directory of a loose script on the path of other files', () => {
    const repo = repoOf({ 'main.py': {}, 'examples/logging.py': {} });
    expect(link(repo, 'main.py', imp('logging')).targets).toEqual([{ to: external('logging'), prov: 'syntax' }]);
  });

  it('prefers the root of the same project among equally named packages', () => {
    const repo = repoOf({
      'a/src/pkg/__init__.py': {},
      'a/tests/test_a.py': {},
      'b/src/pkg/__init__.py': {},
      'b/tests/test_b.py': {},
    });
    expect(targets(link(repo, 'a/tests/test_a.py', imp('pkg')))).toEqual([file('a/src/pkg/__init__.py')]);
    expect(targets(link(repo, 'b/tests/test_b.py', imp('pkg')))).toEqual([file('b/src/pkg/__init__.py')]);
  });

  it('accepts a repository root that is itself a package', () => {
    const repo = repoOf({ '__init__.py': {}, 'a.py': {} });
    expect(targets(link(repo, 'a.py', imp('.', ['a'])))).toEqual([file('a.py')]);
    expect(targets(link(repo, 'a.py', imp('.', ['gone'])))).toEqual([file('__init__.py')]);
  });
});

describe('relative imports', () => {
  const repo = repoOf({
    'pkg/__init__.py': {},
    'pkg/top.py': { defs: ['T'] },
    'pkg/sub/__init__.py': {},
    'pkg/sub/mid.py': { defs: ['M'] },
    'pkg/sub/deep/__init__.py': {},
    'pkg/sub/deep/leaf.py': {},
    'pkg/sub/deep/near.py': { defs: ['N'] },
  });
  const from = 'pkg/sub/deep/leaf.py';

  it('resolves each level against the directory of the importing file', () => {
    expect(link(repo, from, imp('.near', ['N'])).targets).toEqual([resolved(sym('pkg/sub/deep/near.py', 'N'))]);
    expect(targets(link(repo, from, imp('..mid', ['M'])))).toEqual([sym('pkg/sub/mid.py', 'M')]);
    expect(targets(link(repo, from, imp('...top', ['T'])))).toEqual([sym('pkg/top.py', 'T')]);
    expect(targets(link(repo, from, imp('...sub.mid', ['M'])))).toEqual([sym('pkg/sub/mid.py', 'M')]);
  });

  it('resolves a bare run of dots to the package and its submodules', () => {
    expect(targets(link(repo, from, imp('.', ['near'])))).toEqual([file('pkg/sub/deep/near.py')]);
    expect(targets(link(repo, from, imp('..', ['deep'])))).toEqual([file('pkg/sub/deep/__init__.py')]);
    expect(targets(link(repo, from, imp('...', ['top'])))).toEqual([file('pkg/top.py')]);
    expect(targets(link(repo, from, imp('..', ['gone'])))).toEqual([file('pkg/sub/__init__.py')]);
  });

  it('leaves a missing module unresolved, keeping the specifier', () => {
    const got = link(repo, from, imp('.gone', ['x', 'y']));
    expect(got.targets).toEqual([
      { to: { t: 'none' }, prov: 'syntax', detail: '.gone' },
      { to: { t: 'none' }, prov: 'syntax', detail: '.gone' },
    ]);
    expect(got.bindings).toEqual([]);
  });

  it('does not climb above the repository root', () => {
    const flat = repoOf({ 'pkg/__init__.py': {}, 'pkg/a.py': {}, 'x.py': {} });
    expect(targets(link(flat, 'pkg/a.py', imp('..', ['x'])))).toEqual([file('x.py')]);
    expect(targets(link(flat, 'pkg/a.py', imp('...', ['x'])))).toEqual([{ t: 'none' }]);
    expect(targets(link(flat, 'x.py', imp('..pkg', ['a'])))).toEqual([{ t: 'none' }]);
  });
});

describe('modules, packages and directories', () => {
  it('takes a module file before a package of the same name', () => {
    const repo = repoOf({ 'main.py': {}, 'a.py': {}, 'a/__init__.py': {} });
    expect(targets(link(repo, 'main.py', imp('a')))).toEqual([file('a.py')]);
  });

  it('targets a directory without __init__.py', () => {
    const repo = repoOf({ 'main.py': {}, 'ns/inner/a.py': { defs: ['A'] } });
    expect(link(repo, 'main.py', imp('ns.inner')).targets).toEqual([resolved(dir('ns/inner'))]);
    expect(targets(link(repo, 'main.py', imp('ns.inner', ['a'])))).toEqual([file('ns/inner/a.py')]);
    expect(targets(link(repo, 'main.py', imp('ns', ['inner'])))).toEqual([dir('ns/inner')]);
    expect(targets(link(repo, 'main.py', imp('ns.inner', ['gone'])))).toEqual([dir('ns/inner')]);
  });

  it('finds a submodule of a directory that is split over two roots', () => {
    const repo = repoOf({
      'one/ns/a.py': {},
      'one/app/__init__.py': {},
      'two/ns/b.py': {},
      'two/app2/__init__.py': {},
      'main.py': {},
    });
    expect(targets(link(repo, 'main.py', imp('ns.b')))).toEqual([file('two/ns/b.py')]);
    expect(targets(link(repo, 'main.py', imp('ns', ['b'])))).toEqual([file('two/ns/b.py')]);
  });

  it('does not take a directory without Python files for a module', () => {
    const repo = repoOf({ 'main.py': {}, 'docker/Dockerfile': {} });
    expect(targets(link(repo, 'main.py', imp('docker')))).toEqual([external('docker')]);
  });

  it('takes a real package over a bare directory found in an earlier root', () => {
    const repo = repoOf({ 'tests/conftest.py': {}, 'tests/pkg/helpers.py': {}, 'pkg/__init__.py': {} });
    expect(targets(link(repo, 'tests/conftest.py', imp('pkg')))).toEqual([file('pkg/__init__.py')]);
  });
});

describe('from package import name', () => {
  it('takes a submodule, a subpackage or a declaration', () => {
    const repo = repoOf({
      'main.py': {},
      'pkg/__init__.py': { defs: ['mod', 'Client', 'Client.send'] },
      'pkg/mod.py': {},
      'pkg/sub/__init__.py': {},
    });
    const got = link(repo, 'main.py', imp('pkg', ['mod', 'sub as s', 'Client', 'send']));
    expect(targets(got)).toEqual([
      file('pkg/mod.py'),
      file('pkg/sub/__init__.py'),
      sym('pkg/__init__.py', 'Client'),
      file('pkg/__init__.py'),
    ]);
    expect(got.bindings).toEqual([
      bound('mod', file('pkg/mod.py')),
      bound('s', file('pkg/sub/__init__.py')),
      bound('Client', sym('pkg/__init__.py', 'Client')),
      bound('send', file('pkg/__init__.py')),
    ]);
  });

  it('looks for submodules only in packages', () => {
    const repo = repoOf({ 'main.py': {}, 'a.py': {}, 'a/b.py': {} });
    expect(targets(link(repo, 'main.py', imp('a', ['b'])))).toEqual([file('a.py')]);
  });

  it('marks a name declared several times as a guess', () => {
    const repo = repoOf({ 'main.py': {}, 'a.py': { defs: ['f', 'f'] } });
    const { targets, bindings } = link(repo, 'main.py', imp('a', ['f']));
    expect(targets).toEqual([{ to: sym('a.py', 'f'), prov: 'heuristic' }]);
    expect(bindings).toEqual([{ ...bound('f', sym('a.py', 'f')), prov: 'heuristic' }]);
  });
});

describe('re-exports', () => {
  it('follows a name re-exported twice through __init__.py', () => {
    const repo = repoOf({
      'main.py': {},
      'pkg/__init__.py': { imports: [imp('.sub', ['Impl as Public'])] },
      'pkg/sub/__init__.py': { imports: [imp('.impl', ['Impl'])] },
      'pkg/sub/impl.py': { defs: ['Impl'] },
    });
    const got = link(repo, 'main.py', imp('pkg', ['Public']));
    expect(got.targets).toEqual([resolved(sym('pkg/sub/impl.py', 'Impl'))]);
    expect(got.bindings).toEqual([bound('Public', sym('pkg/sub/impl.py', 'Impl'))]);
  });

  it('follows absolute re-exports and re-exported modules', () => {
    const repo = repoOf({
      'main.py': {},
      'pkg/__init__.py': {
        imports: [imp('pkg.impl', ['A']), imp('pkg.impl', [], { alias: 'engine' }), imp('pkg.sub.x'), imp('.', ['impl as i'])],
      },
      'pkg/impl.py': { defs: ['A'] },
      'pkg/sub/x.py': {},
    });
    expect(targets(link(repo, 'main.py', imp('pkg', ['A', 'engine', 'pkg', 'i'])))).toEqual([
      sym('pkg/impl.py', 'A'),
      file('pkg/impl.py'),
      file('pkg/__init__.py'),
      file('pkg/impl.py'),
    ]);
  });

  it('follows star imports, after explicit ones', () => {
    const repo = repoOf({
      'main.py': {},
      'pkg/__init__.py': { imports: [imp('.first', ['A']), star('.api')] },
      'pkg/first.py': { defs: ['A'] },
      'pkg/api.py': { imports: [star('.impl')], defs: ['A'] },
      'pkg/impl.py': { defs: ['B'] },
    });
    expect(targets(link(repo, 'main.py', imp('pkg', ['A', 'B', 'C'])))).toEqual([
      sym('pkg/first.py', 'A'),
      sym('pkg/impl.py', 'B'),
      file('pkg/__init__.py'),
    ]);
  });

  it('takes the last of repeated bindings', () => {
    const repo = repoOf({
      'main.py': {},
      'pkg/__init__.py': { imports: [imp('._fast', ['f']), imp('._slow', ['f']), star('._fast'), star('._slow')] },
      'pkg/_fast.py': { defs: ['f', 'g'] },
      'pkg/_slow.py': { defs: ['f', 'g'] },
    });
    expect(targets(link(repo, 'main.py', imp('pkg', ['f', 'g'])))).toEqual([
      sym('pkg/_slow.py', 'f'),
      sym('pkg/_slow.py', 'g'),
    ]);
  });

  it('ignores imports inside functions, which bind nothing in the module', () => {
    const repo = repoOf({
      'main.py': {},
      'a.py': { imports: [imp('b', ['B'], { flags: EdgeFlag.lazy })] },
      'b.py': { defs: ['B'] },
    });
    expect(targets(link(repo, 'main.py', imp('a', ['B'])))).toEqual([file('a.py')]);
  });

  it('gives the names of an import inside a function to nobody: they are not those of the module', () => {
    const repo = repoOf({ 'a.py': {}, 'b.py': { defs: ['B'] } });
    const inside = { flags: EdgeFlag.lazy };
    expect(link(repo, 'a.py', imp('b', ['B'], inside)).bindings).toEqual([{ local: 'B', to: sym('b.py', 'B') }]);
    expect(link(repo, 'a.py', imp('b', [], inside)).bindings).toEqual([{ local: 'b', to: file('b.py') }]);
  });

  it('keeps a re-exported external name external', () => {
    const repo = repoOf({ 'main.py': {}, 'a.py': { imports: [imp('requests.adapters', ['HTTPAdapter'])] } });
    expect(link(repo, 'main.py', imp('a', ['HTTPAdapter'])).targets).toEqual([
      { to: external('requests'), prov: 'syntax' },
    ]);
  });

  it('terminates on a cycle and falls back to the module', () => {
    const repo = repoOf({
      'main.py': {},
      'a.py': { imports: [imp('b', ['x']), star('b')] },
      'b.py': { imports: [imp('a', ['x']), star('a')] },
    });
    expect(targets(link(repo, 'main.py', imp('a', ['x'])))).toEqual([file('a.py')]);
  });

  it('follows at most eight hops', () => {
    const chain = (hops: number): RepoView => {
      const files: Record<string, FileSpec> = { 'main.py': {}, [`m${hops}.py`]: { defs: ['X'] } };
      for (let i = 0; i < hops; i++) files[`m${i}.py`] = { imports: [imp(`m${i + 1}`, ['X'])] };
      return repoOf(files);
    };
    expect(targets(link(chain(8), 'main.py', imp('m0', ['X'])))).toEqual([sym('m8.py', 'X')]);
    expect(targets(link(chain(9), 'main.py', imp('m0', ['X'])))).toEqual([file('m0.py')]);
  });
});

describe('import a.b.c', () => {
  const repo = repoOf({ 'main.py': {}, 'a/__init__.py': {}, 'a/b/__init__.py': {}, 'a/b/c.py': {} });

  it('targets the whole path and binds the top package and every longer prefix', () => {
    const got = link(repo, 'main.py', imp('a.b.c'));
    expect(got.targets).toEqual([resolved(file('a/b/c.py'))]);
    expect(got.bindings).toEqual([
      bound('a', file('a/__init__.py')),
      bound('a.b', file('a/b/__init__.py')),
      bound('a.b.c', file('a/b/c.py')),
    ]);
  });

  it('binds the prefixes of a three-level package to their __init__.py', () => {
    const deep = repoOf({ 'main.py': {}, 'a/__init__.py': {}, 'a/b/__init__.py': {}, 'a/b/c/__init__.py': {} });
    const got = link(deep, 'main.py', imp('a.b.c'));
    expect(got.targets).toEqual([resolved(file('a/b/c/__init__.py'))]);
    expect(got.bindings).toEqual([
      bound('a', file('a/__init__.py')),
      bound('a.b', file('a/b/__init__.py')),
      bound('a.b.c', file('a/b/c/__init__.py')),
    ]);
  });

  it('binds a namespace package in the middle to its directory', () => {
    const ns = repoOf({ 'main.py': {}, 'a/__init__.py': {}, 'a/ns/c.py': {} });
    const got = link(ns, 'main.py', imp('a.ns.c'));
    expect(got.targets).toEqual([resolved(file('a/ns/c.py'))]);
    expect(got.bindings).toEqual([
      bound('a', file('a/__init__.py')),
      bound('a.ns', dir('a/ns')),
      bound('a.ns.c', file('a/ns/c.py')),
    ]);
  });

  it('binds the alias to the whole module', () => {
    const got = link(repo, 'main.py', imp('a.b.c', [], { alias: 'z' }));
    expect(got.targets).toEqual([resolved(file('a/b/c.py'))]);
    expect(got.bindings).toEqual([bound('z', file('a/b/c.py'))]);
  });

  it('targets the deepest module found and binds no prefix that does not resolve', () => {
    const got = link(repo, 'main.py', imp('a.b.gone'));
    expect(got.targets).toEqual([resolved(file('a/b/__init__.py'))]);
    expect(got.bindings).toEqual([
      bound('a', file('a/__init__.py')),
      bound('a.b', file('a/b/__init__.py')),
    ]);
  });

  it('does not bind an alias to a parent of the module that is missing', () => {
    expect(link(repo, 'main.py', imp('a.b.gone', [], { alias: 'z' })).bindings).toEqual([]);
  });

  it('binds an external module by its first segment', () => {
    expect(link(repo, 'main.py', imp('os.path')).bindings).toEqual([bound('os', external('os'))]);
    expect(link(repo, 'main.py', imp('numpy.linalg', [], { alias: 'la' })).bindings).toEqual([
      bound('la', external('numpy')),
    ]);
  });
});

describe('star imports', () => {
  const repo = repoOf({ 'main.py': {}, 'pkg/__init__.py': {}, 'pkg/a.py': {} });

  it('targets the module and binds every name of it', () => {
    const got = link(repo, 'main.py', star('pkg.a'));
    expect(got.targets).toEqual([resolved(file('pkg/a.py'))]);
    expect(got.bindings).toEqual([bound('*', file('pkg/a.py'))]);
  });

  it('gives no binding when the module is not in the repository', () => {
    expect(link(repo, 'main.py', star('tkinter'))).toEqual({
      targets: [{ to: external('tkinter'), prov: 'syntax' }],
      bindings: [],
    });
    expect(link(repo, 'pkg/a.py', star('.gone'))).toEqual({
      targets: [{ to: { t: 'none' }, prov: 'syntax', detail: '.gone' }],
      bindings: [],
    });
  });
});

describe('absolute imports outside the repository', () => {
  const repo = repoOf({ 'main.py': {}, 'pkg/__init__.py': {} });

  it('are external packages named by the first segment', () => {
    const got = link(repo, 'main.py', imp('rich.console', ['Console', 'Group as G']));
    expect(got.targets).toEqual([
      { to: external('rich'), prov: 'syntax' },
      { to: external('rich'), prov: 'syntax' },
    ]);
    expect(got.bindings).toEqual([
      bound('Console', external('rich')),
      bound('G', external('rich')),
    ]);
    expect(targets(link(repo, 'main.py', imp('os.path')))).toEqual([external('os')]);
  });

  it('include a module that a package of the repository does not have', () => {
    expect(targets(link(repo, 'main.py', imp('pkg._compiled', ['x'])))).toEqual([external('pkg')]);
  });
});
