import { describe, expect, it } from 'vitest';
import { readNpmModules } from '../../src/core/manifests/npm.ts';
import type { FileFacts } from '../../src/core/types.ts';

const facts: FileFacts = { v: 1, lang: '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [] };

function read(sources: Record<string, string | object>) {
  const text = new Map(Object.entries(sources).map(([path, body]) => [path, typeof body === 'string' ? body : JSON.stringify(body)]));
  const files = new Map([...text.keys()].map((path) => [path, facts]));
  return readNpmModules(files, (path) => text.get(path) ?? null).sort((a, b) => (a.root < b.root ? -1 : 1));
}

const names = (sources: Record<string, string | object>) => read(sources).map((module) => [module.name, module.root]);

describe('readNpmModules', () => {
  it('makes the root package a module with its dependency names, sorted and unique', () => {
    expect(
      read({
        'package.json': {
          name: 'app',
          dependencies: { zod: '^3', '@scope/a': '1' },
          devDependencies: { vitest: '5', zod: '^3' },
          peerDependencies: { react: '*' },
          optionalDependencies: { fsevents: '2' },
          bundleDependencies: ['ignored'],
        },
      }),
    ).toEqual([{ name: 'app', root: '', eco: 'npm', manifest: 'package.json', deps: ['@scope/a', 'fsevents', 'react', 'vitest', 'zod'] }]);
  });

  it('does not count a nested package.json outside every workspace', () => {
    expect(names({ 'package.json': { name: 'app' }, 'examples/demo/package.json': { name: 'demo' } })).toEqual([['app', '']]);
  });

  it('expands a workspaces array', () => {
    expect(
      names({
        'package.json': { workspaces: ['packages/*', 'tools/cli'] },
        'packages/a/package.json': { name: '@w/a' },
        'packages/a/fixtures/package.json': { name: 'fixture' },
        'packages/b/index.js': '',
        'packages/c/package.json': { private: true },
        'tools/cli/package.json': { name: 'cli' },
      }),
    ).toEqual([['@w/a', 'packages/a'], ['cli', 'tools/cli']]);
  });

  it('expands the object form of workspaces', () => {
    expect(names({ 'package.json': { name: 'r', workspaces: { packages: ['libs/**'] } }, 'libs/x/y/package.json': { name: 'y' } })).toEqual([['r', ''], ['y', 'libs/x/y']]);
  });

  it('applies negated patterns, wherever they stand', () => {
    expect(
      names({
        'package.json': { workspaces: ['!**/test/**', 'packages/**', '!packages/private'] },
        'packages/a/package.json': { name: 'a' },
        'packages/a/test/package.json': { name: 't' },
        'packages/private/package.json': { name: 'p' },
      }),
    ).toEqual([['a', 'packages/a']]);
  });

  it('reads the packages list of pnpm-workspace.yaml and nothing else', () => {
    const yaml = [
      '# workspace',
      'packages:',
      "  - 'packages/*'   # quoted",
      '  # a comment inside the list',
      '',
      '  - "apps/web"',
      '  - tools/* # plain',
      "  - '!packages/skip'",
      'catalog:',
      '  - other/*',
      '',
    ].join('\r\n');
    expect(
      names({
        'pnpm-workspace.yaml': yaml,
        'package.json': { name: 'root' },
        'packages/a/package.json': { name: 'a' },
        'packages/skip/package.json': { name: 'skip' },
        'apps/web/package.json': { name: 'web' },
        'tools/t/package.json': { name: 't' },
        'other/o/package.json': { name: 'o' },
      }),
    ).toEqual([['root', ''], ['web', 'apps/web'], ['a', 'packages/a'], ['t', 'tools/t']]);
  });

  it('accepts a list that is not indented', () => {
    expect(names({ 'pnpm-workspace.yaml': 'packages:\n- pkg\n', 'pkg/package.json': { name: 'p' } })).toEqual([['p', 'pkg']]);
  });

  it('does not list the root twice when a pattern matches it', () => {
    expect(names({ 'package.json': { name: 'r', workspaces: ['.', '**'] } })).toEqual([['r', '']]);
  });

  it('yields nothing, without throwing, for manifests it cannot understand', () => {
    for (const body of ['{ broken', 'null', '[]', '"text"', '{"name": 5}', '{"name": ""}', '{"name": "\\ud800"}']) {
      expect(read({ 'package.json': body })).toEqual([]);
    }
    expect(names({ 'package.json': { name: 'r', workspaces: [1, null], dependencies: 'x' } })).toEqual([['r', '']]);
    expect(read({ 'package.json': { name: 'r', dependencies: ['x'], devDependencies: null } })[0]!.deps).toEqual([]);
  });

  it('tolerates a byte order mark', () => {
    expect(names({ 'package.json': '\uFEFF{"name": "bom"}' })).toEqual([['bom', '']]);
  });

  it('reads only manifests that are among the files', () => {
    const readText = () => JSON.stringify({ name: 'ghost' });
    expect(readNpmModules(new Map(), readText)).toEqual([]);
  });

  it('treats a package.json with no package.json above it as a root: its name and workspaces', () => {
    expect(
      names({
        'README.md': '',
        'web/package.json': { name: 'web', workspaces: ['packages/*', '!packages/skip'] },
        'web/packages/a/package.json': { name: 'a' },
        'web/packages/skip/package.json': { name: 'skip' },
        'web/examples/demo/package.json': { name: 'demo' },
        'packages/outside/package.json': { name: 'outside' },
      }),
    ).toEqual([['outside', 'packages/outside'], ['web', 'web'], ['a', 'web/packages/a']]);
  });

  it('reads the pnpm-workspace.yaml next to each root, relative to its directory', () => {
    expect(
      names({
        'js/package.json': { name: 'js' },
        'js/pnpm-workspace.yaml': 'packages:\n  - "apps/*"\n',
        'js/apps/x/package.json': { name: 'x' },
        'js/other/y/package.json': { name: 'y' },
      }),
    ).toEqual([['js', 'js'], ['x', 'js/apps/x']]);
  });

  it('lets a root without a readable name or manifest still hold the packages below it', () => {
    expect(names({ 'web/package.json': '{ broken', 'web/demo/package.json': { name: 'demo' } })).toEqual([]);
    expect(names({ 'web/package.json': { private: true, workspaces: ['demo'] }, 'web/demo/package.json': { name: 'demo' } })).toEqual([['demo', 'web/demo']]);
  });

  it('does not list a nested root twice when its patterns match its own directory', () => {
    expect(names({ 'web/package.json': { name: 'w', workspaces: ['.', '**'] } })).toEqual([['w', 'web']]);
  });

  it('keeps reading the repository-root pnpm-workspace.yaml when no package.json lies next to it', () => {
    expect(
      names({
        'pnpm-workspace.yaml': 'packages:\n- "apps/**"\n',
        'apps/a/package.json': { name: 'a' },
        'apps/a/nested/package.json': { name: 'nested' },
      }),
    ).toEqual([['a', 'apps/a'], ['nested', 'apps/a/nested']]);
  });

  it('expands brace alternatives in workspace patterns', () => {
    expect(
      names({
        'package.json': { workspaces: ['packages/{a,b}', 'apps/{web,admin}/*'] },
        'packages/a/package.json': { name: 'a' },
        'packages/b/package.json': { name: 'b' },
        'packages/c/package.json': { name: 'c' },
        'apps/web/one/package.json': { name: 'one' },
        'apps/admin/two/package.json': { name: 'two' },
        'apps/docs/three/package.json': { name: 'three' },
      }),
    ).toEqual([['two', 'apps/admin/two'], ['one', 'apps/web/one'], ['a', 'packages/a'], ['b', 'packages/b']]);
  });
});
