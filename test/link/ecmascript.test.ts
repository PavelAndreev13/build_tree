import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { linkRepo } from '../../src/core/link/link.ts';
import { ecmascriptResolver } from '../../src/core/link/resolvers/ecmascript.ts';
import { DefFlag, EdgeFlag, FACTS_VERSION } from '../../src/core/types.ts';
import type { DefFact, FileFacts, ImportFact, ImportName, LinkedImport, ModuleFact, RepoView, Target } from '../../src/core/types.ts';

interface Spec {
  /** Top-level declarations marked as exported: a name, or a name with the encoded symbol when they differ. */
  defs?: (string | [name: string, sym: string])[];
  /** Top-level declarations without that mark: `function x() {}` with no `export` before it. */
  kept?: string[];
  /** Declarations nested in the first top-level one. */
  nested?: string[];
  imports?: ImportFact[];
  /** Local exports as `local` or `[exported, local]`. */
  exports?: (string | [name: string, local: string])[];
}

function def(name: string, sym: string, parent: number, flags = 0): DefFact {
  return { kind: 'member', tag: 'const', name, sym, parent, l0: 1, l1: 1, sig: name, flags };
}

function facts(spec: Spec): FileFacts {
  const defs = (spec.defs ?? []).map((d) => (typeof d === 'string' ? def(d, d, -1, DefFlag.exported) : def(d[0], d[1], -1, DefFlag.exported)));
  for (const name of spec.nested ?? []) defs.push(def(name, `${defs[0]!.sym}.${name}`, 0));
  for (const name of spec.kept ?? []) defs.push(def(name, name, -1));
  const exports = (spec.exports ?? []).map((e) =>
    typeof e === 'string' ? { name: e, local: e, line: 1 } : { name: e[0], local: e[1], line: 1 },
  );
  return { v: FACTS_VERSION, lang: 'typescript', loc: 1, errors: 0, defs, imports: spec.imports ?? [], exports, refs: [] };
}

/** `texts` holds what the manifests say, by path. */
function repo(files: Record<string, Spec>, modules: ModuleFact[] = [], texts: Record<string, string> = {}): RepoView {
  return {
    files: new Map(Object.entries(files).map(([path, spec]) => [path, facts(spec)])),
    dirs: new Set(['']),
    modules,
    readText: (path) => texts[path] ?? null,
  };
}

function mod(name: string, root: string, eco: ModuleFact['eco'] = 'npm'): ModuleFact {
  return { name, root, eco, manifest: root ? `${root}/package.json` : 'package.json', deps: [] };
}

function imp(spec: string, names: (string | ImportName)[] = [], extra: Partial<ImportFact> = {}): ImportFact {
  return { line: 1, spec, names: names.map((n) => (typeof n === 'string' ? { name: n } : n)), flags: 0, ...extra };
}

const reexport = (spec: string, names: (string | ImportName)[]) => imp(spec, names, { flags: EdgeFlag.reexport });
const starFrom = (spec: string) => imp(spec, [], { flags: EdgeFlag.reexport | EdgeFlag.star });
/** `const alias = require(spec)` */
const required = (spec: string, alias: string) => imp(spec, [], { alias, flags: EdgeFlag.dynamic });

function link(view: RepoView, from: string, i: ImportFact): LinkedImport {
  return ecmascriptResolver.link(from, i, view, ecmascriptResolver.prepare(view));
}

const fileT = (path: string): Target => ({ t: 'file', path });
const symT = (file: string, sym: string): Target => ({ t: 'sym', file, sym });
const modT = (name: string, eco = 'npm'): Target => ({ t: 'module', name, eco });
const noneT: Target = { t: 'none' };

/** Target of a side-effect import of `spec` written in `from`, among files that have no declarations. */
function fileOf(paths: string[], spec: string, from = 'src/main.ts'): Target {
  const view = repo(Object.fromEntries([from, ...paths].map((p) => [p, {}])));
  return link(view, from, imp(spec)).targets[0]!.to;
}

/** The same as text, with how certain it is: 'src/a.ts resolved'. */
function reached(paths: string[], spec: string, from: string): string {
  const view = repo(Object.fromEntries([from, ...paths].map((p) => [p, {}])));
  const { to, prov } = link(view, from, imp(spec)).targets[0]!;
  return `${to.t === 'file' ? to.path : to.t} ${prov}`;
}

/** What `import { name } from './a'` written in main.ts gives. */
const named = (files: Record<string, Spec>, name: string): LinkedImport => link(repo({ 'main.ts': {}, ...files }), 'main.ts', imp('./a', [name]));
const nameOf = (files: Record<string, Spec>, name: string): Target => named(files, name).targets[0]!.to;

const CORE = 'packages/core';
const inCore = (path: string): Target => fileT(`${CORE}/${path}`);

/** main.ts and the package @s/core with its files; `manifest` is its package.json, as an object or as the text itself. */
function withPackage(inside: string[] | Record<string, Spec>, manifest?: unknown, outside: Record<string, Spec> = {}): RepoView {
  const specs = Array.isArray(inside) ? Object.fromEntries(inside.map((path) => [path, {}])) : inside;
  const files = Object.fromEntries(Object.entries(specs).map(([path, spec]) => [`${CORE}/${path}`, spec]));
  const text = typeof manifest === 'string' ? manifest : JSON.stringify(manifest);
  return repo({ 'main.ts': {}, ...outside, ...files }, [mod('@s/core', CORE)], manifest === undefined ? {} : { [`${CORE}/package.json`]: text });
}

/** Where an import of the package in `from` leads, as text: 'index.ts resolved' for a file of it, '@s/core resolved' for the module. */
function entryFor(from: string, inside: string[], manifest?: unknown, how: Partial<ImportFact> = {}, sub = ''): string {
  const { to, prov } = link(withPackage(inside, manifest, { [from]: {} }), from, imp(`@s/core${sub}`, [], how)).targets[0]!;
  return `${to.t === 'file' ? posix.relative(CORE, to.path) : to.t === 'module' ? to.name : to.t} ${prov}`;
}

/** Targets of a side-effect import of the package, or of the subpath `sub` of it, written in main.ts. */
function coreTargets(inside: string[], manifest?: unknown, sub = ''): LinkedImport['targets'] {
  return link(withPackage(inside, manifest), 'main.ts', imp(`@s/core${sub}`)).targets;
}

describe('relative specifiers', () => {
  it('takes the path as written', () => {
    expect(fileOf(['src/a.ts'], './a.ts')).toEqual(fileT('src/a.ts'));
    expect(fileOf(['src/style.css'], './style.css')).toEqual(fileT('src/style.css'));
    expect(fileOf(['data.json'], '../data.json')).toEqual(fileT('data.json'));
  });

  it('resolves ".", ".." and a trailing slash as directories only', () => {
    expect(fileOf(['src/index.ts', 'src.ts'], '.')).toEqual(fileT('src/index.ts'));
    expect(fileOf(['src/index.ts', 'src.ts'], '..', 'src/deep/main.ts')).toEqual(fileT('src/index.ts'));
    expect(fileOf(['index.ts'], '..')).toEqual(fileT('index.ts'));
    expect(fileOf(['src/a.ts', 'src/a/index.ts'], './a/')).toEqual(fileT('src/a/index.ts'));
  });

  it('leaves out what a bundler reads behind "?" or "#", unless a file has the sign in its name', () => {
    for (const spec of ['./b.js?raw', './b.js?v=1#top', './b.js#x', './b?url']) expect(reached(['src/b.js'], spec, 'src/main.ts')).toBe('src/b.js resolved');
    expect(reached(['src/b.svg', 'src/b.svg#x'], './b.svg#x', 'src/main.js')).toBe('src/b.svg#x resolved');
    expect(reached(['src/c.js', 'src/c#.js'], './c#', 'src/main.js')).toBe('src/c#.js resolved');
    expect(reached(['src/index.js'], './?x', 'src/main.js')).toBe('src/index.js resolved');
    expect(link(repo({ 'main.js': {} }), 'main.js', imp('./gone.js?raw')).targets).toEqual([{ to: noneT, prov: 'syntax', detail: './gone.js?raw' }]);
  });

  it('leaves what it cannot find unresolved and keeps the specifier', () => {
    const view = repo({ 'src/main.ts': {} });
    expect(link(view, 'src/main.ts', imp('./nope'))).toEqual({
      targets: [{ to: noneT, prov: 'syntax', detail: './nope' }],
      bindings: [],
    });
    expect(fileOf(['a.ts'], '../../a')).toEqual(noneT);
  });

  it('marks a found file as resolved', () => {
    const view = repo({ 'main.ts': {}, 'a.ts': {} });
    expect(link(view, 'main.ts', imp('./a')).targets).toEqual([{ to: fileT('a.ts'), prov: 'resolved' }]);
  });
});

describe('a path in a TypeScript file', () => {
  it.each(['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs'])('may lack %s, also behind the index of a directory', (ending) => {
    expect(reached([`src/a${ending}`], './a', 'src/main.ts')).toBe(`src/a${ending} resolved`);
    expect(reached([`src/lib/index${ending}`], './lib', 'src/main.ts')).toBe(`src/lib/index${ending} resolved`);
  });

  it.each(['src/main.ts', 'src/main.tsx', 'src/main.mts', 'src/main.cts', 'src/main.d.ts'])('means in %s the file that the compiler takes it for', (from) => {
    for (const base of ['src/a', 'src/a/index']) {
      const files = ['.ts', '.tsx', '.d.ts', '.js', '.jsx'].map((ending) => base + ending);
      for (let first = 0; first < files.length; first++) {
        const beside = ['.mjs', '.cjs', '.mts', '.cts', '.json'].map((ending) => base + ending);
        expect(reached([...beside, ...files.slice(first)], './a', from)).toBe(`${files[first]} resolved`);
      }
    }
    expect(reached(['src/a.d.ts', 'src/a/index.ts'], './a', from)).toBe('src/a.d.ts resolved');
    // What only a bundler finds comes after the directory, and bundlers do not agree on an order.
    expect(reached(['src/a.mts', 'src/a/index.ts'], './a', from)).toBe('src/a/index.ts resolved');
    expect(reached(['src/a.mts', 'src/a.mjs'], './a', from)).toBe('src/a.mts heuristic');
  });

  it('means the JavaScript file beside a directory with TypeScript as a guess: an older rule of the compiler takes the directory', () => {
    expect(reached(['src/a.js', 'src/a/index.ts'], './a', 'src/main.ts')).toBe('src/a.js heuristic');
    expect(reached(['src/a.js', 'src/a/index.js'], './a', 'src/main.ts')).toBe('src/a.js resolved');
  });

  it.each([
    ['./x.js', ['src/x.ts', 'src/x.tsx', 'src/x.d.ts', 'src/x.js', 'src/x.jsx']],
    ['./x.jsx', ['src/x.tsx', 'src/x.ts', 'src/x.d.ts', 'src/x.jsx', 'src/x.js']],
    ['./x.mjs', ['src/x.mts', 'src/x.d.mts', 'src/x.mjs']],
    ['./x.cjs', ['src/x.cts', 'src/x.d.cts', 'src/x.cjs']],
  ])('may name the file that is built: %s stands for the first of %j', (spec, files) => {
    for (const from of ['src/main.ts', 'src/main.d.ts']) {
      for (let first = 0; first < files.length; first++) {
        expect(reached(files.slice(first), spec, from)).toBe(`${files[first]} resolved`);
      }
    }
  });

  it('means a file of another kind when it names one', () => {
    expect(reached(['src/a.css', 'src/a.ts'], './a.css', 'src/main.ts')).toBe('src/a.css resolved');
    // The compiler has no use for a file without an ending.
    expect(reached(['src/cli', 'src/cli.ts'], './cli', 'src/main.ts')).toBe('src/cli.ts resolved');
  });
});

describe('a path in a JavaScript file', () => {
  it.each(['src/main.js', 'src/main.mjs', 'src/main.cjs', 'src/main.jsx'])('means in %s the file that Node loads, whatever lies beside it', (from) => {
    const beside = ['src/a.ts', 'src/a.tsx', 'src/a.mts', 'src/a.cts', 'src/a.d.ts', 'src/a.jsx', 'src/a.mjs', 'src/a.cjs'];
    const node = ['src/a', 'src/a.js', 'src/a.json', 'src/a.node', 'src/a/index.js', 'src/a/index.json', 'src/a/index.node'];
    for (let first = 0; first < node.length; first++) {
      expect(reached([...beside, ...node.slice(first)], './a', from)).toBe(`${node[first]} resolved`);
    }
    expect(reached(['src/a.ts', 'src/a.d.ts', 'src/a.js'], './a.js', from)).toBe('src/a.js resolved');
    expect(reached(['index.d.ts', 'index.ts', 'index.js'], '..', from)).toBe('index.js resolved');
  });

  it('means after that what a bundler finds, in the order .mjs, .cjs, .jsx, .ts, .tsx, .mts, .cts', () => {
    for (const base of ['src/a', 'src/a/index']) {
      const files = ['.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts'].map((ending) => base + ending);
      for (let first = 0; first < files.length; first++) {
        // Bundlers do not agree on an order: of several files each may take another one.
        const isOnly = first === files.length - 1;
        expect(reached(files.slice(first), './a', 'src/main.js')).toBe(`${files[first]} ${isOnly ? 'resolved' : 'heuristic'}`);
        expect(reached([files[first]!], './a', 'src/main.js')).toBe(`${files[first]} resolved`);
      }
    }
    expect(reached(['src/a.ts', 'src/a/index.ts'], './a', 'src/main.js')).toBe('src/a.ts resolved');
  });

  it('means a file that only a type checker reads when there is nothing else, as a guess', () => {
    for (const path of ['src/a.d.ts', 'src/a.d.mts', 'src/a.d.cts', 'src/a/index.d.ts']) {
      expect(reached([path], './a', 'src/main.js')).toBe(`${path} heuristic`);
      expect(reached([path, 'src/a/index.mts'], './a', 'src/main.js')).toBe('src/a/index.mts resolved');
    }
    // Of a file that is not there the source is a guess: what the build makes of it is not in the repository.
    expect(reached(['src/a.ts'], './a.js', 'src/main.js')).toBe('src/a.ts heuristic');
    expect(reached(['src/a.mts'], './a.mjs', 'src/main.js')).toBe('src/a.mts heuristic');
  });
});

