import { extname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { combineModules, declaredName, readModules } from '../../src/core/manifests/index.ts';
import type { FileFacts, ModuleFact } from '../../src/core/types.ts';

const mod = (name: string, root: string, eco: ModuleFact['eco'], deps: string[] = []): ModuleFact => ({ name, root, eco, manifest: `${root}${root ? '/' : ''}manifest`, deps });

describe('combineModules', () => {
  it('orders modules by root, then ecosystem, then name', () => {
    const out = combineModules([[mod('b', 'packages/b', 'npm'), mod('root', '', 'npm')], [mod('a', 'packages/a', 'cargo')]]);
    expect(out.map((m) => m.name)).toEqual(['root', 'a', 'b']);
  });

  it('keeps the first module of a name and renames the others after their ecosystem', () => {
    const out = combineModules([[mod('core', 'js/core', 'npm')], [mod('core', 'rust/core', 'cargo')]]);
    expect(out.map((m) => [m.name, m.root])).toEqual([['core', 'js/core'], ['core+cargo', 'rust/core']]);
  });

  it('adds the root path when the ecosystem alone does not make the name unique', () => {
    const out = combineModules([[mod('core', 'a', 'npm'), mod('core', 'b', 'npm'), mod('core', 'c', 'npm')]]);
    expect(out.map((m) => m.name)).toEqual(['core', 'core+npm', 'core+npm+c']);
  });

  it('a directory that stands in for a module never takes the name of a declared one', () => {
    const out = combineModules([[mod('Core', 'Core', 'folder'), mod('App', 'App', 'folder')], [mod('Core', 'Sources/Core', 'swiftpm')]]);
    expect(out.map((m) => [m.name, m.root])).toEqual([['Core', 'Sources/Core'], ['App', 'App'], ['Core+folder', 'Core']]);
    expect(out.map(declaredName)).toEqual(['Core', 'App', 'Core']);
  });

  it('drops an exact duplicate reported twice', () => {
    const out = combineModules([[mod('x', 'p', 'npm')], [mod('x', 'p', 'npm')]]);
    expect(out).toHaveLength(1);
  });
});

describe('declaredName', () => {
  it('is the name that the manifest gives, also when the list calls the module otherwise', () => {
    const declared = [
      mod('core', 'a', 'npm'), mod('core', 'b', 'cargo'), mod('core', 'c', 'cargo'),
      mod('@s/ui', 'ui', 'npm'), mod('@s/ui', 'ui/old', 'npm'), mod('@s/ui', 'ui/older', 'npm'),
    ];
    const out = combineModules([declared]);
    expect(out.map((m) => m.name)).toEqual(['core', 'core+cargo', 'core+cargo+c', '@s/ui', '@s/ui+npm', '@s/ui+npm+ui/older']);
    expect(out.map(declaredName)).toEqual(['core', 'core', 'core', '@s/ui', '@s/ui', '@s/ui']);
  });

  it('keeps a plus sign that belongs to the name', () => {
    const out = combineModules([[mod('c++', 'a', 'cargo'), mod('c++', 'b', 'cargo'), mod('x+npm', 'c', 'cargo'), mod('x+d', 'd', 'npm')]]);
    expect(out.map(declaredName)).toEqual(['c++', 'c++', 'x+npm', 'x+d']);
  });
});

const languages = loadLanguages();
const factsOf = (path: string): FileFacts => ({
  v: 1, lang: languages.byExtension(extname(path))?.id ?? '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [],
});

function modulesOf(sources: Record<string, string>): ModuleFact[] {
  const files = new Map(Object.keys(sources).map((path) => [path, factsOf(path)]));
  return readModules(files, (path) => sources[path] ?? null, languages);
}
const read = (sources: Record<string, string>) => modulesOf(sources).map((m) => [m.name, m.root]);

describe('readModules', () => {
  it('drops a module whose root holds no discovered file, directly or below', () => {
    const out = read({
      'Package.swift': 'targets: [.target(name: "Lib"), .target(name: "Deep"), .target(name: "Gone")]',
      'Sources/LibExtras/a.swift': '',
      'Sources/Deep/x/y.swift': '',
      'Sources/Gone.swift': '',
    });
    expect(out).toEqual([['Deep', 'Sources/Deep']]);
  });

  it('keeps a module at the repository root', () => {
    expect(read({ 'go.mod': 'module m\n' })).toEqual([['m', '']]);
  });

  it('does not let a dropped module take a name', () => {
    const out = read({
      'Package.swift': 'targets: [.target(name: "core")]',
      'b/go.mod': 'module core\n',
    });
    expect(out).toEqual([['core', 'b']]);
  });
});

describe('directories as modules', () => {
  it('when no manifest declares a module, every top-level directory with a file of a known language is one', () => {
    expect(modulesOf({ 'App/Main.swift': '', 'App/Other.swift': '', 'Kit/Sources/Deep/View.swift': '' })).toEqual([
      { name: 'App', root: 'App', eco: 'folder', manifest: '', deps: [] },
      { name: 'Kit', root: 'Kit', eco: 'folder', manifest: '', deps: [] },
    ]);
  });

  it('a directory without such a file is none, and files of the root belong to none', () => {
    expect(read({ 'main.py': '', 'README.md': '', 'docs/guide.md': '', 'docs/img/logo': '', 'src/a.py': '' })).toEqual([['src', 'src']]);
    expect(read({ 'main.py': '', 'docs/guide.md': '' })).toEqual([]);
    expect(read({})).toEqual([]);
  });

  it('one module declared anywhere is enough while files only see each other through imports: then no directory is one', () => {
    expect(read({ 'web/package.json': '{"name": "web"}', 'web/a.ts': '', 'api/b.py': '' })).toEqual([['web', 'web']]);
    expect(read({ 'go.mod': 'module m\n', 'web/a.ts': '' })).toEqual([['m', '']]);
  });

  it('manifests that declare none leave the directories', () => {
    expect(read({ 'web/package.json': '{}', 'web/a.ts': '', 'api/b.py': '' })).toEqual([['api', 'api'], ['web', 'web']]);
  });

  it('so does a manifest whose only module holds no file', () => {
    expect(read({ 'Package.swift': 'targets: [.target(name: "Gone")]', 'App/Main.swift': '' })).toEqual([['App', 'App']]);
  });

  it('do not depend on the order of the files', () => {
    const sources = { 'b/x.ts': '', 'a/y/z.ts': '', 'c/w.py': '', 'a/v.py': '' };
    expect(read(Object.fromEntries(Object.entries(sources).reverse()))).toEqual(read(sources));
    expect(read(sources)).toEqual([['a', 'a'], ['b', 'b'], ['c', 'c']]);
  });
});

describe('directories as modules beside declared ones', () => {
  const folder = (name: string): ModuleFact => ({ name, root: name, eco: 'folder', manifest: '', deps: [] });
  const app = { 'App/Main.swift': '', 'App/Views/Home.swift': '', 'Kit/Sources/Deep/View.swift': '', 'Shared.swift': '', 'docs/guide.md': '' };

  it('an Xcode project beside a package.json: every top-level directory with Swift files is one', () => {
    expect(modulesOf({ ...app, 'package.json': '{"name": "site"}', 'web/a.ts': '', 'scripts/b.py': '' })).toEqual([
      { name: 'site', root: '', eco: 'npm', manifest: 'package.json', deps: [] }, folder('App'), folder('Kit'),
    ]);
  });

  it('beside a small Swift package with build tools: all but the directory that is, or holds, a module of that package', () => {
    const flat = 'let package = Package(name: "BuildTools", targets: [.target(name: "BuildTools", path: "")])';
    expect(read({ ...app, 'BuildTools/Package.swift': flat, 'BuildTools/Empty.swift': '' })).toEqual([['BuildTools', 'BuildTools'], ['App', 'App'], ['Kit', 'Kit']]);
    const nested = 'let package = Package(name: "Tools", targets: [.target(name: "Lint")])';
    expect(read({ ...app, 'Tools/Package.swift': nested, 'Tools/Sources/Lint/a.swift': '', 'Tools/Plugins/b.swift': '' })).toEqual([
      ['Lint', 'Tools/Sources/Lint'], ['App', 'App'], ['Kit', 'Kit'],
    ]);
  });

  it('also one whose name only begins like the directory of a declared module, or the other way round', () => {
    const manifest = (name: string) => ({ [`${name}/Package.swift`]: `let package = Package(name: "${name}", targets: [.target(name: "${name}", path: "")])`, [`${name}/a.swift`]: '' });
    expect(read({ ...manifest('Application'), 'App/Main.swift': '' })).toEqual([['Application', 'Application'], ['App', 'App']]);
    expect(read({ ...manifest('App'), 'Application/Main.swift': '' })).toEqual([['App', 'App'], ['Application', 'Application']]);
  });

  it('none when a module of the ecosystem holds the whole repository', () => {
    const manifest = 'let package = Package(name: "All", targets: [.target(name: "All", path: ".")])';
    expect(read({ ...app, 'Package.swift': manifest })).toEqual([['All', '']]);
  });

  it('none for the files of the root, as the manifest of a Swift package is one', () => {
    const manifest = 'let package = Package(name: "Kit", targets: [.target(name: "Kit")])';
    expect(read({ 'Package.swift': manifest, 'Sources/Kit/a.swift': '', 'Shared.swift': '' })).toEqual([['Kit', 'Sources/Kit']]);
  });

  it('a directory that is the root of a declared module of any ecosystem stays that module', () => {
    expect(read({ 'web/package.json': '{"name": "site"}', 'web/ios/App.swift': '', 'App/Main.swift': '' })).toEqual([['site', 'web'], ['App', 'App']]);
  });

  it('one that only holds modules of other ecosystems is one', () => {
    expect(read({ 'packages/mobile/package.json': '{"name": "mobile"}', 'packages/mobile/ios/App.swift': '' })).toEqual([
      ['mobile', 'packages/mobile'], ['packages', 'packages'],
    ]);
  });

  it('a TypeScript project with one Python script stays as it is', () => {
    expect(read({ 'package.json': '{"name": "site"}', 'src/a.ts': '', 'scripts/b.py': '' })).toEqual([['site', '']]);
  });

  it('C#, for which no manifest is read: every top-level directory with its files is one, beside a stray manifest too', () => {
    const files = { 'src/Shop/Order.cs': '', 'tests/OrderTests.cs': '', 'tools/build.py': '', 'Build.cs': '' };
    expect(read(files)).toEqual([['src', 'src'], ['tests', 'tests'], ['tools', 'tools']]);
    expect(read({ ...files, 'package.json': '{"name": "assets"}' })).toEqual([['assets', ''], ['src', 'src'], ['tests', 'tests']]);
  });

  it('each language is asked about the modules of its own ecosystem only', () => {
    const swift = { 'Package.swift': 'let package = Package(name: "Kit", targets: [.target(name: "Kit")])', 'Sources/Kit/a.swift': '' };
    expect(read(swift)).toEqual([['Kit', 'Sources/Kit']]);
    expect(read({ ...swift, 'Sources/Native/b.cs': '' })).toEqual([['Kit', 'Sources/Kit'], ['Sources', 'Sources']]);
  });

  it('do not depend on the order of the files', () => {
    const site = '{"name": "site", "workspaces": ["web"]}';
    const sources = { ...app, 'package.json': site, 'Zoo/a.cs': '', 'web/package.json': '{"name": "App"}', 'web/b.ts': '' };
    expect(read(Object.fromEntries(Object.entries(sources).reverse()))).toEqual(read(sources));
    expect(read(sources)).toEqual([['site', ''], ['App', 'web'], ['App+folder', 'App'], ['Kit', 'Kit'], ['Zoo', 'Zoo']]);
  });
});
