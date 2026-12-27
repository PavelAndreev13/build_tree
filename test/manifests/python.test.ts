import { describe, expect, it } from 'vitest';
import { readPythonModules } from '../../src/core/manifests/python.ts';
import type { FileFacts } from '../../src/core/types.ts';

const facts: FileFacts = { v: 1, lang: '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [] };

function read(sources: Record<string, string>) {
  const text = new Map(Object.entries(sources));
  const files = new Map([...text.keys()].map((path) => [path, facts]));
  return readPythonModules(files, (path) => text.get(path) ?? null).sort((a, b) => (a.root < b.root ? -1 : 1));
}

const lines = (...all: string[]): string => all.join('\n') + '\n';

describe('readPythonModules', () => {
  it('reads [project] name and dependencies', () => {
    const toml = lines(
      '[build-system]',
      'requires = ["hatchling"]',
      '[project]',
      'name = "httpx"',
      'authors = [{ name = "Someone", email = "a@example.com" }]',
      'readme = """',
      'name = "not-this"',
      '"""',
      'dependencies = [',
      '  "certifi",',
      '  "httpcore==1.*",',
      '  "idna >= 2 ; python_version < \'3.9\'",',
      '  "rich[jupyter]>=10",',
      '  "tomli~=2.0",',
      '  "attrs!=1",',
      '  "certifi<2",',
      ']',
      '[project.optional-dependencies]',
      'cli = ["click"]',
    );
    expect(read({ 'pyproject.toml': toml })).toEqual([
      { name: 'httpx', root: '', eco: 'python', manifest: 'pyproject.toml', deps: ['attrs', 'certifi', 'httpcore', 'idna', 'rich', 'tomli'] },
    ]);
  });

  it('falls back to [tool.poetry] and takes dependency keys without python', () => {
    const toml = lines('[tool.poetry]', 'name = "poet"', '[tool.poetry.dependencies]', 'python = "^3.10"', 'requests = "^2"', 'uvicorn = { version = "1", extras = ["standard"] }', '[tool.poetry.dependencies.boto3]', 'version = "1"');
    expect(read({ 'svc/pyproject.toml': toml })).toEqual([
      { name: 'poet', root: 'svc', eco: 'python', manifest: 'svc/pyproject.toml', deps: ['boto3', 'requests', 'uvicorn'] },
    ]);
  });

  it('prefers [project] name over [tool.poetry] name and joins their dependencies', () => {
    const toml = lines('[project]', 'name = "new"', '[tool.poetry]', 'name = "old"', '[tool.poetry.dependencies]', 'six = "1"');
    expect(read({ 'pyproject.toml': toml })).toMatchObject([{ name: 'new', deps: ['six'] }]);
  });

  it('reads setup.cfg metadata and install_requires', () => {
    const cfg = lines(
      '# comment',
      '[metadata]',
      'name = cfgpkg',
      'long_description = text',
      '    name = not-this',
      '',
      '[options]',
      'install_requires =',
      '    requests>=2  # inline comment',
      '',
      '    # full comment',
      '    ; another comment',
      '    six ; python_version < "3"',
      'packages = find:',
      '',
      '[options.extras_require]',
      'test = pytest',
    );
    expect(read({ 'lib/setup.cfg': cfg })).toEqual([{ name: 'cfgpkg', root: 'lib', eco: 'python', manifest: 'lib/setup.cfg', deps: ['requests', 'six'] }]);
  });

  it('accepts ":" and a single-line install_requires in setup.cfg', () => {
    expect(read({ 'setup.cfg': '[metadata]\r\nname: colon\r\n[options]\r\ninstall_requires = a>1; b\r\n' })).toMatchObject([{ name: 'colon', deps: ['a', 'b'] }]);
  });

  it('skips computed names and file directives in setup.cfg', () => {
    expect(read({ 'setup.cfg': '[metadata]\nname = attr: pkg.NAME\n' })).toEqual([]);
    expect(read({ 'setup.cfg': '[metadata]\nname = p\n[options]\ninstall_requires = file: requirements.txt\n' })).toMatchObject([{ deps: [] }]);
  });

  it('finds a literal name in the setup() call of setup.py', () => {
    const py = lines(
      'from setuptools import setup, Extension',
      '# setup(name="commented")',
      'ext = Extension(name="pkg._speed", sources=["a.c"])',
      'setup(',
      '    author_name="nobody",',
      '    ext_modules=[Extension(name="pkg._other")],',
      '    long_description="""call setup(name="in-string")""",',
      "    name='from-setup-py',  # trailing",
      ')',
    );
    expect(read({ 'setup.py': py })).toEqual([{ name: 'from-setup-py', root: '', eco: 'python', manifest: 'setup.py', deps: [] }]);
  });

  it('does not take a computed or nested name from setup.py', () => {
    expect(read({ 'setup.py': 'setup(name=NAME)\n' })).toEqual([]);
    expect(read({ 'setup.py': 'setup(name="a" + suffix)\n' })).toEqual([]);
    expect(read({ 'setup.py': 'setup(ext_modules=[Extension(name="x")])\n' })).toEqual([]);
    expect(read({ 'setup.py': 'def setup(app, name="sphinx-ext"):\n    pass\n' })).toEqual([]);
  });

  it('takes the first manifest of a directory that gives a name and the dependencies of all of them', () => {
    expect(
      read({
        'pyproject.toml': lines('[build-system]', 'requires = []'),
        'setup.cfg': lines('[metadata]', 'name = second', '[options]', 'install_requires = dep'),
        'setup.py': 'setup(name="third")\n',
      }),
    ).toEqual([{ name: 'second', root: '', eco: 'python', manifest: 'setup.cfg', deps: ['dep'] }]);
  });

  it('makes one module per directory', () => {
    const out = read({ 'a/pyproject.toml': '[project]\nname = "a"\n', 'b/c/setup.py': 'setup(name="c")\n', 'd/requirements.txt': 'x\n' });
    expect(out.map((m) => [m.name, m.root])).toEqual([['a', 'a'], ['c', 'b/c']]);
  });

  it('yields nothing, without throwing, for manifests it cannot understand', () => {
    expect(read({ 'pyproject.toml': '[project\nname = ' })).toEqual([]);
    expect(read({ 'pyproject.toml': 'project = "x"\ntool = 1\n' })).toEqual([]);
    expect(read({ 'pyproject.toml': '[project]\nname = 5\n' })).toEqual([]);
    expect(read({ 'setup.cfg': 'name = no-section\n' })).toEqual([]);
    expect(read({ 'setup.py': 'setup(name="open' })).toEqual([]);
    expect(read({ 'pyproject.toml': '[project]\nname = "p"\ndependencies = "no"\n' })).toMatchObject([{ deps: [] }]);
  });

  it('reads the dependencies of every Poetry group', () => {
    const toml = lines(
      '[tool.poetry]',
      'name = "grouped"',
      '[tool.poetry.dependencies]',
      'requests = "^2"',
      '[tool.poetry.group.dev.dependencies]',
      'python = "^3.10"',
      'ruff = "1"',
      'requests = "^2"',
      '[tool.poetry.group.dev.dependencies.pytest]',
      'version = "8"',
      '[tool.poetry.group.docs]',
      'optional = true',
      '[tool.poetry.group.docs.dependencies]',
      'mkdocs = { version = "1" }',
    );
    expect(read({ 'pyproject.toml': toml })).toMatchObject([{ deps: ['mkdocs', 'pytest', 'requests', 'ruff'] }]);
  });

  it('tolerates Poetry groups of the wrong shape', () => {
    for (const body of ['group = 1', 'group = { a = 1 }', 'group = { a = { dependencies = "x" } }']) {
      expect(read({ 'pyproject.toml': lines('[tool.poetry]', 'name = "p"', body) })).toMatchObject([{ name: 'p', deps: [] }]);
    }
  });

  it('reads the legacy [tool.poetry.dev-dependencies] table', () => {
    const toml = lines(
      '[tool.poetry]',
      'name = "legacy"',
      '[tool.poetry.dependencies]',
      'requests = "^2"',
      '[tool.poetry.dev-dependencies]',
      'python = "^3.10"',
      'pytest = "^6"',
      'requests = "^2"',
    );
    expect(read({ 'pyproject.toml': toml })).toMatchObject([{ name: 'legacy', deps: ['pytest', 'requests'] }]);
  });
});