describe('a directory with a package.json, reached by a path', () => {
  /** Where `spec` leads from `from` when the directory lib has these files and a package.json that says `manifest`. */
  function entered(inside: string[], manifest: unknown, from = 'main.js', spec = './lib'): string {
    const files = [from, ...inside.map((path) => posix.join('lib', path)), 'lib/package.json'];
    const view = repo(Object.fromEntries(files.map((path) => [path, {}])), [], { 'lib/package.json': JSON.stringify(manifest) });
    const { to, prov } = link(view, from, imp(spec)).targets[0]!;
    return `${to.t === 'file' ? to.path : to.t} ${prov}`;
  }

  it('is the file that "main" names, before its index', () => {
    const files = ['index.js', 'real.js', 'sub/index.js'];
    for (const main of ['./real.js', 'real.js', './real', 'real']) expect(entered(files, { main })).toBe('lib/real.js resolved');
    for (const main of ['./sub', 'sub/', './sub/index']) expect(entered(files, { main })).toBe('lib/sub/index.js resolved');
    for (const main of ['.', './', './index', undefined, '', 7]) expect(entered(files, { main })).toBe('lib/index.js resolved');
    expect(entered(files, { main: './real.js' }, 'lib/test/main.js', '..')).toBe('lib/real.js resolved');
    expect(entered(files, { main: './real.js' }, 'lib/main.js', '.')).toBe('lib/real.js resolved');
    // Where "main" leads is no question of the directory, but of the repository.
    expect(entered(['index.js', '../dist/lib.js'], { main: '../dist/lib.js' })).toBe('dist/lib.js resolved');
    expect(entered(['index.js'], { main: '../../lib.js' })).toBe('lib/index.js heuristic');
  });

  it('is for a TypeScript file what "types" or "typings" names, before "main"', () => {
    const files = ['index.js', 'real.js', 'real.d.ts', 'types.d.ts'];
    for (const field of ['types', 'typings']) {
      expect(entered(files, { main: './real.js', [field]: './types.d.ts' }, 'main.ts')).toBe('lib/types.d.ts resolved');
      expect(entered(files, { main: './real.js', [field]: 'types' }, 'main.ts')).toBe('lib/types.d.ts resolved');
      expect(entered(files, { main: './real.js', [field]: './types.d.ts' }, 'main.js')).toBe('lib/real.js resolved');
    }
    // "main" is a path like any other: the compiler reads the declarations beside a JavaScript file.
    expect(entered(files, { main: './real.js' }, 'main.ts')).toBe('lib/real.d.ts resolved');
    expect(entered(['index.ts', 'real.js'], { main: './real.js' }, 'main.ts')).toBe('lib/real.js resolved');
  });

  it('is its index as a guess when the file that "main" names is not there', () => {
    expect(entered(['index.js'], { main: './gone.js' })).toBe('lib/index.js heuristic');
    expect(entered(['index.ts'], { types: './gone.d.ts' }, 'main.ts')).toBe('lib/index.ts heuristic');
    expect(entered(['other.js'], { main: './gone.js' })).toBe('none syntax');
  });

  it('comes after the file of the same name, and its "exports" is not read', () => {
    expect(entered(['../lib.js', 'real.js'], { main: './real.js' })).toBe('lib.js resolved');
    expect(entered(['../lib.js', 'real.js'], { main: './real.js' }, 'main.js', './lib/')).toBe('lib/real.js resolved');
    // What only a bundler finds beside the directory comes after what Node finds in it.
    expect(entered(['../lib.ts', 'real.js'], { main: './real.js' })).toBe('lib/real.js resolved');
    expect(entered(['../lib.ts', 'real.ts'], { main: './real' })).toBe('lib.ts resolved');
    expect(entered(['index.js', 'shown.js'], { exports: './shown.js' })).toBe('lib/index.js resolved');
  });
});

describe('bare specifiers', () => {
  const modules = [mod('@s/core', 'packages/core'), mod('tool', 'tool'), mod('pyish', 'py', 'python')];
  const view = repo(
    {
      'main.ts': {},
      'packages/core/util.ts': { defs: ['helper'] },
      'packages/core/src/deep/index.ts': {},
      'packages/core/both.ts': {},
      'packages/core/src/both.ts': {},
    },
    modules,
  );
  const targets = (spec: string) => link(view, 'main.ts', imp(spec)).targets;

  it('points a workspace package without an entry at its module', () => {
    expect(targets('@s/core')).toEqual([{ to: modT('@s/core'), prov: 'resolved' }]);
    expect(targets('tool')).toEqual([{ to: modT('tool'), prov: 'resolved' }]);
  });

  it('finds a sub-path under the module root, then under src/, where Node does not look, as a guess', () => {
    expect(targets('@s/core/util')).toEqual([{ to: fileT('packages/core/util.ts'), prov: 'resolved' }]);
    expect(targets('@s/core/util.js')).toEqual([{ to: fileT('packages/core/util.ts'), prov: 'resolved' }]);
    expect(targets('@s/core/deep')).toEqual([{ to: fileT('packages/core/src/deep/index.ts'), prov: 'heuristic' }]);
    expect(targets('@s/core/both')).toEqual([{ to: fileT('packages/core/both.ts'), prov: 'resolved' }]);
  });

  it('is no surer of a name than of the sub-path file it was looked up in', () => {
    const inSrc = repo({ 'main.ts': {}, 'packages/core/src/deep.ts': { defs: ['helper'] } }, modules);
    expect(link(inSrc, 'main.ts', imp('@s/core/deep', ['helper', 'gone']))).toEqual({
      targets: [
        { to: symT('packages/core/src/deep.ts', 'helper'), prov: 'heuristic' },
        { to: fileT('packages/core/src/deep.ts'), prov: 'heuristic', detail: 'gone' },
      ],
      bindings: [
        { local: 'helper', to: symT('packages/core/src/deep.ts', 'helper'), prov: 'heuristic' },
        { local: 'gone', to: fileT('packages/core/src/deep.ts'), prov: 'heuristic', partial: true },
      ],
    });
  });

  it('does not follow a sub-path that makes a detour, out of its package or back into it', () => {
    const outside = repo({ 'main.ts': {}, 'packages/other/x.ts': {}, 'secret.ts': {}, 'packages/core.ts': {}, 'packages/core/util.ts': {} }, modules);
    for (const spec of ['@s/core/../other/x', '@s/core/../../secret', '@s/core/..', '@s/core/deep/..', '@s/core/deep/../util', '@s/core/./util']) {
      expect(link(outside, 'main.ts', imp(spec)).targets).toEqual([{ to: modT('@s/core'), prov: 'resolved', detail: spec }]);
    }
  });

  it('falls back to the module when the sub-path has no file', () => {
    expect(targets('@s/core/nope')).toEqual([{ to: modT('@s/core'), prov: 'resolved', detail: '@s/core/nope' }]);
  });

  it('resolves names through a sub-path file', () => {
    expect(link(view, 'main.ts', imp('@s/core/util', ['helper'])).targets[0]!.to).toEqual(symT('packages/core/util.ts', 'helper'));
  });

  it('works with a module at the repository root', () => {
    const root = repo({ 'main.ts': {}, 'src/x.ts': {} }, [mod('app', '')]);
    expect(link(root, 'main.ts', imp('app/x')).targets[0]!.to).toEqual(fileT('src/x.ts'));
  });

  it('takes the nearest of several packages with one name, as a guess', () => {
    const files = { 'x/app/main.ts': {}, 'y/app/main.ts': {}, 'x/core/util.ts': {}, 'y/core/util.ts': {} };
    // The second package of a name gets another one in the list of modules, but not in its manifest.
    const twins = repo(files, [mod('core', 'x/core'), mod('core+npm', 'y/core')]);
    for (const project of ['x', 'y']) {
      const from = (spec: string) => link(twins, `${project}/app/main.ts`, imp(spec)).targets;
      expect(from('core')).toEqual([{ to: modT('core'), prov: 'heuristic' }]);
      expect(from('core/util')).toEqual([{ to: fileT(`${project}/core/util.ts`), prov: 'heuristic' }]);
      expect(link(twins, `${project}/app/main.ts`, imp('core/util', [], { alias: 'util' })).bindings).toEqual([
        { local: 'util', to: fileT(`${project}/core/util.ts`), prov: 'heuristic' },
      ]);
    }
  });

  it('takes the entry of the nearest of several packages with one name, as a guess', () => {
    const files = { 'x/app/main.ts': {}, 'x/core/main.ts': {}, 'y/core/main.ts': {} };
    const manifests = { 'x/core/package.json': '{ "main": "./main.ts" }', 'y/core/package.json': '{ "main": "./main.ts" }' };
    const twins = repo(files, [mod('core', 'x/core'), mod('core+npm', 'y/core')], manifests);
    expect(link(twins, 'x/app/main.ts', imp('core')).targets).toEqual([{ to: fileT('x/core/main.ts'), prov: 'heuristic' }]);
  });

  it('ignores modules of other ecosystems', () => {
    expect(targets('pyish')).toEqual([{ to: modT('pyish'), prov: 'syntax' }]);
  });

  it.each(['fs', 'fs/promises', 'node:fs', 'node:fs/promises', 'node:test', 'path'])('counts the built-in %s as the package node', (spec) => {
    expect(targets(spec)).toEqual([{ to: modT('node', 'node'), prov: 'syntax', detail: spec }]);
  });

  it('calls a package of the repository a guess when a module of the runtime has its name, which Node would load instead', () => {
    const own = repo({ 'main.ts': {}, 'packages/events/emitter.ts': {} }, [mod('events', 'packages/events'), mod('test', 'packages/test')], {
      'packages/events/package.json': '{ "main": "./emitter.ts" }',
    });
    const from = (spec: string) => link(own, 'main.ts', imp(spec)).targets;
    expect(from('events')).toEqual([{ to: fileT('packages/events/emitter.ts'), prov: 'heuristic' }]);
    expect(from('events/emitter')).toEqual([{ to: fileT('packages/events/emitter.ts'), prov: 'resolved' }]);
    expect(from('node:events')).toEqual([{ to: modT('node', 'node'), prov: 'syntax', detail: 'node:events' }]);
    // The runtime has "node:test", but no "test".
    expect(from('test')).toEqual([{ to: modT('test'), prov: 'resolved' }]);
  });

  it('names an external package and keeps a longer specifier as evidence', () => {
    expect(targets('react')).toEqual([{ to: modT('react'), prov: 'syntax' }]);
    expect(targets('react/jsx-runtime')).toEqual([{ to: modT('react'), prov: 'syntax', detail: 'react/jsx-runtime' }]);
    expect(targets('@scope/a')).toEqual([{ to: modT('@scope/a'), prov: 'syntax' }]);
    expect(targets('@scope/a/b/c')).toEqual([{ to: modT('@scope/a'), prov: 'syntax', detail: '@scope/a/b/c' }]);
    expect(targets('@s/core-extra')).toEqual([{ to: modT('@s/core-extra'), prov: 'syntax' }]);
  });

  it.each([
    '#internal/x', '/abs/path', '', '@/core/session', '~/lib/x', '~', '@scope', '@scope/', '@', '$lib/x', '@@/x', '~~/x', '@$scope/x', '@scope/a b', '.hidden/x', '_app/x',
    'raw-loader!./b.js', '!!css!@scope/a/b.css', 'C:/x.js', 'C:\\x.js', 'HTTPS://esm.sh/x',
  ])('does not invent a package for %j', (spec) => {
    expect(targets(spec)).toEqual([{ to: noneT, prov: 'syntax', detail: spec }]);
  });

  it.each(['http://localhost/x.js', 'https://esm.sh/react@18', 'data:text/javascript,1', 'file:///x.js', 'blob:nodedata:1', 'virtual:config'])('takes no address for a package: %s', (spec) => {
    expect(targets(spec)).toEqual([{ to: noneT, prov: 'syntax', detail: spec }]);
  });

  it.each([['bun:test', 'bun'], ['cloudflare:workers', 'cloudflare'], ['astro:content', 'astro'], ['node:sqlite', 'node']])('counts %s as a module of its own runtime', (spec, runtime) => {
    expect(targets(spec)).toEqual([{ to: modT(runtime, runtime), prov: 'syntax', detail: spec }]);
  });

  it('knows every sign that a package may have in its name', () => {
    for (const name of ['JSONStream', 'lodash.get', 'a_b', '7zip-bin', '@a.b/c_d', '@types/node', '-']) expect(targets(name)).toEqual([{ to: modT(name), prov: 'syntax' }]);
    // A module of the runtime may begin with a sign that no package begins with.
    expect(targets('_http_agent')).toEqual([{ to: modT('node', 'node'), prov: 'syntax', detail: '_http_agent' }]);
  });
});

