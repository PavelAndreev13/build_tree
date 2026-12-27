import { describe, expect, it } from 'vitest';
import { goResolver } from '../../src/core/link/resolvers/go.ts';
import { EdgeFlag } from '../../src/core/types.ts';
import type { FileFacts, ImportFact, LinkedImport, ModuleFact, RepoView, Target } from '../../src/core/types.ts';

const facts = (lang: string, pkg?: string): FileFacts => ({
  v: 1, lang, loc: 1, errors: 0, defs: [], imports: [], exports: [], refs: [], ...(pkg === undefined ? {} : { pkg }),
});
const go = (pkg?: string): FileFacts => facts('go', pkg);
const other = (): FileFacts => facts('');

const goModule = (name: string, root: string, deps: string[] = []): ModuleFact => ({
  name, root, eco: 'go', manifest: root === '' ? 'go.mod' : `${root}/go.mod`, deps,
});

function repoOf(files: Record<string, FileFacts>, modules: ModuleFact[] = [], texts: Record<string, string> = {}): RepoView {
  const all = new Map(Object.entries(files));
  for (const path of Object.keys(texts)) if (!all.has(path)) all.set(path, other());
  const dirs = new Set(['']);
  for (const path of all.keys()) {
    const parts = path.split('/').slice(0, -1);
    for (let n = 1; n <= parts.length; n++) dirs.add(parts.slice(0, n).join('/'));
  }
  return { files: all, dirs, modules, readText: (path) => texts[path] ?? null };
}

const importOf = (spec: string, alias?: string, flags = 0): ImportFact => ({
  line: 3, spec, names: [], flags, ...(alias === undefined ? {} : { alias }),
});

function link(repo: RepoView, spec: string, alias?: string, from = 'main.go'): LinkedImport {
  return goResolver.link(from, importOf(spec, alias), repo, goResolver.prepare(repo));
}

const dir = (path: string): Target => ({ t: 'dir', path });
const external = (name: string): Target => ({ t: 'module', name, eco: 'go' });
const inRepo = (path: string) => [{ to: dir(path), prov: 'resolved' }];
const outside = (name: string, spec = name) => [{ to: external(name), prov: 'syntax', ...(name === spec ? {} : { detail: spec }) }];
const missing = (spec: string) => [{ to: { t: 'none' }, prov: 'syntax', detail: spec }];

it('has the id that language.json names', () => {
  expect(goResolver.id).toBe('go');
});

