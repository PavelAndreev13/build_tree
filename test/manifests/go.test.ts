import { describe, expect, it } from 'vitest';
import { readGoModules } from '../../src/core/manifests/go.ts';
import type { FileFacts } from '../../src/core/types.ts';

const facts: FileFacts = { v: 1, lang: '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [] };

function read(sources: Record<string, string>) {
  const files = new Map(Object.keys(sources).map((path) => [path, facts]));
  return readGoModules(files, (path) => sources[path] ?? null);
}

describe('readGoModules', () => {
  it('reads the module path and both forms of require', () => {
    const out = read({
      'go.mod': [
        'module example.com/app',
        '',
        'go 1.22',
        '',
        'require github.com/pkg/errors v0.9.1',
        '',
        'require (',
        '\tgolang.org/x/sync v0.7.0 // a note',
        '\tgithub.com/google/uuid v1.6.0',
        ')',
      ].join('\n'),
    });
    expect(out).toEqual([
      {
        name: 'example.com/app',
        root: '',
        eco: 'go',
        manifest: 'go.mod',
        deps: ['github.com/google/uuid', 'github.com/pkg/errors', 'golang.org/x/sync'],
      },
    ]);
  });

  it('leaves out indirect requirements in both forms', () => {
    const out = read({
      'go.mod': [
        'module m',
        'require a.io/one v1.0.0 // indirect',
        'require a.io/two v1.0.0 //indirect; kept for a reason',
        'require (',
        '\ta.io/three v1.0.0 // indirect',
        '\ta.io/four v1.0.0 // indirectly used',
        ')',
      ].join('\n'),
    });
    expect(out[0]!.deps).toEqual(['a.io/four']);
  });

  it('takes dependencies from require only', () => {
    const out = read({
      'go.mod': [
        'module m',
        'replace a.io/old => a.io/new v1.0.0',
        'replace (',
        '\ta.io/x v1.0.0 => ../x',
        ')',
        'exclude (',
        '\ta.io/bad v1.0.0',
        ')',
        'retract v1.0.1',
        'require(',
        '\ta.io/good v1.0.0',
        '\ta.io/good v1.1.0',
        ')',
      ].join('\n'),
    });
    expect(out[0]!.deps).toEqual(['a.io/good']);
  });

  it('ignores commented lines, accepts quoted paths and the block form of module', () => {
    const out = read({
      'svc/api/go.mod': ['// module wrong', 'module (', '\t"example.com/api" // the api', ')', '// require a.io/no v1', 'require "a.io/quoted" v1.0.0', ''].join('\r\n'),
    });
    expect(out).toEqual([{ name: 'example.com/api', root: 'svc/api', eco: 'go', manifest: 'svc/api/go.mod', deps: ['a.io/quoted'] }]);
  });

  it('reads every go.mod in a stable order and nothing else', () => {
    const out = read({ 'b/go.mod': 'module b', 'a/go.mod': 'module a', 'go.mod.bak': 'module no', 'x/xgo.mod': 'module no' });
    expect(out.map((m) => m.name)).toEqual(['a', 'b']);
  });

  it('yields no module for a manifest it cannot understand, and does not throw', () => {
    expect(read({ 'go.mod': 'require (\n\ta.io/x v1\n' })).toEqual([]);
    expect(read({ 'go.mod': '\0\u0001 module' })).toEqual([]);
    expect(read({ 'go.mod': 'module a b c' })).toEqual([]);
    expect(readGoModules(new Map([['go.mod', facts]]), () => null)).toEqual([]);
  });

  it('keeps what a truncated require block already declared', () => {
    expect(read({ 'go.mod': 'module m\nrequire (\n\ta.io/x v1.0.0\n\ta.io/y' })[0]!.deps).toEqual(['a.io/x']);
  });
});