describe('specifiers that name a registry', () => {
  const view = repo({ 'main.ts': {}, 'packages/core/index.ts': {} }, [mod('@s/core', 'packages/core')]);
  const targets = (spec: string) => link(view, 'main.ts', imp(spec)).targets;

  it.each([
    ['npm:@medley/router', '@medley/router', 'npm'],
    ['npm:@medley/router@0.2/sub', '@medley/router', 'npm'],
    ['npm:find-my-way', 'find-my-way', 'npm'],
    ['npm:mitata@^1', 'mitata', 'npm'],
    ['npm:koa-router@12.0.1/lib/layer.js', 'koa-router', 'npm'],
    ['jsr:@std/path', '@std/path', 'jsr'],
    ['jsr:@std/path@^1.0.0/posix', '@std/path', 'jsr'],
  ])('reads %s as the package %s of %s and keeps the specifier', (spec, name, eco) => {
    expect(targets(spec)).toEqual([{ to: modT(name, eco), prov: 'syntax', detail: spec }]);
  });

  it('means the package that the plain specifier means', () => {
    expect(targets('npm:@medley/router@0.2')[0]!.to).toEqual(targets('@medley/router')[0]!.to);
  });

  it('asks the registry, not the files of a package of the repository with that name', () => {
    expect(targets('npm:@s/core')).toEqual([{ to: modT('@s/core'), prov: 'syntax', detail: 'npm:@s/core' }]);
  });

  it.each(['npm:', 'jsr:', 'npm:@scope', 'npm:@1.0.0', 'npm:@scope/@1', 'jsr:/x'])('leaves %j, which names no package, unresolved', (spec) => {
    expect(targets(spec)).toEqual([{ to: noneT, prov: 'syntax', detail: spec }]);
  });
});

describe('the entry of a package without "exports"', () => {
  it('is for a JavaScript file what "main" names, else the index', () => {
    const files = ['main.js', 'index.js', 'module.js', 'types.d.ts'];
    const fields = { main: './main.js', module: './module.js', types: './types.d.ts' };
    expect(entryFor('main.js', files, fields)).toBe('main.js resolved');
    expect(entryFor('main.js', files, { ...fields, main: undefined })).toBe('index.js resolved');
    expect(entryFor('main.js', ['index.js'])).toBe('index.js resolved');
    expect(entryFor('main.js', files, `\uFEFF${JSON.stringify(fields)}`)).toBe('main.js resolved');
    // An index that only a bundler finds is still the only one.
    expect(entryFor('main.js', ['index.ts', 'src/index.ts'])).toBe('index.ts resolved');
  });

  it('is for a TypeScript file what "typings", "types" or "main" names, in the order of the compiler, else the index', () => {
    const files = ['types.d.ts', 'typings.d.ts', 'main.js', 'module.js', 'index.js'];
    const fields = { main: './main.js', module: './module.js', typings: './typings.d.ts', types: './types.d.ts' };
    expect(entryFor('main.ts', files, fields)).toBe('typings.d.ts resolved');
    expect(entryFor('main.ts', files, { ...fields, typings: undefined })).toBe('types.d.ts resolved');
    expect(entryFor('main.ts', files, { main: './main.js', module: './module.js' })).toBe('main.js resolved');
    expect(entryFor('main.ts', files, { module: './module.js' })).toBe('index.js resolved');
  });

  it('may be named without its ending, or as a directory', () => {
    const files = ['main.js', 'index.js', 'index.d.ts', 'lib/entry.js', 'lib/index.js'];
    expect(entryFor('main.js', files, { main: 'main', module: './index.js' })).toBe('main.js resolved');
    expect(entryFor('main.js', files, { main: './lib/entry' })).toBe('lib/entry.js resolved');
    for (const main of ['./lib', 'lib/', './lib/index']) expect(entryFor('main.js', files, { main })).toBe('lib/index.js resolved');
    expect(entryFor('main.js', files, { main: 'index', types: './index.d.ts' })).toBe('index.js resolved');
    expect(entryFor('main.ts', files, { main: './lib/index.js', types: 'index' })).toBe('index.d.ts resolved');
  });

  it('is for a TypeScript file the index with declarations before a JavaScript file that is named', () => {
    const fields = { main: './lib/main.js' };
    expect(entryFor('main.ts', ['lib/main.js', 'index.d.ts'], fields)).toBe('index.d.ts resolved');
    expect(entryFor('main.ts', ['lib/main.js', 'lib/main.d.ts', 'index.d.ts'], fields)).toBe('lib/main.d.ts resolved');
    expect(entryFor('main.ts', ['lib/main.js', 'index.js'], fields)).toBe('lib/main.js resolved');
    expect(entryFor('main.js', ['lib/main.js', 'index.d.ts'], fields)).toBe('lib/main.js resolved');
  });

  it('is for a TypeScript file no JavaScript that "types" names', () => {
    const files = ['index.js', 'main.js', 'data.json'];
    for (const types of ['index', './index.js', './data.json']) expect(entryFor('main.ts', files, { types, main: './main.js' })).toBe('main.js heuristic');
    expect(entryFor('main.ts', [...files, 'index.d.ts'], { types: './data.json', main: './main.js' })).toBe('index.d.ts resolved');
    // In a directory that is reached by a path the compiler takes what is named.
    const view = repo({ 'main.ts': {}, 'lib/package.json': {}, 'lib/index.js': {}, 'lib/main.js': {} }, [], { 'lib/package.json': '{ "types": "index", "main": "./main.js" }' });
    expect(link(view, 'main.ts', imp('./lib')).targets).toEqual([{ to: fileT('lib/index.js'), prov: 'resolved' }]);
  });

  it('is a guess when the file that is named is not there: "module", then the index, then src/index', () => {
    const files = ['module.js', 'index.js', 'src/index.js'];
    const fields = { main: './gone.js', module: './module.js' };
    expect(entryFor('main.js', files, fields)).toBe('module.js heuristic');
    expect(entryFor('main.js', files.slice(1), fields)).toBe('index.js heuristic');
    expect(entryFor('main.js', files.slice(2), fields)).toBe('src/index.js heuristic');
    expect(entryFor('main.ts', ['main.js'], { types: './gone.d.ts', main: './main.js' })).toBe('main.js heuristic');
    // TypeScript goes before JavaScript here as well.
    expect(entryFor('main.ts', ['main.js', 'index.d.ts'], { types: './gone.d.ts', main: './main.js' })).toBe('index.d.ts heuristic');
    // Without a file that is named, "module" and src/index are read by no rule of Node or of the compiler.
    expect(entryFor('main.js', ['module.js'], { module: './module.js' })).toBe('module.js heuristic');
    expect(entryFor('main.js', ['src/index.js'])).toBe('src/index.js heuristic');
  });
});