describe('imports of the repository', () => {
  const rootRepo = repoOf(
    { 'main.go': go('main'), 'doc.go': go('report'), 'internal/render/render.go': go('render') },
    [goModule('example.com/report', '')],
  );

  it('resolves a directory of a module at the repository root', () => {
    expect(link(rootRepo, 'example.com/report/internal/render')).toEqual({
      targets: inRepo('internal/render'),
      bindings: [{ local: 'render', to: dir('internal/render') }],
    });
  });

  it('resolves the root package', () => {
    const repo = repoOf({ 'lib.go': go('report'), 'cmd/x/main.go': go('main') }, [goModule('example.com/report', '')]);
    expect(link(repo, 'example.com/report', undefined, 'cmd/x/main.go').targets).toEqual(inRepo(''));
  });

  it('resolves a directory of a module in a sub-directory', () => {
    const repo = repoOf(
      { 'services/api/server.go': go('api'), 'services/api/auth/auth.go': go('auth') },
      [goModule('example.com/api', 'services/api')],
    );
    expect(link(repo, 'example.com/api/auth').targets).toEqual(inRepo('services/api/auth'));
    expect(link(repo, 'example.com/api').targets).toEqual(inRepo('services/api'));
  });

  it('takes the longest module path when one is a prefix of another', () => {
    const repo = repoOf(
      { 'a.go': go('a'), 'sub/x/decoy.go': go('x'), 'mods/sub/x/x.go': go('x'), 'mods/sub/sub.go': go('sub') },
      [goModule('example.com/a', ''), goModule('example.com/a/sub', 'mods/sub')],
    );
    expect(link(repo, 'example.com/a/sub/x').targets).toEqual(inRepo('mods/sub/x'));
    expect(link(repo, 'example.com/a/sub').targets).toEqual(inRepo('mods/sub'));
  });

  it('matches a module path on whole segments only', () => {
    const repo = repoOf({ 'a.go': go('a'), 'b/x/x.go': go('x') }, [goModule('example.com/a', '')]);
    expect(link(repo, 'example.com/ab/x').targets).toEqual(outside('example.com/ab/x'));
  });

  it('matches a module that was renamed to keep module names unique', () => {
    const repo = repoOf({ 'go/util/util.go': go('util') }, [goModule('example.com/a+go', 'go')]);
    expect(link(repo, 'example.com/a/util').targets).toEqual(inRepo('go/util'));
  });

  it('prefers the copy that holds the importing file among modules with the same path', () => {
    const repo = repoOf(
      { 'u/u.go': go('u'), 'copy/u/u.go': go('u'), 'copy/main.go': go('main') },
      [goModule('example.com/a', ''), goModule('example.com/a+go', 'copy')],
    );
    expect(link(repo, 'example.com/a/u', undefined, 'copy/main.go').targets).toEqual(inRepo('copy/u'));
    expect(link(repo, 'example.com/a/u', undefined, 'u/u.go').targets).toEqual(inRepo('u'));
  });

  it.each([
    ['the directory does not exist', 'example.com/a/gone'],
    ['the directory holds no Go file', 'example.com/a/assets'],
    ['only a sub-directory holds Go files', 'example.com/a/deep'],
  ])('is unresolved, not external, when %s', (_case, spec) => {
    const repo = repoOf(
      { 'a.go': go('a'), 'assets/logo.svg': other(), 'deep/er/er.go': go('er') },
      [goModule('example.com/a', '', ['example.com/a/gone'])],
    );
    expect(link(repo, spec).targets).toEqual(missing(spec));
  });

  it('hides namesakes behind a binding with no target when the import is unresolved', () => {
    const repo = repoOf({ 'a.go': go('a') }, [goModule('example.com/a', '')]);
    expect(link(repo, 'example.com/a/gone').bindings).toEqual([{ local: 'gone', to: { t: 'none' } }]);
    expect(link(repo, 'example.com/a/gone', 'g').bindings).toEqual([{ local: 'g', to: { t: 'none' } }]);
  });
});

