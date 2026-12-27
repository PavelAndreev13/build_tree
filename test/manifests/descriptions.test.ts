import { describe, expect, it } from 'vitest';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { readModules } from '../../src/core/manifests/index.ts';
import type { Description, FileFacts } from '../../src/core/types.ts';

const languages = loadLanguages();
const facts: FileFacts = { v: 1, lang: '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [] };

/** What the manifests say about each module, by its name. */
function read(sources: Record<string, string | string[]>): Record<string, Description | undefined> {
  const text = new Map(Object.entries(sources).map(([path, body]) => [path, typeof body === 'string' ? body : body.join('\n')]));
  const modules = readModules(new Map([...text.keys()].map((path) => [path, facts])), (path) => text.get(path) ?? null, languages);
  return Object.fromEntries(modules.map((module) => [module.name, module.doc]));
}

const said = (text: string, file: string, line: number): Description => ({ text, file, line });

describe('package.json', () => {
  it('describes the package with its description', () => {
    expect(read({ 'package.json': ['{', '  "name": "shop",', '  "description": "Sells\\n things. ",', '  "main": "x"', '}'] })).toEqual({
      shop: said('Sells things.', 'package.json', 3),
    });
  });

  it('takes the key of the package itself, not one deeper down or inside a string', () => {
    const lines = ['{ "name": "shop",', '  "config": { "description": "no" },', '  "list": [{ "description": "no" }],', '  "note": "\\"description\\": 1",', '  "description": "Sells things." }'];
    expect(read({ 'package.json': lines })['shop']).toEqual(said('Sells things.', 'package.json', 5));
  });

  it('takes the last of two, as every reader of JSON does, and a key written with escapes', () => {
    expect(read({ 'package.json': ['{ "name": "shop",', '"description": "One",', '"descri\\u0070tion" :', '"Two" }'] })['shop']).toEqual(said('Two', 'package.json', 3));
  });

  it('counts lines under a byte order mark and in files of Windows', () => {
    expect(read({ 'package.json': '\uFEFF{\r\n"name": "shop",\r\n"description": "Sells things."\r\n}' })['shop']).toEqual(said('Sells things.', 'package.json', 3));
  });

  it.each(['""', '" \\n"', '7', 'null', '["Sells things."]'])('has none when it says %s', (value) => {
    expect(read({ 'package.json': `{ "name": "shop", "description": ${value} }` })).toEqual({ shop: undefined });
  });
});

describe('Python', () => {
  it('pyproject.toml: of [project], else of [tool.poetry]', () => {
    const project = ['[project]', 'name = "shop"', '# what it does', 'description = "Sells things."'];
    const poetry = ['[tool.poetry]', 'name = "shop"', 'description = "Poetry sells."'];
    expect(read({ 'pyproject.toml': [...project, ...poetry] })['shop']).toEqual(said('Sells things.', 'pyproject.toml', 4));
    expect(read({ 'pyproject.toml': poetry })['shop']).toEqual(said('Poetry sells.', 'pyproject.toml', 3));
  });

  it('pyproject.toml: over several lines, with a dotted key, in an inline table', () => {
    expect(read({ 'pyproject.toml': ['[project]', 'name = "shop"', 'description = """', 'Sells', 'things."""'] })['shop']).toEqual(said('Sells things.', 'pyproject.toml', 3));
    expect(read({ 'pyproject.toml': ['project.name = "shop"', 'project.description = "Sells things."'] })['shop']).toEqual(said('Sells things.', 'pyproject.toml', 2));
    expect(read({ 'pyproject.toml': ['', 'project = { name = "shop", description = "Sells things." }'] })['shop']).toEqual(said('Sells things.', 'pyproject.toml', 2));
  });

  it('setup.cfg: of [metadata], unless it stands in another file', () => {
    expect(read({ 'setup.cfg': ['[metadata]', 'name = shop', 'description =', '    Sells', '    things.', '[options]', 'description = no'] })['shop']).toEqual(said('Sells things.', 'setup.cfg', 3));
    expect(read({ 'setup.cfg': ['[metadata]', 'name = shop', 'description = file: README.md'] })['shop']).toBeUndefined();
  });

  it('setup.py: a literal argument of setup()', () => {
    const lines = ['"""Setup', 'of shop."""', '# description="no"', 'setup(', '    name="shop",', '    ext=[Extension("x", description="no")],', '    description="Sells things.",', ')'];
    expect(read({ 'setup.py': lines })['shop']).toEqual(said('Sells things.', 'setup.py', 7));
    expect(read({ 'setup.py': ['setup(name="shop", description=read("README"))'] })['shop']).toBeUndefined();
  });

  it('several manifests in one directory: the first that says anything, whoever gives the name', () => {
    expect(read({ 'pyproject.toml': ['[build-system]'], 'setup.cfg': ['[metadata]', 'description = Sells things.'], 'setup.py': ['setup(name="shop", description="No.")'] })['shop']).toEqual(
      said('Sells things.', 'setup.cfg', 2),
    );
  });
});

describe('Cargo.toml', () => {
  it('describes the package', () => {
    expect(read({ 'Cargo.toml': ['[package]', 'name = "shop"', "description = '''", 'Sells', "things.'''"] })['shop']).toEqual(said('Sells things.', 'Cargo.toml', 3));
  });

  it('inherits from the nearest workspace around it, with the place there', () => {
    const member = ['[package]', 'name = "till"', 'description.workspace = true'];
    const workspace = ['[workspace]', 'members = ["till"]', '[workspace.package]', 'version = "1"', 'description = "Sells things."'];
    expect(read({ 'Cargo.toml': workspace, 'till/Cargo.toml': member })['till']).toEqual(said('Sells things.', 'Cargo.toml', 5));
    expect(read({ 'Cargo.toml': workspace, 'till/Cargo.toml': ['[package]', 'name = "till"', 'description = { workspace = true }'] })['till']?.line).toBe(5);
    expect(read({ 'Cargo.toml': ['[workspace]'], 'till/Cargo.toml': member })).toEqual({ till: undefined });
  });
});

describe('Gradle', () => {
  const settings = "rootProject.name = 'shop'\ninclude ':till'";

  it('describes a project in its build file', () => {
    expect(read({ 'settings.gradle': settings, 'build.gradle': ['plugins { id "java" }', "description = 'Sells things.'"], 'till/build.gradle': ['', '', 'description "Takes money."'] })).toEqual({
      shop: said('Sells things.', 'build.gradle', 2),
      till: said('Takes money.', 'till/build.gradle', 3),
    });
    expect(read({ 'settings.gradle.kts': 'rootProject.name = "shop"', 'build.gradle.kts': 'project.description = "Sells things."' })['shop']).toEqual(said('Sells things.', 'build.gradle.kts', 1));
  });

  it.each([
    ['in a block', 'subprojects {\n  description = "No."\n}'],
    ['of another object', 'task.description = "No."'],
    ['with a value in it', 'description = "Version $version"'],
    ['glued together', 'description = "One " + two'],
    ['in a comment', '// description = "No."'],
  ])('but not %s', (_what, build) => {
    expect(read({ 'settings.gradle.kts': 'rootProject.name = "shop"', 'build.gradle.kts': build })).toEqual({ shop: undefined });
  });
});

it('Go and SwiftPM say nothing about a module', () => {
  expect(read({ 'go.mod': 'module example.com/shop', 'main.go': '' })).toEqual({ 'example.com/shop': undefined });
});