describe('the entry of a package with "exports"', () => {
  it('leads to the file that "exports" names for "."', () => {
    expect(coreTargets(['entry.ts', 'index.ts'], { exports: { '.': './entry.ts' } })).toEqual([{ to: inCore('entry.ts'), prov: 'resolved' }]);
  });

  /** `import '@s/core'` and `const x = require('@s/core')`, written in main.js. */
  const imported = (inside: string[], exports: unknown, sub = '') => entryFor('main.js', inside, { exports }, {}, sub);
  const requiredFrom = (inside: string[], exports: unknown) => entryFor('main.js', inside, { exports }, { alias: 'x', flags: EdgeFlag.dynamic });

  it('leads to what the first condition that applies names, in the order in which they are written', () => {
    const files = ['types.d.ts', 'import.js', 'require.js', 'node.js', 'default.js'];
    const conditions = { types: './types.d.ts', import: './import.js', require: './require.js', default: './default.js' };
    expect(imported(files, conditions)).toBe('import.js resolved');
    expect(requiredFrom(files, conditions)).toBe('require.js resolved');
    expect(entryFor('main.mts', files, { exports: conditions })).toBe('types.d.ts resolved');
    expect(imported(files, { default: './default.js', import: './import.js' })).toBe('default.js resolved');
    expect(imported(files, { node: './node.js', import: './import.js' })).toBe('node.js resolved');
    // Neither Node nor the compiler reads "browser".
    expect(imported(files, { browser: './node.js', default: './default.js' })).toBe('default.js resolved');
  });

  it('reads conditions inside conditions', () => {
    const exports = { import: { types: './esm.d.mts', default: './esm.mjs' }, require: { types: './cjs.d.cts', default: './cjs.cjs' } };
    const files = ['esm.mjs', 'cjs.cjs', 'esm.d.mts', 'cjs.d.cts'];
    expect(imported(files, { '.': exports })).toBe('esm.mjs resolved');
    expect(requiredFrom(files, { '.': exports })).toBe('cjs.cjs resolved');
    expect(entryFor('main.mts', files, { exports })).toBe('esm.d.mts resolved');
    expect(entryFor('main.cts', files, { exports })).toBe('cjs.d.cts resolved');
    // A condition that applies and names nothing leaves the question to the next one.
    expect(imported(files, { import: { browser: './cjs.cjs' }, default: './esm.mjs' })).toBe('esm.mjs resolved');
  });

  it('is certain of the entry only when everybody who may read the import gets it', () => {
    const files = ['a.js', 'b.js'];
    // Bundlers read "module", and only the later versions of Node read "module-sync".
    expect(imported(files, { module: './a.js', default: './b.js' })).toBe('a.js heuristic');
    expect(imported(files, { 'module-sync': './a.js', default: './b.js' })).toBe('b.js heuristic');
    expect(imported(files, { module: './a.js', 'module-sync': './a.js', default: './a.js' })).toBe('a.js resolved');
    // The compiler reads "node" for a program that Node runs, and not for a bundler.
    expect(imported(files, { node: './a.js', default: './b.js' })).toBe('a.js resolved');
    expect(entryFor('main.ts', files, { exports: { node: './a.js', default: './b.js' } })).toBe('a.js heuristic');
    // Who gets nothing at all takes no other file.
    expect(imported(files, { module: './a.js' })).toBe('a.js resolved');
    expect(entryFor('main.ts', files, { exports: { import: './a.js' } })).toBe('a.js resolved');
    // But a condition that nobody here reads is no more than a guess.
    expect(imported(files, { browser: './a.js' })).toBe('a.js heuristic');
    expect(imported(files, { require: './a.js' })).toBe('a.js heuristic');
  });

  it('is as certain as the text is about import and require', () => {
    const files = ['esm.mjs', 'cjs.cjs'];
    const exports = { import: './esm.mjs', require: './cjs.cjs' };
    const from = (path: string, how: Partial<ImportFact> = {}) => entryFor(path, files, { exports }, how);
    // The compiler takes a statement in a ".ts" file for an import, or for a require when the package does not say that it consists of modules.
    expect(from('main.ts')).toBe('esm.mjs heuristic');
    expect(from('main.mts')).toBe('esm.mjs resolved');
    expect(from('main.cts')).toBe('cjs.cjs resolved');
    expect(from('main.ts', { alias: 'x' })).toBe('cjs.cjs resolved');
    // One fact stands for `import('@s/core')` and for `use(require('@s/core'))`.
    const nameless = { flags: EdgeFlag.dynamic };
    expect(from('main.mjs', nameless)).toBe('esm.mjs resolved');
    expect(from('main.cjs', nameless)).toBe('cjs.cjs heuristic');
    expect(from('main.ts', nameless)).toBe('esm.mjs heuristic');
    const view = withPackage(files, { exports }, { 'package.json': {} });
    const typed: RepoView = { ...view, readText: (path) => (path === 'package.json' ? '{ "type": "module" }' : view.readText(path)) };
    expect(link(typed, 'main.ts', imp('@s/core')).targets).toEqual([{ to: inCore('esm.mjs'), prov: 'resolved' }]);
  });

  it('leads, when the named file is not there, to its source, else to what is named next, as a guess', () => {
    const exports = { types: './dist/index.d.ts', import: './dist/index.mjs', require: './index.cjs' };
    expect(imported(['index.cjs', 'src/index.ts'], exports)).toBe('src/index.ts heuristic');
    // A condition that does not apply is asked last.
    expect(imported(['index.cjs'], exports)).toBe('index.cjs heuristic');
    expect(imported(['b.js', 'c.js'], { node: './dist/a.js', browser: './c.js', default: './b.js' })).toBe('b.js heuristic');
    expect(imported(['index.d.ts'], { types: './index.d.ts', default: './index.js' })).toBe('index.d.ts heuristic');
    expect(entryFor('main.mts', ['index.js'], { exports: { types: './index.d.ts', default: './index.js' } })).toBe('index.js heuristic');
  });

  it('reads a target as the whole path of a file', () => {
    expect(entryFor('main.js', ['entry.js'], { exports: './entry' })).toBe('@s/core resolved');
    expect(entryFor('main.js', ['entry/index.js'], { exports: './entry' })).toBe('@s/core resolved');
    // The compiler reads the declarations, or the source, of the file that is named.
    expect(entryFor('main.mts', ['entry.js', 'entry.d.ts'], { exports: './entry.js' })).toBe('entry.d.ts resolved');
    expect(entryFor('main.js', ['entry.js', 'entry.d.ts'], { exports: './entry.js' })).toBe('entry.js resolved');
    // Node refuses a target that does not begin with "./" or that makes a detour.
    expect(entryFor('main.js', ['entry.js'], { exports: 'entry.js' })).toBe('entry.js heuristic');
    expect(entryFor('main.js', ['entry.js'], { exports: './lib/../entry.js' })).toBe('entry.js heuristic');
  });

  it('is a guess when "exports" does not offer the entry: Node refuses the import', () => {
    const files = ['old.js', 'index.js'];
    for (const exports of [{ './sub': './sub.js' }, { '.': null }, { '.': { browser: './sub.js' } }]) {
      expect(entryFor('main.js', files, { main: './old.js', exports })).toBe('old.js heuristic');
      expect(entryFor('main.js', files, { exports })).toBe('index.js heuristic');
    }
    expect(entryFor('main.js', files, { exports: { node: null, default: './index.js' } })).toBe('index.js heuristic');
    // "exports": null says nothing.
    expect(entryFor('main.js', files, { main: './old.js', exports: null })).toBe('old.js resolved');
    // What "exports" names is not made up for by the older fields.
    expect(entryFor('main.js', files, { main: './old.js', exports: './gone.js' })).toBe('old.js heuristic');
  });

  it('takes "exports" that has no subpaths for the entry', () => {
    expect(coreTargets(['entry.ts'], { exports: './entry.ts' })).toEqual([{ to: inCore('entry.ts'), prov: 'resolved' }]);
    expect(coreTargets(['entry.ts'], { exports: { import: './entry.ts' } })).toEqual([{ to: inCore('entry.ts'), prov: 'resolved' }]);
  });

  it('looks imported names up in the entry as in any other file', () => {
    const view = withPackage({ 'entry.ts': { defs: ['helper'], imports: [starFrom('./more')] }, 'more.ts': { defs: ['extra'] } }, { exports: './entry.ts' });
    expect(link(view, 'main.ts', imp('@s/core', ['helper', 'extra', 'gone', { name: '*', alias: 'core' }]))).toEqual({
      targets: [
        { to: symT(`${CORE}/entry.ts`, 'helper'), prov: 'resolved' },
        { to: symT(`${CORE}/more.ts`, 'extra'), prov: 'resolved' },
        { to: inCore('entry.ts'), prov: 'resolved', detail: 'gone' },
        { to: inCore('entry.ts'), prov: 'resolved' },
      ],
      bindings: [
        { local: 'helper', to: symT(`${CORE}/entry.ts`, 'helper') },
        { local: 'extra', to: symT(`${CORE}/more.ts`, 'extra') },
        { local: 'gone', to: inCore('entry.ts'), partial: true },
        { local: 'core', to: inCore('entry.ts') },
      ],
    });
  });

  it('is no surer of a name than of the entry it was looked up in', () => {
    const view = withPackage({ 'src/index.ts': { defs: ['helper'] } });
    expect(link(view, 'main.ts', imp('@s/core', ['helper', 'gone']))).toEqual({
      targets: [
        { to: symT(`${CORE}/src/index.ts`, 'helper'), prov: 'heuristic' },
        { to: inCore('src/index.ts'), prov: 'heuristic', detail: 'gone' },
      ],
      bindings: [
        { local: 'helper', to: symT(`${CORE}/src/index.ts`, 'helper'), prov: 'heuristic' },
        { local: 'gone', to: inCore('src/index.ts'), prov: 'heuristic', partial: true },
      ],
    });
  });

  it.each([
    ['broken JSON', '{ "exports": '],
    ['a list', '[]'],
    ['null', 'null'],
    ['a number for "exports"', { exports: 7 }],
    ['null for "."', { exports: { '.': null } }],
    ['conditions that name no path', { exports: { '.': { types: 7, default: {} } } }],
    ['a number for "main"', { main: 5 }],
    ['a path that leaves the package', { exports: { '.': '../../main.ts' } }],
    ['a path from the root of the disk', { main: '/entry.ts' }],
  ])('reads a manifest with %s as one that names no entry', (_what, manifest) => {
    expect(coreTargets(['entry.ts'], manifest)).toEqual([{ to: modT('@s/core'), prov: 'resolved' }]);
  });

  it.each([
    ['conditions that apply', '{"import":', '}'],
    ['conditions that do not', '{"browser":', '}'],
    ['lists', '[', ']'],
  ])('does not fail on %s nested deeper than any package nests them, and reads them as naming nothing', (_what, open, close) => {
    for (const depth of [9, 100_000]) {
      const manifest = `{ "exports": { ".": ${open.repeat(depth)}"./entry.ts"${close.repeat(depth)} }, "main": "./main.ts" }`;
      expect(coreTargets(['entry.ts', 'main.ts'], manifest)).toEqual([{ to: inCore('main.ts'), prov: 'heuristic' }]);
    }
    const shallow = `{ "exports": { ".": ${open.repeat(8)}"./entry.ts"${close.repeat(8)} }, "main": "./main.ts" }`;
    expect(coreTargets(['entry.ts', 'main.ts'], shallow)[0]!.to).toEqual(inCore('entry.ts'));
  });

  it('takes the first item of a list that names a file of the repository, as a guess', () => {
    const exports = { '.': [{ browser: './browser.js' }, { import: './esm.mjs' }, './fallback.js'] };
    expect(coreTargets(['browser.js', 'esm.mjs', 'fallback.js'], { exports })).toEqual([{ to: inCore('esm.mjs'), prov: 'heuristic' }]);
    expect(coreTargets(['browser.js', 'fallback.js'], { exports })).toEqual([{ to: inCore('fallback.js'), prov: 'heuristic' }]);
    expect(coreTargets(['fallback.js'], { exports: ['./fallback.js'] })).toEqual([{ to: inCore('fallback.js'), prov: 'heuristic' }]);
  });
});

describe('the name of the package that a file belongs to', () => {
  /** Where `spec` leads in packages/core/test/main.js, when the package.json files say this. Only what `listed` holds is a package of a workspace. */
  function within(manifests: Record<string, unknown>, inside: string[], spec = '@s/core', listed: ModuleFact[] = []): string {
    const from = `${CORE}/test/main.js`;
    const files = [from, ...inside.map((path) => `${CORE}/${path}`), ...Object.keys(manifests)];
    const texts = Object.fromEntries(Object.entries(manifests).map(([path, manifest]) => [path, JSON.stringify(manifest)]));
    const { to, prov, detail } = link(repo(Object.fromEntries(files.map((path) => [path, {}])), listed, texts), from, imp(spec)).targets[0]!;
    return `${to.t === 'file' ? posix.relative(CORE, to.path) : to.t === 'module' ? to.name : to.t} ${prov}${detail === undefined ? '' : ` ${detail}`}`;
  }
  const manifest = `${CORE}/package.json`;

  it('leads to the package itself by its "exports", also when no workspace lists it', () => {
    const exports = { '.': './index.js', './sub': './lib/sub.js', './gone': './gone.js' };
    const files = ['index.js', 'lib/sub.js', 'util.js'];
    for (const listed of [[], [mod('@s/core', CORE)]]) {
      const from = (spec: string) => within({ [manifest]: { name: '@s/core', exports } }, files, spec, listed);
      expect(from('@s/core')).toBe('index.js resolved');
      expect(from('@s/core/sub')).toBe('lib/sub.js resolved');
      expect(from('@s/core/util')).toBe('util.js heuristic');
      // Where the package does not have it, no package of that name from elsewhere is meant.
      expect(from('@s/core/gone')).toBe(listed.length > 0 ? '@s/core resolved @s/core/gone' : 'none syntax @s/core/gone');
    }
    // Two packages of one name leave no doubt which one a file of the first belongs to.
    const twins = [mod('@s/core', 'other'), mod('@s/core+npm', CORE)];
    expect(within({ [manifest]: { name: '@s/core', exports } }, files, '@s/core', twins)).toBe('index.js resolved');
  });

  it('is a guess without "exports": only the links of a workspace make it work', () => {
    const files = ['index.js', 'util.js'];
    const from = (spec: string, listed: ModuleFact[]) => within({ [manifest]: { name: '@s/core' } }, files, spec, listed);
    expect(from('@s/core', [mod('@s/core', CORE)])).toBe('index.js heuristic');
    expect(from('@s/core/util', [mod('@s/core', CORE)])).toBe('util.js heuristic');
    expect(from('@s/core/gone', [mod('@s/core', CORE)])).toBe('@s/core heuristic @s/core/gone');
    // Without a workspace it is a package that has to be installed.
    expect(from('@s/core', [])).toBe('@s/core syntax');
  });

  it('is asked of the nearest package.json only', () => {
    const outer = { name: '@s/core', exports: './index.js' };
    const manifests = { [manifest]: outer, [`${CORE}/test/package.json`]: { type: 'commonjs' } };
    expect(within(manifests, ['index.js'])).toBe('@s/core syntax');
    expect(within(manifests, ['index.js'], '@s/core', [mod('@s/core', CORE)])).toBe('index.js resolved');
  });
});

describe('a built file that is not in the repository', () => {
  const built = { exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } } };

  it('stands for its source in src/, as a guess', () => {
    expect(coreTargets(['src/index.ts'], built)).toEqual([{ to: inCore('src/index.ts'), prov: 'heuristic' }]);
  });

  it.each([
    ['./dist/index.js', 'src/index.ts'],
    ['./lib/index.mjs', 'src/index.tsx'],
    ['build/index.cjs', 'src/index.mts'],
    ['./out/index.d.ts', 'src/index.cts'],
    ['./dist/esm/lib/a.js', 'src/esm/lib/a.ts'],
    ['./dist/index', 'src/index.ts'],
    ['./dist', 'src/index.ts'],
    ['./dist/styles.css', 'src/styles.css'],
  ])('reads %s as %s', (built, source) => {
    expect(coreTargets([source], { main: built })).toEqual([{ to: inCore(source), prov: 'heuristic' }]);
  });

  it('tries the endings of sources in the order .ts, .tsx, .mts, .cts', () => {
    const sources = ['src/index.ts', 'src/index.tsx', 'src/index.mts', 'src/index.cts'];
    for (let first = 0; first < sources.length; first++) {
      expect(coreTargets(sources.slice(first), { main: 'dist/index.js' })).toEqual([{ to: inCore(sources[first]!), prov: 'heuristic' }]);
    }
  });

  it('is the file beside it when it was not to lie in a directory of its own', () => {
    expect(entryFor('main.js', ['entry.ts'], { main: './entry.js' })).toBe('entry.ts heuristic');
    expect(entryFor('main.js', ['entry.ts'], { exports: './entry.js' })).toBe('entry.ts heuristic');
    // For the compiler the built file is only another name of its source.
    expect(entryFor('main.mts', ['entry.ts'], { main: './entry.js' })).toBe('entry.ts resolved');
    expect(entryFor('main.mts', ['entry.ts'], { exports: './entry.js' })).toBe('entry.ts resolved');
  });

  it('is asked for when the first file that is named is not there, whatever is named after it', () => {
    expect(entryFor('main.mts', ['dist/index.js', 'src/index.ts'], built)).toBe('src/index.ts heuristic');
    expect(entryFor('main.js', ['dist/index.js', 'src/index.ts'], built)).toBe('dist/index.js resolved');
    expect(entryFor('main.ts', ['main.js', 'src/index.ts'], { types: './dist/index.d.ts', main: './main.js' })).toBe('src/index.ts heuristic');
  });

  it('comes before the index that is only usual', () => {
    expect(coreTargets(['src/main.ts', 'index.ts'], { main: './dist/main.js' })).toEqual([{ to: inCore('src/main.ts'), prov: 'heuristic' }]);
  });

  it('makes every name that is found through it a guess', () => {
    const view = withPackage({ 'src/index.ts': { imports: [starFrom('./hono')] }, 'src/hono.ts': { defs: ['Hono'] } }, built);
    expect(link(view, 'main.ts', imp('@s/core', ['Hono']))).toEqual({
      targets: [{ to: symT(`${CORE}/src/hono.ts`, 'Hono'), prov: 'heuristic' }],
      bindings: [{ local: 'Hono', to: symT(`${CORE}/src/hono.ts`, 'Hono'), prov: 'heuristic' }],
    });
  });
});