describe('standard library and third-party imports', () => {
  const repo = repoOf(
    { 'main.go': go('main') },
    [goModule('example.com/a', '', ['github.com/go-chi/chi/v5', 'golang.org/x/net', 'gopkg.in/yaml.v3', 'k8s.io/api'])],
  );

  it.each([
    ['fmt', 'fmt'],
    ['net/http', 'http'],
    ['math/rand/v2', 'rand'],
  ])('names a standard library package by its specifier: %s', (spec, local) => {
    expect(link(repo, spec)).toEqual({ targets: outside(spec), bindings: [{ local, to: external(spec) }] });
  });

  it('turns import "C" into the external package C', () => {
    expect(link(repo, 'C')).toEqual({ targets: outside('C'), bindings: [{ local: 'C', to: external('C') }] });
  });

  it('names a third-party import after its require line and keeps the longer specifier as detail', () => {
    expect(link(repo, 'golang.org/x/net/html/atom')).toEqual({
      targets: outside('golang.org/x/net', 'golang.org/x/net/html/atom'),
      bindings: [{ local: 'atom', to: external('golang.org/x/net') }],
    });
    expect(link(repo, 'golang.org/x/net').targets).toEqual(outside('golang.org/x/net'));
  });

  it('takes three segments when no require line matches', () => {
    expect(link(repo, 'github.com/pkg/errors/internal/x')).toEqual({
      targets: outside('github.com/pkg/errors', 'github.com/pkg/errors/internal/x'),
      bindings: [{ local: 'x', to: external('github.com/pkg/errors') }],
    });
    expect(link(repo, 'go.uber.org/zap').targets).toEqual(outside('go.uber.org/zap'));
  });

  it('matches a require path on whole segments only', () => {
    expect(link(repo, 'golang.org/x/network/y').targets).toEqual(outside('golang.org/x/network', 'golang.org/x/network/y'));
  });

  it('takes the longest of nested require paths', () => {
    const nested = repoOf({ 'main.go': go('main') }, [
      goModule('example.com/a', '', ['github.com/o/r/sub/v2', 'github.com/o/r']),
    ]);
    expect(link(nested, 'github.com/o/r/sub/v2/x').targets).toEqual(outside('github.com/o/r/sub/v2', 'github.com/o/r/sub/v2/x'));
  });

  it('skips the major version segment when it names the package', () => {
    expect(link(repo, 'github.com/go-chi/chi/v5')).toEqual({
      targets: outside('github.com/go-chi/chi/v5'),
      bindings: [{ local: 'chi', to: external('github.com/go-chi/chi/v5') }],
    });
    expect(link(repo, 'github.com/go-chi/chi/v5/middleware').bindings).toEqual([
      { local: 'middleware', to: external('github.com/go-chi/chi/v5') },
    ]);
  });

  it('keeps v1: it is a package directory, not a major version suffix', () => {
    expect(link(repo, 'k8s.io/api/core/v1').bindings).toEqual([{ local: 'v1', to: external('k8s.io/api') }]);
  });

  it('cuts the version off a gopkg.in path', () => {
    expect(link(repo, 'gopkg.in/yaml.v3')).toEqual({
      targets: outside('gopkg.in/yaml.v3'),
      bindings: [{ local: 'yaml', to: external('gopkg.in/yaml.v3') }],
    });
  });

  it('uses the require lines of the module that owns the importing file', () => {
    const two = repoOf({ 'main.go': go('main'), 'tool/main.go': go('main'), 'tool/sub/s.go': go('sub') }, [
      goModule('example.com/a', '', ['host.org/group/sub/project']),
      goModule('example.com/tool', 'tool', ['host.org/group']),
    ]);
    const spec = 'host.org/group/sub/project/pkg';
    expect(link(two, spec, undefined, 'main.go').targets).toEqual(outside('host.org/group/sub/project', spec));
    expect(link(two, spec, undefined, 'tool/sub/s.go').targets).toEqual(outside('host.org/group', spec));
  });

  it('uses every require line for a file outside all modules', () => {
    const repo = repoOf({ 'scripts/gen.go': go('main') }, [goModule('example.com/a', 'svc', ['host.org/a/b/c'])]);
    expect(link(repo, 'host.org/a/b/c/d', undefined, 'scripts/gen.go').targets).toEqual(
      outside('host.org/a/b/c', 'host.org/a/b/c/d'),
    );
  });

  it.each(['', './local', '../up', '.', '..'])('leaves the specifier "%s" unresolved', (spec) => {
    expect(link(repo, spec).targets).toEqual(missing(spec));
  });
});

describe('bindings', () => {
  const repo = repoOf({ 'main.go': go('main'), 'pkg/render/r.go': go('render') }, [goModule('example.com/a', '')]);
  const spec = 'example.com/a/pkg/render';

  it('uses the alias', () => {
    expect(link(repo, spec, 'r')).toEqual({ targets: inRepo('pkg/render'), bindings: [{ local: 'r', to: dir('pkg/render') }] });
    expect(link(repo, 'encoding/json', 'j').bindings).toEqual([{ local: 'j', to: external('encoding/json') }]);
  });

  it('gives no binding for a blank import but keeps the edge', () => {
    expect(link(repo, spec, '_')).toEqual({ targets: inRepo('pkg/render'), bindings: [] });
    expect(link(repo, 'net/http/pprof', '_')).toEqual({ targets: outside('net/http/pprof'), bindings: [] });
  });

  it('binds every name for a dot import', () => {
    const state = goResolver.prepare(repo);
    expect(goResolver.link('main.go', importOf(spec, '.', EdgeFlag.star), repo, state)).toEqual({
      targets: inRepo('pkg/render'),
      bindings: [{ local: '*', to: dir('pkg/render') }],
    });
    expect(goResolver.link('main.go', importOf('strings', '.', EdgeFlag.star), repo, state).bindings).toEqual([
      { local: '*', to: external('strings') },
    ]);
  });
});

