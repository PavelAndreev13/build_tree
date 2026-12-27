import { describe, expect, it } from 'vitest';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { createDescriptions } from '../../src/core/link/descriptions.ts';
import { directoriesOf } from '../../src/core/manifests/reader.ts';
import type { Description, FileFacts, ModuleFact, RepoView } from '../../src/core/types.ts';

const registry = loadLanguages();

/** A file: what it says about itself, or, for one of no language, its text. */
type File = string | { doc?: string; pkg?: string } | null;

function repo(files: Record<string, File>, modules: ModuleFact[] = []): RepoView {
  const facts = new Map<string, FileFacts>();
  for (const [path, file] of Object.entries(files)) {
    const about = typeof file === 'object' && file !== null ? file : {};
    const lang = registry.byExtension(/\.[^./]*$/.exec(path)?.[0] ?? '')?.id ?? '';
    facts.set(path, { v: 1, lang, loc: 9, errors: 0, defs: [], imports: [], exports: [], refs: [], ...about, ...(about.doc ? { docLine: 3 } : {}) });
  }
  return {
    files: facts,
    dirs: directoriesOf(facts),
    modules,
    readText: (path) => (typeof files[path] === 'string' ? files[path] : null),
  };
}

const module = (name: string, root: string, rest: Partial<ModuleFact> = {}): ModuleFact => ({
  name, root, eco: 'npm', manifest: `${root}/package.json`, deps: [], ...rest,
});
const said = (text: string, file: string, line = 3): Description => ({ text, file, line });

const ofDir = (path: string, files: Record<string, File>, modules?: ModuleFact[]): Description | null =>
  createDescriptions(repo(files, modules), registry).ofDirectory(path);

describe('a directory', () => {
  it('has none when nothing in it says anything', () => {
    expect(ofDir('src', { 'src/a.py': { doc: 'About a.' }, 'src/__init__.py': {}, 'src/README.md': '# Src\n' })).toBeNull();
    expect(ofDir('', {})).toBeNull();
  });

  it('is described by its entry file', () => {
    expect(ofDir('src', { 'src/__init__.py': { doc: 'Sells things.' }, 'src/a.py': { doc: 'About a.' } })).toEqual(said('Sells things.', 'src/__init__.py'));
    expect(ofDir('src', { 'src/index.tsx': { doc: 'Sells things.' } })?.file).toBe('src/index.tsx');
  });

  it('takes the entry file with the better name, then the first', () => {
    expect(ofDir('src', { 'src/main.rs': { doc: 'Main.' }, 'src/lib.rs': { doc: 'Library.' } })?.text).toBe('Library.');
    expect(ofDir('src', { 'src/index.ts': { doc: 'Second.' }, 'src/index.js': { doc: 'First.' } })?.text).toBe('First.');
    expect(ofDir('src', { 'src/main.rs': { doc: 'Main.' }, 'src/lib.rs': {} })?.text).toBe('Main.');
  });

  it('knows the entry files of a language by their whole name', () => {
    expect(ofDir('src', { 'src/index.d.ts': { doc: 'Types.' }, 'src/my-index.ts': { doc: 'Mine.' }, 'src/index.py': { doc: 'Python.' } })).toBeNull();
  });

  it('is not described by the entry file of a directory in it', () => {
    expect(ofDir('src', { 'src/shop/index.ts': { doc: 'Sells things.' } })).toBeNull();
  });

  it('of Go is described by the file whose comment speaks of the package', () => {
    const chi = (doc: string): File => ({ pkg: 'chi', doc });
    expect(ofDir('chi', { 'chi/chain.go': chi('Chains of chip makers.'), 'chi/chi.go': chi('Package chi is a router.') })?.file).toBe('chi/chi.go');
    expect(ofDir('chi', { 'chi/doc.go': chi('A router.'), 'chi/a.go': chi('Package chi is a router.') })?.file).toBe('chi/doc.go');
    expect(ofDir('chi', { 'chi/chain.go': chi('Chains of handlers.') })).toBeNull();
  });

  it('of a Go program is described by main.go, whose comment need not name the package', () => {
    expect(ofDir('cmd', { 'cmd/args.go': { pkg: 'main', doc: 'Arguments.' }, 'cmd/main.go': { pkg: 'main', doc: 'Sells things.' } })?.text).toBe('Sells things.');
  });

  it('is described by its README when no entry file does it', () => {
    expect(ofDir('src', { 'src/ReadMe.md': '# Src\n\nSells things.\n', 'src/index.ts': {} })).toEqual(said('Sells things.', 'src/ReadMe.md'));
    expect(ofDir('src', { 'src/README.md': 'From the README.', 'src/index.ts': { doc: 'From the code.' } })?.text).toBe('From the code.');
    expect(ofDir('', { 'README.rst': 'Shop\n====\n\nSells things.\n' })).toEqual(said('Sells things.', 'README.rst', 4));
  });

  it('takes the first README that describes something, Markdown before the others', () => {
    const files = { README: 'Plain.', 'README.txt': 'Text.', 'README.rst': 'Structured.', 'README.markdown': 'Long.', 'README.md': '# Only a title', 'README.ru.md': 'По-русски.' };
    expect(ofDir('', files)?.text).toBe('Long.');
    expect(ofDir('', { README: 'Plain.', 'README.txt': 'Text.' })?.text).toBe('Text.');
    expect(ofDir('', { 'README.ru.md': 'По-русски.', 'NOTREADME.md': 'No.' })).toBeNull();
  });
});