describe('a subpath of a package of the repository', () => {
  it('is looked up in "exports" before the path itself', () => {
    const exports = { '.': './index.ts', './util': './impl/tools.ts', './cond': { types: './gone.d.ts', import: './cond.mjs' } };
    const files = ['util.ts', 'impl/tools.ts', 'cond.mjs'];
    expect(coreTargets(files, { exports }, '/util')).toEqual([{ to: inCore('impl/tools.ts'), prov: 'resolved' }]);
    expect(coreTargets(files, { exports }, '/cond')).toEqual([{ to: inCore('cond.mjs'), prov: 'heuristic' }]);
  });

  it('is its source when "exports" names a built file that is not there', () => {
    const exports = { './timing': { types: './dist/middleware/timing/index.d.ts', default: './dist/middleware/timing/index.js' } };
    const source = 'src/middleware/timing/index.ts';
    expect(coreTargets([source], { exports }, '/timing')).toEqual([{ to: inCore(source), prov: 'heuristic' }]);
    // Under src/ the path itself would have been found as well, but "exports" says where the subpath leads.
    expect(coreTargets([source, 'src/timing.ts'], { exports }, '/timing')).toEqual([{ to: inCore(source), prov: 'heuristic' }]);
  });

  it('may be a directory with a package.json of its own', () => {
    const files = { 'hooks/package.json': {}, 'hooks/index.js': {}, 'dist/hooks.js': {} };
    const view = withPackage(files, { main: './dist/index.js' });
    const own: RepoView = { ...view, readText: (path) => (path === `${CORE}/hooks/package.json` ? '{ "main": "../dist/hooks.js" }' : view.readText(path)) };
    expect(link(own, 'main.js', imp('@s/core/hooks')).targets).toEqual([{ to: inCore('dist/hooks.js'), prov: 'resolved' }]);
  });

  it('means a directory when it ends in a slash, and no key of "exports"', () => {
    const files = ['index.js', 'util.js', 'util/index.js', 'only.js'];
    const at = (sub: string, manifest: unknown = { main: './index.js' }): string => entryFor('main.js', files, manifest, {}, sub);
    expect([at('/'), at('/util/'), at('/only/')]).toEqual(['index.js resolved', 'util/index.js resolved', '@s/core resolved']);
    const exports = { '.': './index.js', './util': './util.js' };
    expect([at('/', { exports }), at('/util/', { exports })]).toEqual(['index.js heuristic', 'util/index.js heuristic']);
  });

  it('is found by its path, as before, when "exports" has no key equal to it: a pattern is not followed', () => {
    const exports = { './utils/*': './dist/utils/*.js', './any/*': './real.ts' };
    const files = ['src/utils/encode.ts', 'real.ts'];
    expect(coreTargets(files, { exports }, '/utils/encode')[0]!.to).toEqual(inCore('src/utils/encode.ts'));
    expect(coreTargets(files, { exports }, '/any/*')).toEqual([{ to: modT('@s/core'), prov: 'resolved', detail: '@s/core/any/*' }]);
    expect(coreTargets(files, { exports }, '/decode')).toEqual([{ to: modT('@s/core'), prov: 'resolved', detail: '@s/core/decode' }]);
  });

  it('is a guess when it is found by its path in a package with "exports": Node gives only what "exports" lists', () => {
    const files = ['real.ts', 'lib/real.ts', 'src/utils/encode.ts'];
    // The pattern leads to lib/real.ts, the path to real.ts.
    expect(coreTargets(files, { exports: { './*': './lib/*.ts' } }, '/real')).toEqual([{ to: inCore('real.ts'), prov: 'heuristic' }]);
    expect(coreTargets(files, { exports: './index.ts' }, '/real')).toEqual([{ to: inCore('real.ts'), prov: 'heuristic' }]);
    expect(coreTargets(files, { exports: { './utils/*': './dist/utils/*.js' } }, '/utils/encode')).toEqual([{ to: inCore('src/utils/encode.ts'), prov: 'heuristic' }]);
    // Without "exports" the path is the rule.
    expect(coreTargets(files, { main: './index.js' }, '/real')).toEqual([{ to: inCore('real.ts'), prov: 'resolved' }]);
    expect(coreTargets(files, undefined, '/real')).toEqual([{ to: inCore('real.ts'), prov: 'resolved' }]);
  });

  it('is read in "exports" as the entry is: the first condition that applies, and nothing certain where Node refuses', () => {
    const files = ['cond.mjs', 'cond.cjs', 'sub.js'];
    const offered = (target: unknown, sub: string) => entryFor('main.js', files, { exports: { [`.${sub}`]: target } }, {}, sub);
    expect(offered({ require: './cond.cjs', import: './cond.mjs' }, '/cond')).toBe('cond.mjs resolved');
    expect(offered({ import: './gone.mjs', require: './cond.cjs' }, '/cond')).toBe('cond.cjs heuristic');
    expect(offered(null, '/sub')).toBe('sub.js heuristic');
    expect(entryFor('main.js', files, { exports: null }, {}, '/sub')).toBe('sub.js resolved');
  });
});

describe('imported names', () => {
  const view = repo({
    'main.ts': {},
    'a.ts': { defs: ['foo', 'Bar', 'Main'], nested: ['inner'], exports: [['default', 'Main'], ['renamed', 'foo']] },
  });

  it('gives one target and one binding per name', () => {
    const got = link(view, 'main.ts', imp('./a', ['foo', { name: 'Bar', alias: 'Baz' }]));
    expect(got.targets).toEqual([
      { to: symT('a.ts', 'foo'), prov: 'resolved' },
      { to: symT('a.ts', 'Bar'), prov: 'resolved' },
    ]);
    expect(got.bindings).toEqual([
      { local: 'foo', to: symT('a.ts', 'foo') },
      { local: 'Baz', to: symT('a.ts', 'Bar') },
    ]);
  });

  it('follows the default export', () => {
    const got = link(view, 'main.ts', imp('./a', [{ name: 'default', alias: 'Thing' }]));
    expect(got).toEqual({
      targets: [{ to: symT('a.ts', 'Main'), prov: 'resolved' }],
      bindings: [{ local: 'Thing', to: symT('a.ts', 'Main') }],
    });
  });

  it('finds an anonymous default declaration', () => {
    expect(nameOf({ 'a.ts': { defs: ['default'] } }, 'default')).toEqual(symT('a.ts', 'default'));
  });

  it('follows a renaming local export', () => {
    expect(nameOf({ 'a.ts': { defs: ['foo'], exports: [['renamed', 'foo']] } }, 'renamed')).toEqual(symT('a.ts', 'foo'));
  });

  it('gives the file for a namespace import and binds the namespace', () => {
    const got = link(view, 'main.ts', imp('./a', [{ name: '*', alias: 'ns' }]));
    expect(got).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved' }],
      bindings: [{ local: 'ns', to: fileT('a.ts') }],
    });
  });

  it('gives the file for a name it does not find there, with the name as evidence, and marks the binding', () => {
    expect(link(view, 'main.ts', imp('./a', ['missing', { name: 'inner', alias: 'deep' }]))).toEqual({
      targets: [
        { to: fileT('a.ts'), prov: 'resolved', detail: 'missing' },
        { to: fileT('a.ts'), prov: 'resolved', detail: 'inner' },
      ],
      bindings: [
        { local: 'missing', to: fileT('a.ts'), partial: true },
        { local: 'deep', to: fileT('a.ts'), partial: true },
      ],
    });
  });

  it('does the same for the default export of an expression, which no fact names', () => {
    expect(link(repo({ 'main.ts': {}, 'a.ts': { defs: ['foo'] } }), 'main.ts', imp('./a', [{ name: 'default', alias: 'value' }]))).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved', detail: 'default' }],
      bindings: [{ local: 'value', to: fileT('a.ts'), partial: true }],
    });
  });

  it('does the same for an exported name whose declaration the file does not have', () => {
    expect(named({ 'a.ts': { exports: [['shown', 'gone']] } }, 'shown')).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved', detail: 'shown' }],
      bindings: [{ local: 'shown', to: fileT('a.ts'), partial: true }],
    });
  });

  it('takes the declaration without a suffix among several of one name', () => {
    const merged = { 'a.ts': { defs: [['User', 'User+a1b2'], ['User', 'User'], ['User', 'User+c3d4']] as [string, string][] } };
    expect(named(merged, 'User')).toEqual({
      targets: [{ to: symT('a.ts', 'User'), prov: 'resolved' }],
      bindings: [{ local: 'User', to: symT('a.ts', 'User') }],
    });
  });

  it('uses the encoded symbol and calls a choice among namesakes a guess', () => {
    const two = repo({ 'main.ts': {}, 'a.ts': { defs: [['f', 'f+1111'], ['f', 'f+2222'], ['$x', '%24x']] } });
    const { targets, bindings } = link(two, 'main.ts', imp('./a', ['f']));
    expect(targets).toEqual([{ to: symT('a.ts', 'f+1111'), prov: 'heuristic' }]);
    expect(bindings).toEqual([{ local: 'f', to: symT('a.ts', 'f+1111'), prov: 'heuristic' }]);
    expect(link(two, 'main.ts', imp('./a', ['$x'])).targets[0]).toEqual({ to: symT('a.ts', '%24x'), prov: 'resolved' });
  });

  it('flags type-only names on their own targets', () => {
    const got = link(view, 'main.ts', imp('./a', [{ name: 'Bar', typeOnly: true }, 'foo', { name: 'Gone', typeOnly: true }]));
    expect(got.targets).toEqual([
      { to: symT('a.ts', 'Bar'), prov: 'resolved', flags: EdgeFlag.typeOnly },
      { to: symT('a.ts', 'foo'), prov: 'resolved' },
      { to: fileT('a.ts'), prov: 'resolved', detail: 'Gone', flags: EdgeFlag.typeOnly },
    ]);
    expect(got.bindings.map((b) => b.local)).toEqual(['Bar', 'foo', 'Gone']);
  });

  it('passes over a declaration that the file keeps to itself when the file re-exports the name', () => {
    const throughStar = { 'a.ts': { kept: ['x'], imports: [starFrom('./b')] }, 'b.ts': { defs: ['x'] } };
    expect(named(throughStar, 'x')).toEqual({
      targets: [{ to: symT('b.ts', 'x'), prov: 'resolved' }],
      bindings: [{ local: 'x', to: symT('b.ts', 'x') }],
    });
    const byName = { 'a.ts': { kept: ['x'], imports: [reexport('./b', [{ name: 'y', alias: 'x' }])] }, 'b.ts': { defs: ['y'] } };
    expect(named(byName, 'x').targets).toEqual([{ to: symT('b.ts', 'y'), prov: 'resolved' }]);
  });

  it('finds a declaration that the file keeps to itself under the name it is exported by', () => {
    const files = { 'a.ts': { kept: ['x'], exports: [['shown', 'x'] as [string, string]], imports: [starFrom('./b')] }, 'b.ts': { defs: ['shown'] } };
    expect(named(files, 'shown').targets).toEqual([{ to: symT('a.ts', 'x'), prov: 'resolved' }]);
  });

  it('misses a name that an ES module declares and does not export', () => {
    expect(named({ 'a.ts': { kept: ['x'] } }, 'x')).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved', detail: 'x' }],
      bindings: [{ local: 'x', to: fileT('a.ts'), partial: true }],
    });
    const behindReexport = { 'a.ts': { imports: [reexport('./b.mjs', ['x'])] }, 'b.mjs': { kept: ['x'] } };
    expect(named(behindReexport, 'x').targets).toEqual([{ to: fileT('b.mjs'), prov: 'resolved', detail: 'x' }]);
  });

  it.each(['a.d.ts', 'a.d.mts', 'a.js', 'a.cjs'])('takes a declaration of %s that is not marked as exported as a guess', (path) => {
    // A declaration file exports what it declares without saying so, and CommonJS has more ways to export than the facts tell.
    const view = repo({ 'main.ts': {}, [path]: { kept: ['x'] } });
    expect(link(view, 'main.ts', imp(`./${path}`, ['x']))).toEqual({
      targets: [{ to: symT(path, 'x'), prov: 'heuristic' }],
      bindings: [{ local: 'x', to: symT(path, 'x'), prov: 'heuristic' }],
    });
  });

  it('does not let a star re-export pass on what the file behind it keeps to itself', () => {
    const files = { 'a.ts': { imports: [starFrom('./b'), starFrom('./c')] }, 'b.ts': { kept: ['x'] }, 'c.ts': { defs: ['x'] } };
    expect(named(files, 'x').targets).toEqual([{ to: symT('c.ts', 'x'), prov: 'resolved' }]);
    expect(named({ 'a.ts': { imports: [starFrom('./b')] }, 'b.ts': { kept: ['x'] } }, 'x')).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved', detail: 'x' }],
      bindings: [{ local: 'x', to: fileT('a.ts'), partial: true }],
    });
  });

  it('keeps one target and binding per name when the specifier is not found', () => {
    expect(link(view, 'main.ts', imp('./nope', ['x', { name: 'y', alias: 'z', typeOnly: true }]))).toEqual({
      targets: [
        { to: noneT, prov: 'syntax', detail: './nope' },
        { to: noneT, prov: 'syntax', detail: './nope', flags: EdgeFlag.typeOnly },
      ],
      bindings: [
        { local: 'x', to: noneT },
        { local: 'z', to: noneT },
      ],
    });
  });

  it('binds names of a package to the package', () => {
    expect(link(view, 'main.ts', imp('react', ['useState', { name: 'default', alias: 'React' }])).bindings).toEqual([
      { local: 'useState', to: modT('react') },
      { local: 'React', to: modT('react') },
    ]);
  });
});