describe('the package name of a directory of the repository', () => {
  const localName = (files: Record<string, FileFacts>): string | undefined => {
    const repo = repoOf(files, [goModule('example.com/a', '')]);
    return link(repo, 'example.com/a/go-yaml.v2').bindings[0]?.local;
  };

  it('is the pkg its files declare, not the directory name', () => {
    expect(localName({ 'go-yaml.v2/a.go': go('yaml') })).toBe('yaml');
  });

  it('ignores test files', () => {
    expect(
      localName({ 'go-yaml.v2/a_test.go': go('yaml_test'), 'go-yaml.v2/b_test.go': go('yaml_test'), 'go-yaml.v2/c.go': go('yaml') }),
    ).toBe('yaml');
  });

  it('ignores a program or documentation file kept beside the library', () => {
    expect(localName({ 'go-yaml.v2/doc.go': go('documentation'), 'go-yaml.v2/gen.go': go('main'), 'go-yaml.v2/y.go': go('yaml') })).toBe(
      'yaml',
    );
    expect(localName({ 'go-yaml.v2/gen.go': go('main') })).toBe('main');
  });

  it('is the most frequent one, then the first in name order, whatever the order of the files', () => {
    expect(localName({ 'go-yaml.v2/a.go': go('aaa'), 'go-yaml.v2/b.go': go('zzz'), 'go-yaml.v2/c.go': go('zzz') })).toBe('zzz');
    expect(localName({ 'go-yaml.v2/a.go': go('zzz'), 'go-yaml.v2/b.go': go('aaa') })).toBe('aaa');
  });

  it('falls back to the path when no file declares one', () => {
    expect(localName({ 'go-yaml.v2/a.go': go() })).toBe('go-yaml');
    expect(localName({ 'go-yaml.v2/a_test.go': go('yaml_test') })).toBe('go-yaml');
  });
});

describe('go.mod files read by the resolver itself', () => {
  const rootMod = [
    '// The service.',
    'module example.com/svc // trailing comment',
    '',
    'go 1.24',
    '',
    'require host.org/single/line/mod/v2 v2.0.0',
    '',
    'require (',
    '\thost.org/block/deep/mod v1.0.0',
    '\t"host.org/quoted/deep/mod" v1.0.0',
    '\thost.org/indirect/deep/mod v1.0.0 // indirect',
    ')',
    '',
    'replace (',
    '\thost.org/replaced/deep/mod => ../x',
    ')',
  ].join('\n');
  const files = { 'main.go': go('main'), 'render/r.go': go('render'), 'tools/gen/g.go': go('gen') };
  const texts = { 'go.mod': rootMod, 'tools/go.mod': 'module "example.com/tools"\r\n', 'broken/go.mod': 'require (' };
  const npm: ModuleFact = { name: 'web', root: 'web', eco: 'npm', manifest: 'web/package.json', deps: [] };

  it('finds the modules when the repository view has no Go module', () => {
    const repo = repoOf(files, [npm], texts);
    expect(link(repo, 'example.com/svc/render').targets).toEqual(inRepo('render'));
    expect(link(repo, 'example.com/tools/gen').targets).toEqual(inRepo('tools/gen'));
  });

  it.each([
    'host.org/single/line/mod/v2',
    'host.org/block/deep/mod',
    'host.org/quoted/deep/mod',
    'host.org/indirect/deep/mod',
  ])('reads the require line of %s', (path) => {
    expect(link(repoOf(files, [], texts), `${path}/sub`).targets).toEqual(outside(path, `${path}/sub`));
  });

  it('does not take a replace line for a require line', () => {
    const spec = 'host.org/replaced/deep/mod';
    expect(link(repoOf(files, [], texts), spec).targets).toEqual(outside('host.org/replaced/deep', spec));
  });

  it('answers the same when the modules come from the repository view, indirect lines included', () => {
    const modules = [goModule('example.com/svc', '', ['host.org/block/deep/mod']), goModule('example.com/tools', 'tools')];
    const spec = 'host.org/indirect/deep/mod/sub';
    expect(link(repoOf(files, modules, texts), spec)).toEqual(link(repoOf(files, [], texts), spec));
    expect(link(repoOf(files, modules, texts), 'example.com/svc/render').targets).toEqual(inRepo('render'));
  });

  it('takes a repository without any go.mod as having no modules', () => {
    expect(link(repoOf(files), 'example.com/svc/render').targets).toEqual(outside('example.com/svc/render'));
  });
});