describe('the root of a module', () => {
  it('is described by the manifest first', () => {
    const shop = module('shop', '', { doc: said('From the manifest.', 'package.json', 4) });
    const files = { 'package.json': '{}', 'index.js': { doc: 'From the code.' } };
    expect(ofDir('', files, [shop])).toEqual(said('From the manifest.', 'package.json', 4));
  });

  it('then by the entry file in it, in src, in a directory with its name, there in src', () => {
    const files = {
      'lib/my_shop/__init__.py': { doc: 'Name.' }, 'lib/src/my_shop/__init__.py': { doc: 'Name in src.' },
      'lib/src/__init__.py': { doc: 'Src.' }, 'lib/__init__.py': { doc: 'Root.' }, 'lib/README.md': 'Read me.',
    };
    const left = new Map<string, File>(Object.entries(files));
    for (const text of ['Root.', 'Src.', 'Name.', 'Name in src.', 'Read me.']) {
      const found = ofDir('lib', Object.fromEntries(left), [module('my-shop', 'lib', { eco: 'python' })])!;
      expect(found.text).toBe(text);
      left.delete(found.file);
    }
  });

  it('knows the directory by the name as it is written, by the last part of a scoped one, and without the suffix of a namesake', () => {
    const files = { 'a/my-shop/index.js': { doc: 'Sells things.' } };
    expect(ofDir('a', files, [module('my-shop', 'a')])?.text).toBe('Sells things.');
    expect(ofDir('a', files, [module('@scope/my-shop', 'a')])?.text).toBe('Sells things.');
    expect(ofDir('a', files, [module('my-shop+npm', 'a')])?.text).toBe('Sells things.');
    expect(ofDir('a', { 'a/my_shop/__init__.py': { doc: 'Sells things.' } }, [module('my.shop', 'a', { eco: 'python' })])?.text).toBe('Sells things.');
    expect(ofDir('a', files, [module('other', 'a')])).toBeNull();
  });

  it('only: any other directory does not look below itself', () => {
    expect(ofDir('a', { 'a/src/index.js': { doc: 'Sells things.' } }, [module('b', 'b')])).toBeNull();
  });

  it('also when the module is a directory without a manifest', () => {
    expect(ofDir('a', { 'a/src/index.js': { doc: 'Sells things.' } }, [module('a', 'a', { eco: 'folder', manifest: '' })])?.text).toBe('Sells things.');
  });
});

describe('a module', () => {
  const files = { 'core/index.js': { doc: 'From the code.' } };
  const js = module('core', 'core', { doc: said('For JavaScript.', 'core/package.json') });
  const rust = module('core+cargo', 'core', { eco: 'cargo', doc: said('For Rust.', 'core/Cargo.toml') });
  const silent = module('core+gradle', 'core', { eco: 'gradle' });

  it('has the description of its own manifest before that of another one in the same directory', () => {
    for (const order of [[js, rust, silent], [silent, rust, js]]) {
      const descriptions = createDescriptions(repo(files, order), registry);
      expect([js, rust, silent].map((one) => descriptions.ofModule(one)?.text)).toEqual(['For JavaScript.', 'For Rust.', 'For JavaScript.']);
      expect(descriptions.ofDirectory('core')?.text).toBe('For JavaScript.');
    }
  });

  it('has that of its root directory otherwise', () => {
    const descriptions = createDescriptions(repo({ ...files, 'README.md': 'The project.' }, [silent, module('all', '')]), registry);
    expect(descriptions.ofModule(silent)).toEqual(said('From the code.', 'core/index.js'));
    expect(descriptions.ofModule(module('all', ''))).toEqual(said('The project.', 'README.md', 1));
  });
});