describe('imports without names', () => {
  const view = repo({ 'main.ts': {}, 'a.ts': { defs: ['a'] } });

  it('gives the file and no binding for a side-effect or dynamic import', () => {
    const want = { targets: [{ to: fileT('a.ts'), prov: 'resolved' }], bindings: [] };
    expect(link(view, 'main.ts', imp('./a'))).toEqual(want);
    expect(link(view, 'main.ts', imp('./a', [], { flags: EdgeFlag.dynamic }))).toEqual(want);
  });

  it('binds a module alias', () => {
    const got = link(view, 'main.ts', imp('./a', [], { alias: 'x', flags: EdgeFlag.dynamic }));
    expect(got.bindings).toEqual([{ local: 'x', to: fileT('a.ts') }]);
    expect(link(view, 'main.ts', imp('fs', [], { alias: 'fs' })).bindings).toEqual([{ local: 'fs', to: modT('node', 'node') }]);
  });
});

describe('re-exports', () => {
  it('binds what a re-export names for those who look into the file, not for the file itself', () => {
    const view = repo({ 'main.ts': {}, 'a.ts': { defs: ['x'] } });
    expect(link(view, 'main.ts', reexport('./a', ['x', { name: 'x', alias: 'y' }, 'gone']))).toEqual({
      targets: [
        { to: symT('a.ts', 'x'), prov: 'resolved' },
        { to: symT('a.ts', 'x'), prov: 'resolved' },
        { to: fileT('a.ts'), prov: 'resolved', detail: 'gone' },
      ],
      bindings: [
        { local: 'x', to: symT('a.ts', 'x'), reach: 'importers' },
        { local: 'y', to: symT('a.ts', 'x'), reach: 'importers' },
        { local: 'gone', to: fileT('a.ts'), partial: true, reach: 'importers' },
      ],
    });
    expect(link(view, 'main.ts', reexport('./a', [{ name: '*', alias: 'ns' }]))).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved' }],
      bindings: [{ local: 'ns', to: fileT('a.ts'), reach: 'importers' }],
    });
  });

  it('binds every name of the target of "export * from" for those who look into the file', () => {
    const view = repo({ 'main.ts': {}, 'a.ts': { defs: ['x'] } });
    expect(link(view, 'main.ts', starFrom('./a'))).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved' }],
      bindings: [{ local: '*', to: fileT('a.ts'), reach: 'importers' }],
    });
    expect(link(view, 'main.ts', starFrom('react')).bindings).toEqual([{ local: '*', to: modT('react'), reach: 'importers' }]);
    // Every name of nothing is no name.
    expect(link(view, 'main.ts', starFrom('./nope')).bindings).toEqual([]);
  });

  it('follows named, renamed and star chains', () => {
    const files = {
      'a.ts': { imports: [reexport('./b', ['x', { name: 'y', alias: 'why' }]), starFrom('./c')] },
      'b.ts': { defs: ['x', 'y'] },
      'c.ts': { imports: [starFrom('./d')] },
      'd.ts': { defs: ['z'] },
    };
    expect(nameOf(files, 'x')).toEqual(symT('b.ts', 'x'));
    expect(nameOf(files, 'why')).toEqual(symT('b.ts', 'y'));
    expect(nameOf(files, 'z')).toEqual(symT('d.ts', 'z'));
    expect(nameOf(files, 'y')).toEqual(fileT('a.ts'));
  });

  it('follows the default through a re-export but never through a star', () => {
    const files = {
      'a.ts': { imports: [reexport('./b', [{ name: 'default', alias: 'B' }]), starFrom('./b')] },
      'b.ts': { defs: ['Main'], exports: [['default', 'Main'] as [string, string]] },
    };
    expect(nameOf(files, 'B')).toEqual(symT('b.ts', 'Main'));
    expect(nameOf(files, 'default')).toEqual(fileT('a.ts'));
  });

  it('follows a namespace re-export to the file', () => {
    const files = { 'a.ts': { imports: [reexport('./b', [{ name: '*', alias: 'ns' }])] }, 'b.ts': {} };
    expect(nameOf(files, 'ns')).toEqual(fileT('b.ts'));
  });

  it('follows an import that is exported again, and only then', () => {
    const files = {
      'a.ts': {
        imports: [imp('./b', ['x', 'hidden', { name: 'default', alias: 'D' }, { name: '*', alias: 'all' }]), imp('./b', [], { alias: 'req' })],
        exports: ['x', 'all', 'req', ['default', 'D'] as [string, string]],
      },
      'b.ts': { defs: ['x', 'hidden', 'Main'], exports: [['default', 'Main'] as [string, string]] },
    };
    expect(nameOf(files, 'x')).toEqual(symT('b.ts', 'x'));
    expect(nameOf(files, 'default')).toEqual(symT('b.ts', 'Main'));
    expect(nameOf(files, 'all')).toEqual(fileT('b.ts'));
    expect(nameOf(files, 'req')).toEqual(fileT('b.ts'));
    expect(nameOf(files, 'hidden')).toEqual(fileT('a.ts'));
  });

  it.each(['ts', 'js'])('never takes an import inside a function body of a .%s file for the source of an exported name', (ending) => {
    // function load() { const helper = require('./fake'); return helper; } export { helper }
    const inBody = { flags: EdgeFlag.dynamic | EdgeFlag.lazy };
    const files = {
      [`a.${ending}`]: { imports: [imp('./fake', ['X'], inBody), imp('./fake', [], { alias: 'helper', ...inBody })], exports: ['X', 'helper', ['default', 'helper']] },
      [`fake.${ending}`]: { defs: ['X', 'helper'] },
    } as Record<string, Spec>;
    const missing = (name: string) => [{ to: fileT(`a.${ending}`), prov: 'resolved', detail: name }];
    const from = (i: ImportFact) => link(repo({ [`main.${ending}`]: {}, ...files }), `main.${ending}`, i);
    for (const name of ['X', 'helper', 'default']) expect(from(imp('./a', [name])).targets).toEqual(missing(name));
    // module.exports = helper hands on no file that only the function knows.
    if (ending === 'js') expect(from(required('./a', 'a'))).toEqual({ targets: missing('default'), bindings: [
      { local: 'a', to: fileT('a.js'), partial: true }, { local: 'a.X', to: fileT('a.js'), partial: true }, { local: 'a.helper', to: fileT('a.js'), partial: true },
    ] });
  });

  it('stops at the source file of a named re-export that lacks the name, and says which name that file lacks', () => {
    const files = { 'a.ts': { imports: [reexport('./b', [{ name: 'y', alias: 'why' }])] }, 'b.ts': {} };
    expect(named(files, 'why')).toEqual({
      targets: [{ to: fileT('b.ts'), prov: 'resolved', detail: 'y' }],
      bindings: [{ local: 'why', to: fileT('b.ts'), partial: true }],
    });
  });

  it('stays on the imported file when the name is re-exported from a package', () => {
    const files = { 'a.ts': { imports: [reexport('lodash', ['x']), starFrom('react')] } };
    expect(nameOf(files, 'x')).toEqual(fileT('a.ts'));
    expect(nameOf(files, 'y')).toEqual(fileT('a.ts'));
  });

  it('binds a name that a file re-exports from a package to the package, and one that a star may bring to the file', () => {
    const files = {
      'a.ts': { imports: [reexport('./b', ['x']), starFrom('react')] },
      'b.ts': { imports: [imp('lodash/fp', ['x'])], exports: ['x'] },
    };
    // The edge ends where the name leaves the repository; that file does not declare it, so nothing is missing there.
    expect(named(files, 'x')).toEqual({ targets: [{ to: fileT('b.ts'), prov: 'resolved' }], bindings: [{ local: 'x', to: modT('lodash') }] });
    expect(named(files, 'y')).toEqual({
      targets: [{ to: fileT('a.ts'), prov: 'resolved', detail: 'y' }],
      bindings: [{ local: 'y', to: fileT('a.ts'), partial: true }],
    });
  });

  it('calls a name that two star re-exports give differently a guess', () => {
    const files = {
      'a.ts': { imports: [starFrom('./b'), starFrom('./c'), starFrom('./d')] },
      'b.ts': { defs: ['x', 'same'] },
      'c.ts': { defs: ['x'], imports: [starFrom('./b')] },
      'd.ts': { imports: [reexport('./b', ['same'])] },
    };
    expect(named(files, 'x').targets).toEqual([{ to: symT('b.ts', 'x'), prov: 'heuristic' }]);
    // One declaration that is reached on several ways is one answer.
    expect(named(files, 'same').targets).toEqual([{ to: symT('b.ts', 'same'), prov: 'resolved' }]);
  });

  it('says of a name that no star leads to in which file it should be', () => {
    const files = {
      'a.ts': { imports: [starFrom('./b'), starFrom('./c')] },
      'b.ts': { imports: [starFrom('./empty')] },
      'c.ts': { imports: [reexport('./empty', ['x'])] },
      'empty.ts': {},
    };
    expect(named(files, 'x').targets).toEqual([{ to: fileT('empty.ts'), prov: 'resolved', detail: 'x' }]);
    expect(named(files, 'y').targets).toEqual([{ to: fileT('a.ts'), prov: 'resolved', detail: 'y' }]);
  });

  it('calls a name that a file imports twice a guess, and passes over the import that leads to nothing', () => {
    const twice = (first: string): Record<string, Spec> => ({
      'a.ts': { imports: [imp(first, ['x']), imp('./c', ['x'])], exports: ['x'] },
      'b.ts': { defs: ['x'] },
      'c.ts': { defs: ['x'] },
      'empty.ts': {},
    });
    expect(named(twice('./b'), 'x').targets).toEqual([{ to: symT('b.ts', 'x'), prov: 'heuristic' }]);
    expect(named(twice('./nope'), 'x').targets).toEqual([{ to: symT('c.ts', 'x'), prov: 'heuristic' }]);
    expect(named(twice('./empty'), 'x').targets).toEqual([{ to: symT('c.ts', 'x'), prov: 'heuristic' }]);
    expect(named(twice('./c'), 'x').targets).toEqual([{ to: symT('c.ts', 'x'), prov: 'resolved' }]);
    const packages: Record<string, Spec> = { 'a.ts': { imports: [imp('one', ['x']), imp('two', ['x'])], exports: ['x'] } };
    expect(named(packages, 'x').bindings).toEqual([{ local: 'x', to: modT('one'), prov: 'heuristic' }]);
  });

  it('is no surer of a name than of the weakest step on the way to it', () => {
    const outside = { 'named.ts': { imports: [reexport('@s/core', ['x'])] }, 'star.ts': { imports: [starFrom('@s/core')] } };
    const view = withPackage({ 'src/index.ts': { defs: ['x'] } }, undefined, outside);
    const guess = { to: symT(`${CORE}/src/index.ts`, 'x'), prov: 'heuristic' };
    expect(link(view, 'main.ts', imp('./named', ['x'])).targets).toEqual([guess]);
    expect(link(view, 'main.ts', imp('./star', ['x'])).targets).toEqual([guess]);
    expect(link(view, 'main.ts', reexport('./star', ['x'])).bindings).toEqual([{ local: 'x', ...guess, reach: 'importers' }]);
  });

  it('survives cycles', () => {
    const files = {
      'a.ts': { imports: [starFrom('./b')] },
      'b.ts': { imports: [starFrom('./a'), reexport('./c', ['loop'])] },
      'c.ts': { imports: [reexport('./b', ['loop'])] },
    };
    expect(nameOf(files, 'nothing')).toEqual(fileT('a.ts'));
    expect([fileT('a.ts'), fileT('b.ts'), fileT('c.ts')]).toContainEqual(nameOf(files, 'loop'));
  });

  it('does not let a cycle back into a barrel hide the real declaration', () => {
    const files = {
      'a.ts': { imports: [starFrom('./b'), starFrom('./c')] },
      'b.ts': { imports: [reexport('./a', ['x'])] },
      'c.ts': { defs: ['x'] },
    };
    expect(named(files, 'x').targets).toEqual([{ to: symT('c.ts', 'x'), prov: 'resolved' }]);
  });

  /** a.ts -> r1.ts -> ... -> r<hops>.ts, which declares x. */
  function chain(hops: number, hop: (spec: string) => ImportFact): Record<string, Spec> {
    const path = (i: number) => (i === 0 ? 'a' : `r${i}`);
    const files: Record<string, Spec> = { [`${path(hops)}.ts`]: { defs: ['x'] } };
    for (let i = 0; i < hops; i++) files[`${path(i)}.ts`] = { imports: [hop(`./${path(i + 1)}`)] };
    return files;
  }

  it.each([
    ['named', (spec: string) => reexport(spec, ['x'])],
    ['star', starFrom],
  ])('follows a %s chain to its end, however many files it leads through', (_kind, hop) => {
    for (const hops of [9, 5000]) expect(nameOf(chain(hops, hop), 'x')).toEqual(symT(`r${hops}.ts`, 'x'));
  });
});

describe('CommonJS', () => {
  /** `function local() {}`, `module.exports = local`, `exports.other = other`: nothing here is marked as exported. */
  const handsOut = (local: string): Spec => ({ kept: [local, 'other'], exports: [['default', local], ['other', 'other']] });
  const requireFrom = (files: Record<string, Spec>, spec = './foo') => link(repo({ 'main.js': {}, ...files }), 'main.js', required(spec, 'Foo'));

  it('takes a required file for what it assigns to module.exports', () => {
    expect(requireFrom({ 'foo.js': { kept: ['Foo'], exports: [['default', 'Foo']] } })).toEqual({
      targets: [{ to: symT('foo.js', 'Foo'), prov: 'resolved' }],
      bindings: [{ local: 'Foo', to: symT('foo.js', 'Foo') }],
    });
    // A nameless function or class that is assigned there is a declaration called default.
    expect(requireFrom({ 'foo.js': { defs: ['default'] } }).bindings).toEqual([{ local: 'Foo', to: symT('foo.js', 'default') }]);
    // `module.exports = function Foo() {}` marks the declaration, which is still no name hung on itself.
    expect(requireFrom({ 'foo.js': { defs: ['Foo'], exports: [['default', 'Foo']] } }).bindings).toEqual([{ local: 'Foo', to: symT('foo.js', 'Foo') }]);
  });

  it('binds what a file hangs on the thing it hands out behind the name of that thing: "Foo.other" beside "Foo"', () => {
    // exports = module.exports = Foo; exports.other = other
    expect(requireFrom({ 'foo.js': handsOut('Foo') })).toEqual({
      targets: [{ to: symT('foo.js', 'Foo'), prov: 'resolved' }],
      bindings: [{ local: 'Foo', to: symT('foo.js', 'Foo') }, { local: 'Foo.other', to: symT('foo.js', 'other') }],
    });
    // exports.renamed = other; exports.inline = function () {}; exports.gone = something.that.is.no.declaration; module.exports.Foo = Foo
    const more: Spec = { kept: ['Foo', 'other'], defs: ['inline'], exports: [['default', 'Foo'], ['renamed', 'other'], ['gone', 'nowhere'], ['Foo', 'Foo']] };
    expect(requireFrom({ 'foo.js': more }).bindings).toEqual([
      { local: 'Foo', to: symT('foo.js', 'Foo') },
      { local: 'Foo.renamed', to: symT('foo.js', 'other') },
      { local: 'Foo.gone', to: fileT('foo.js'), partial: true },
      { local: 'Foo.Foo', to: symT('foo.js', 'Foo') },
      { local: 'Foo.inline', to: symT('foo.js', 'inline') },
    ]);
  });

  it('takes a default import of the file for the same thing, as Node does', () => {
    const importFrom = (files: Record<string, Spec>, spec: string, name = 'default') =>
      link(repo({ 'main.mjs': {}, ...files }), 'main.mjs', imp(spec, [{ name, alias: 'Foo' }]));
    expect(importFrom({ 'foo.cjs': handsOut('Foo') }, './foo.cjs')).toEqual({
      targets: [{ to: symT('foo.cjs', 'Foo'), prov: 'resolved' }],
      bindings: [{ local: 'Foo', to: symT('foo.cjs', 'Foo') }, { local: 'Foo.other', to: symT('foo.cjs', 'other') }],
    });
    // exports.a = b: what is imported is the object with all the names of the file.
    expect(importFrom({ 'foo.js': { kept: ['b'], exports: [['a', 'b']] } }, './foo.js')).toEqual({
      targets: [{ to: fileT('foo.js'), prov: 'resolved' }],
      bindings: [{ local: 'Foo', to: fileT('foo.js') }],
    });
    const again = { 'index.mjs': { imports: [reexport('./foo.cjs', [{ name: 'default', alias: 'Shown' }])] }, 'foo.cjs': { kept: ['b'], exports: [['a', 'b'] as [string, string]] } };
    expect(importFrom(again, './index.mjs', 'Shown').targets).toEqual([{ to: fileT('foo.cjs'), prov: 'resolved' }]);
    // In an ES module the default export is one name of many: nothing hangs on it, and it can be missing.
    expect(importFrom({ 'foo.mjs': handsOut('Foo') }, './foo.mjs').bindings).toEqual([{ local: 'Foo', to: symT('foo.mjs', 'Foo') }]);
    expect(importFrom({ 'foo.mjs': { defs: ['b'] } }, './foo.mjs').bindings).toEqual([{ local: 'Foo', to: fileT('foo.mjs'), partial: true }]);
    // const { default: Foo } = require('./foo') asks for a name that the file may lack.
    expect(link(repo({ 'main.js': {}, 'foo.js': { kept: ['b'], exports: [['a', 'b']] } }), 'main.js', imp('./foo', [{ name: 'default', alias: 'Foo' }], { flags: EdgeFlag.dynamic })).targets).toEqual([
      { to: fileT('foo.js'), prov: 'resolved', detail: 'default' },
    ]);
  });

  it.each(['data.json', 'theme.css', 'App.vue', 'logo.svg'])('misses no default export in %s: what is no script is one itself', (path) => {
    const view = repo({ 'main.ts': {}, [path]: {} });
    expect(link(view, 'main.ts', imp(`./${path}`, [{ name: 'default', alias: 'x' }]))).toEqual({
      targets: [{ to: fileT(path), prov: 'resolved' }],
      bindings: [{ local: 'x', to: fileT(path) }],
    });
  });

  it('takes the last value that a file gives to module.exports, or to a name, as a guess when there are several', () => {
    const branches: Spec = { kept: ['Prod', 'Dev'], exports: [['default', 'Prod'], ['default', 'Dev'], ['made', 'Dev'], ['made', 'Prod']] };
    expect(requireFrom({ 'foo.js': branches })).toEqual({
      targets: [{ to: symT('foo.js', 'Dev'), prov: 'heuristic' }],
      bindings: [{ local: 'Foo', to: symT('foo.js', 'Dev'), prov: 'heuristic' }, { local: 'Foo.made', to: symT('foo.js', 'Prod'), prov: 'heuristic' }],
    });
    // module.exports = Foo; module.exports = function () {}
    expect(requireFrom({ 'foo.js': { kept: ['Foo'], defs: ['default'], exports: [['default', 'Foo']] } }).targets).toEqual([{ to: symT('foo.js', 'Foo'), prov: 'heuristic' }]);
    // The same value given twice leaves no doubt.
    expect(requireFrom({ 'foo.js': { kept: ['Foo'], exports: [['default', 'Foo'], ['default', 'Foo']] } }).targets).toEqual([{ to: symT('foo.js', 'Foo'), prov: 'resolved' }]);
  });

  it('takes a required file that assigns only names for the module as a whole', () => {
    expect(requireFrom({ 'foo.js': { kept: ['b'], exports: [['a', 'b']] } })).toEqual({
      targets: [{ to: fileT('foo.js'), prov: 'resolved' }],
      bindings: [{ local: 'Foo', to: fileT('foo.js') }],
    });
  });

  it('follows module.exports through the files that hand it on', () => {
    const files = {
      'index.js': { imports: [required('./lib/app', 'app'), required('./lib/route', 'Route')], exports: [['default', 'app'], ['Route', 'Route']] as [string, string][] },
      'lib/app.js': handsOut('createApplication'),
      'lib/route.js': handsOut('Route'),
    };
    expect(requireFrom(files, './index').bindings).toEqual([
      { local: 'Foo', to: symT('lib/app.js', 'createApplication') },
      { local: 'Foo.Route', to: symT('lib/route.js', 'Route') },
      { local: 'Foo.other', to: symT('lib/app.js', 'other') },
    ]);
    // const { Route } = require('./index')
    const picked = link(repo({ 'main.js': {}, ...files }), 'main.js', imp('./index', ['Route'], { flags: EdgeFlag.dynamic }));
    expect(picked.bindings).toEqual([{ local: 'Route', to: symT('lib/route.js', 'Route') }]);
  });

  it('goes on in the file whose exports another one hands on', () => {
    // const api = require('./lib/api'); module.exports = api; api.own = own
    const passes = (api: Spec): Record<string, Spec> => ({
      'index.js': { kept: ['own'], imports: [required('./lib/api', 'api')], exports: [['default', 'api'], ['own', 'own']] },
      'lib/api.js': api,
    });
    const pick = (files: Record<string, Spec>, name: string, spec = './index') =>
      link(repo({ 'main.js': {}, ...files }), 'main.js', imp(spec, [name], { flags: EdgeFlag.dynamic }));

    const names = passes({ kept: ['Router'], exports: ['Router'] });
    expect(pick(names, 'Router').targets).toEqual([{ to: symT('lib/api.js', 'Router'), prov: 'resolved' }]);
    expect(pick(names, 'own').targets).toEqual([{ to: symT('index.js', 'own'), prov: 'resolved' }]);
    expect(pick(names, 'gone')).toEqual({
      targets: [{ to: fileT('lib/api.js'), prov: 'resolved', detail: 'gone' }],
      bindings: [{ local: 'gone', to: fileT('lib/api.js'), partial: true }],
    });
    // What hangs on the function of the one file hangs on it in the other as well.
    expect(requireFrom(passes(handsOut('create')), './index').bindings).toEqual([
      { local: 'Foo', to: symT('lib/api.js', 'create') },
      { local: 'Foo.own', to: symT('index.js', 'own') },
      { local: 'Foo.other', to: symT('lib/api.js', 'other') },
    ]);
    // One that hands on something else on another line may not have them.
    const either = passes({ kept: ['Router'], exports: ['Router'] });
    either['index.js']!.exports!.unshift(['default', 'own']);
    expect(pick(either, 'Router').targets).toEqual([{ to: symT('lib/api.js', 'Router'), prov: 'heuristic' }]);
    // A package has names that nobody here knows.
    const wrapped = { 'index.js': { imports: [required('express', 'api')], exports: [['default', 'api'] as [string, string]] } };
    expect(pick(wrapped, 'Router')).toEqual({ targets: [{ to: fileT('index.js'), prov: 'resolved' }], bindings: [{ local: 'Router', to: modT('express') }] });
    // const { create: api } = require('./lib/api'); module.exports = api: one name of the other file is handed on, and not the others with it.
    const part = passes({ ...handsOut('create'), exports: ['create', 'other'] });
    part['index.js']!.imports = [imp('./lib/api', [{ name: 'create', alias: 'api' }], { flags: EdgeFlag.dynamic })];
    expect(requireFrom(part, './index').bindings).toEqual([{ local: 'Foo', to: symT('lib/api.js', 'create') }, { local: 'Foo.own', to: symT('index.js', 'own') }]);
    expect(pick(part, 'other').targets).toEqual([{ to: fileT('index.js'), prov: 'resolved', detail: 'other' }]);
    // The default export of an ES module is one name of many.
    const module = { 'index.mjs': passes({})['index.js']!, 'lib/api.js': { kept: ['Router'], exports: ['Router'] } };
    expect(pick(module, 'Router', './index.mjs').targets).toEqual([{ to: fileT('index.mjs'), prov: 'resolved', detail: 'Router' }]);
    // Two files that hand on each other end the search.
    const circle = { 'index.js': passes({})['index.js']!, 'lib/api.js': { imports: [required('../index', 'back')], exports: [['default', 'back'] as [string, string]] } };
    expect(pick(circle, 'Router').targets[0]!.to.t).toBe('file');
    expect(requireFrom(circle, './index').targets[0]!.to.t).toBe('file');
  });

  it('goes on through as many files as hand on the exports of another one', () => {
    const files: Record<string, Spec> = { 'r5000.js': handsOut('create') };
    for (let i = 0; i < 5000; i++) files[`r${i}.js`] = { imports: [required(`./r${i + 1}`, 'api')], exports: [['default', 'api']] };
    expect(requireFrom(files, './r0').bindings).toEqual([{ local: 'Foo', to: symT('r5000.js', 'create') }, { local: 'Foo.other', to: symT('r5000.js', 'other') }]);
  });

  it('marks what a file hands out when the declaration of it is not there, and does not take the whole module for it', () => {
    expect(requireFrom({ 'foo.js': { kept: ['other'], exports: [['default', 'gone']] } })).toEqual({
      targets: [{ to: fileT('foo.js'), prov: 'resolved', detail: 'default' }],
      bindings: [{ local: 'Foo', to: fileT('foo.js'), partial: true }],
    });
  });

  it('reads only a call of require this way: "import x = require()" names the module as a whole', () => {
    const view = repo({ 'main.ts': {}, 'foo.ts': handsOut('Foo') });
    expect(link(view, 'main.ts', imp('./foo', [], { alias: 'x' })).bindings).toEqual([{ local: 'x', to: fileT('foo.ts') }]);
    expect(link(view, 'main.ts', imp('./foo', [{ name: '*', alias: 'ns' }])).bindings).toEqual([{ local: 'ns', to: fileT('foo.ts') }]);
  });

  it('binds a required package to the package', () => {
    expect(requireFrom({}, 'express')).toEqual({ targets: [{ to: modT('express'), prov: 'syntax' }], bindings: [{ local: 'Foo', to: modT('express') }] });
  });

  describe('of a file that is an ES module', () => {
    /** `export default Foo`, `export const Bar`: the facts are those of `module.exports = Foo`, `exports.Bar = Bar`. */
    const module: Spec = { defs: ['Foo', 'Bar'], exports: [['default', 'Foo']] };
    const whole = (path: string) => ({ targets: [{ to: fileT(path), prov: 'resolved' }], bindings: [{ local: 'Foo', to: fileT(path) }] });
    const handedOut = (path: string) => ({
      targets: [{ to: symT(path, 'Foo'), prov: 'resolved' }],
      bindings: [{ local: 'Foo', to: symT(path, 'Foo') }, { local: 'Foo.Bar', to: symT(path, 'Bar') }],
    });
    /** main.js and foo.js in the directory `pkg`, below package.json files with these texts. */
    const below = (manifests: Record<string, string>) =>
      repo({ 'pkg/main.js': {}, 'pkg/foo.js': module, ...Object.fromEntries(Object.keys(manifests).map((path) => [path, {}])) }, [], manifests);

    it.each(['foo.mjs', 'foo.mts', 'foo.ts', 'foo.tsx', 'foo.cts'])('takes %s as a whole: require() gives the namespace, where "default" is one name of many', (path) => {
      expect(requireFrom({ [path]: module }, `./${path}`)).toEqual(whole(path));
    });

    it('knows a ".js" file for one by an import statement, which CommonJS does not have', () => {
      expect(requireFrom({ 'foo.js': { ...module, imports: [imp('./bar', ['x'])] }, 'bar.js': {} })).toEqual(whole('foo.js'));
      expect(requireFrom({ 'foo.js': { ...module, imports: [starFrom('./bar')] }, 'bar.js': {} })).toEqual(whole('foo.js'));
      // require() and import() are calls, and CommonJS has both.
      expect(requireFrom({ 'foo.js': { ...module, imports: [required('./bar', 'bar'), imp('./bar', [], { flags: EdgeFlag.dynamic })] }, 'bar.js': {} })).toEqual(handedOut('foo.js'));
    });

    it('knows a ".js" file for one by "type": "module" in the nearest package.json above it', () => {
      const from = (view: RepoView) => link(view, 'pkg/main.js', required('./foo', 'Foo'));
      expect(from(below({ 'package.json': '{ "type": "module" }' }))).toEqual(whole('pkg/foo.js'));
      expect(from(below({ 'pkg/package.json': '{ "type": "module" }', 'package.json': '{}' }))).toEqual(whole('pkg/foo.js'));
      // The nearest one decides, also when it says nothing.
      expect(from(below({ 'pkg/package.json': '{}', 'package.json': '{ "type": "module" }' }))).toEqual(handedOut('pkg/foo.js'));
      expect(from(below({ 'package.json': '{ "type": "commonjs" }' }))).toEqual(handedOut('pkg/foo.js'));
      expect(from(below({ 'package.json': '{ "type": ' }))).toEqual(handedOut('pkg/foo.js'));
      expect(from(below({}))).toEqual(handedOut('pkg/foo.js'));
    });

    it('takes ".jsx" for one as ".js"', () => {
      expect(requireFrom({ 'foo.jsx': module }, './foo.jsx')).toEqual(handedOut('foo.jsx'));
      expect(requireFrom({ 'foo.jsx': { ...module, imports: [imp('./bar')] }, 'bar.js': {} }, './foo.jsx')).toEqual(whole('foo.jsx'));
    });

    it('takes ".cjs" for CommonJS whatever the package.json says', () => {
      const view = repo({ 'main.js': {}, 'foo.cjs': module, 'package.json': {} }, [], { 'package.json': '{ "type": "module" }' });
      expect(link(view, 'main.js', required('./foo.cjs', 'Foo'))).toEqual(handedOut('foo.cjs'));
    });
  });
});

describe('many imports of one repository', () => {
  it('gives the same answer whatever was looked up before', () => {
    // a and b pass on each other, and each has an x of its own from elsewhere. On the way from the one the other has no more than that.
    const view = repo({
      'main.ts': {},
      'a.ts': { imports: [starFrom('./b'), starFrom('./one')] },
      'b.ts': { imports: [starFrom('./a'), starFrom('./two')] },
      'one.ts': { defs: ['x'] },
      'two.ts': { defs: ['x'] },
    });
    const answers = { './a': { to: symT('two.ts', 'x'), prov: 'heuristic' }, './b': { to: symT('one.ts', 'x'), prov: 'heuristic' } };
    for (const order of [['./a', './b'], ['./b', './a']] as const) {
      const state = ecmascriptResolver.prepare(view);
      for (const spec of order) expect(ecmascriptResolver.link('main.ts', imp(spec, ['x']), view, state).targets).toEqual([answers[spec]]);
    }
  });

  it('does not go through all files behind a barrel again for every import of it', () => {
    /** How often the resolver asks for a file while each name of a barrel over so many files is imported once. */
    const questions = (size: number): number => {
      const each = Array.from({ length: size }, (_, i) => i);
      const view = repo({ 'main.ts': {}, 'a.ts': { imports: each.map((i) => starFrom(`./m${i}`)) }, ...Object.fromEntries(each.map((i) => [`m${i}.ts`, { defs: [`x${i}`] }])) });
      const state = ecmascriptResolver.prepare(view);
      let count = 0;
      const counted = <K extends 'has' | 'get'>(method: K) => ((path: string) => (count++, view.files[method](path))) as RepoView['files'][K];
      const files = { ...view, files: { ...view.files, has: counted('has'), get: counted('get') } as RepoView['files'] };
      for (const i of each) expect(ecmascriptResolver.link('main.ts', imp('./a', [`x${i}`]), files, state).targets[0]!.to).toEqual(symT(`m${i}.ts`, `x${i}`));
      return count;
    };
    expect(questions(200)).toBeLessThan(3 * questions(100));
  });

  it('answers each file, each language and each way of import for itself', () => {
    const own = (name: string): string => JSON.stringify({ name, exports: './own.js' });
    const exports = { types: './index.d.ts', import: './index.mjs', require: './index.cjs' };
    const view = repo(
      Object.fromEntries(['a/main.js', 'a/x.js', 'a/own.js', 'a/package.json', 'b/main.js', 'b/x.js', 'b/own.js', 'b/package.json', 'b/main.ts', `${CORE}/index.d.ts`, `${CORE}/index.mjs`, `${CORE}/index.cjs`].map((path) => [path, {}])),
      [mod('@s/core', CORE)],
      { 'a/package.json': own('a'), 'b/package.json': own('b'), [`${CORE}/package.json`]: JSON.stringify({ exports }) },
    );
    const state = ecmascriptResolver.prepare(view);
    const from = (path: string, i: ImportFact) => ecmascriptResolver.link(path, i, view, state).targets[0]!.to;
    const beside = imp('./x');
    expect(from('a/main.js', beside)).toEqual(fileT('a/x.js'));
    expect(from('b/main.js', beside)).toEqual(fileT('b/x.js'));
    expect(from('a/main.js', imp('a'))).toEqual(fileT('a/own.js'));
    expect(from('b/main.js', imp('b'))).toEqual(fileT('b/own.js'));
    expect(from('b/main.js', imp('@s/core'))).toEqual(inCore('index.mjs'));
    expect(from('b/main.js', required('@s/core', 'core'))).toEqual(inCore('index.cjs'));
    for (const how of [imp('@s/core'), required('@s/core', 'core')]) expect(from('b/main.ts', how)).toEqual(inCore('index.d.ts'));
  });
});

describe('base types through the names that this resolver binds', () => {
  const languages = loadLanguages();
  /** A class as the queries give it: exported, on the line below the imports, with the bases of its head. */
  const cls = (name: string, ...bases: string[]): DefFact => ({
    kind: 'type', tag: 'class', name, sym: name, parent: -1, l0: 2, l1: 2, sig: `class ${name}`, flags: DefFlag.exported,
    ...(bases.length > 0 && { bases: bases.map((base) => ({ name: base, rel: 'inherits' as const, line: 2 })) }),
  });
  const source = (lang: string, defs: DefFact[], extra: Partial<FileFacts> = {}): FileFacts => ({
    v: FACTS_VERSION, lang, loc: 2, errors: 0, defs, imports: [], exports: [], refs: [], ...extra,
  });
  const ts = (defs: DefFact[], imports: ImportFact[] = []): FileFacts => source('typescript', defs, { imports });

  /** Where the base of every class leads: the address and how certain it is, or '?' and the name when nothing was found. */
  function bases(files: Record<string, FileFacts>): Record<string, string> {
    const view: RepoView = { files: new Map(Object.entries(files)), dirs: new Set(['']), modules: [], readText: () => null };
    const found: Record<string, string> = {};
    for (const { kind, src, dst, prov, detail } of linkRepo(view, languages).edges) {
      if (kind === 'inherits') found[src] = dst === null ? `? ${detail}` : `${dst} ${prov}`;
    }
    return found;
  }

  it('a base written through a name that was not found leads to the file as a guess, not to a namesake in it', () => {
    expect(bases({
      'value.ts': ts([cls('Foo')]),
      'user.ts': ts(
        [cls('FromMissing', 'missing.Foo'), cls('FromExpression', 'value.Foo')],
        [imp('./value', ['missing', { name: 'default', alias: 'value' }])],
      ),
    })).toEqual({ 'user.ts::FromMissing': 'value.ts heuristic', 'user.ts::FromExpression': 'value.ts heuristic' });
  });

  it('a base written through a namespace finds what a barrel re-exports, by name and with "export *"', () => {
    expect(bases({
      'shapes.ts': ts([cls('Shown'), cls('Square')]),
      'index.ts': ts([], [starFrom('./shapes'), reexport('./shapes', [{ name: 'Square', alias: 'Box' }])]),
      'user.ts': ts([cls('A', 'ns.Shown'), cls('B', 'ns.Box')], [imp('./index', [{ name: '*', alias: 'ns' }])]),
    })).toEqual({ 'user.ts::A': 'shapes.ts::Shown resolved', 'user.ts::B': 'shapes.ts::Square resolved' });
  });

  it('a name that a file only re-exports is no name of that file', () => {
    expect(bases({
      'base.ts': ts([cls('Base')]),
      'barrel.ts': ts([cls('Local', 'Base')], [reexport('./base', ['Base']), starFrom('./base')]),
    })).toEqual({ 'barrel.ts::Local': '? Base' });
  });

  const js = (defs: DefFact[], extra: Partial<FileFacts> = {}): FileFacts => source('javascript', defs, extra);
  /** A class of a CommonJS file, which marks nothing: what it gives to others is in its export facts. */
  const own = (name: string, ...bases: string[]): DefFact => ({ ...cls(name, ...bases), flags: 0 });

  it('a class that extends what it required finds the class that the file hands out, or a name of the module', () => {
    expect(bases({
      'foo.js': js([cls('Foo')], { exports: [{ name: 'default', local: 'Foo', line: 3 }] }),
      'tools.js': js([cls('Bar')], { exports: [{ name: 'Bar', local: 'Bar', line: 3 }] }),
      'app.js': js([cls('A', 'Foo'), cls('B', 'tools.Bar')], { imports: [required('./foo', 'Foo'), required('./tools', 'tools')] }),
    })).toEqual({ 'app.js::A': 'foo.js::Foo resolved', 'app.js::B': 'tools.js::Bar resolved' });
  });

  it('a class that extends a name behind a default import of a CommonJS file finds what the file hangs on its exports', () => {
    const named = js([own('N')], { exports: [{ name: 'N', local: 'N', line: 3 }] });
    const main = js([own('Main'), own('Side')], { exports: [{ name: 'default', local: 'Main', line: 3 }, { name: 'Side', local: 'Side', line: 3 }] });
    const byDefault = (spec: string, alias: string): ImportFact => imp(spec, [{ name: 'default', alias }]);
    expect(bases({
      'named.cjs': named,
      'main.cjs': main,
      'app.mjs': js([own('A', 'named.N'), own('B', 'Main'), own('C', 'Main.Side')], { imports: [byDefault('./named.cjs', 'named'), byDefault('./main.cjs', 'Main')] }),
    })).toEqual({ 'app.mjs::A': 'named.cjs::N resolved', 'app.mjs::B': 'main.cjs::Main resolved', 'app.mjs::C': 'main.cjs::Side resolved' });
  });

  it('a class that extends a name hung on what it required finds that name, and one that is not hung there finds nothing', () => {
    // function create() {}; class Extra {}; class Inner {}; exports = module.exports = create; exports.Extra = Extra
    const factory = js([own('create'), own('Extra'), own('Inner')], {
      exports: [{ name: 'default', local: 'create', line: 3 }, { name: 'Extra', local: 'Extra', line: 3 }],
    });
    expect(bases({
      'factory.js': factory,
      'app.js': js([own('A', 'factory'), own('B', 'factory.Extra'), own('C', 'factory.Inner')], { imports: [required('./factory', 'factory')] }),
    })).toEqual({ 'app.js::A': 'factory.js::create resolved', 'app.js::B': 'factory.js::Extra resolved', 'app.js::C': '? factory.Inner' });
  });
});
