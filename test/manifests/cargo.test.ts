import { describe, expect, it } from 'vitest';
import { readCargoModules } from '../../src/core/manifests/cargo.ts';
import type { FileFacts } from '../../src/core/types.ts';

const facts: FileFacts = { v: 1, lang: '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [] };

function read(sources: Record<string, string>) {
  const text = new Map(Object.entries(sources));
  const files = new Map([...text.keys()].map((path) => [path, facts]));
  return readCargoModules(files, (path) => text.get(path) ?? null).sort((a, b) => (a.root < b.root ? -1 : 1));
}

const lines = (...all: string[]): string => all.join('\n') + '\n';
const pkg = (name: string): string => `[package]\nname = "${name}"\n`;

describe('readCargoModules', () => {
  it('reads the package name and the keys of every dependency table', () => {
    const toml = lines(
      '[package]',
      'name = "core"',
      'version.workspace = true',
      'edition = "2021"',
      '[features]',
      'default = []',
      '[dependencies]',
      'serde = { version = "1", features = ["derive"] }',
      'renamed = { package = "real-name", version = "1" }',
      'log.workspace = true',
      '[dependencies.tokio]',
      'version = "1"',
      '[dev-dependencies]',
      'insta = "1"',
      'serde = "1"',
      '[build-dependencies]',
      'cc = "1"',
      `[target.'cfg(unix)'.dependencies]`,
      'libc = "0.2"',
      '[target.x86_64-pc-windows-gnu.dev-dependencies]',
      'winapi = "0.3"',
      '[[bin]]',
      'name = "tool"',
    );
    expect(read({ 'Cargo.toml': toml })).toEqual([
      { name: 'core', root: '', eco: 'cargo', manifest: 'Cargo.toml', deps: ['cc', 'insta', 'libc', 'log', 'real-name', 'serde', 'tokio', 'winapi'] },
    ]);
  });

  it('takes the real name of a dependency renamed in the workspace', () => {
    const out = read({
      'Cargo.toml': lines('[workspace]', 'members = ["a"]', '[workspace.dependencies]', 'alias = { package = "actual", version = "1" }'),
      'a/Cargo.toml': pkg('a') + lines('[dependencies]', 'alias = { workspace = true }'),
    });
    expect(out).toMatchObject([{ name: 'a', deps: ['actual'] }]);
  });

  it('counts every Cargo.toml with a package, member or not, and no virtual manifest', () => {
    const out = read({ 'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n', 'crates/a/Cargo.toml': pkg('a'), 'other/b/Cargo.toml': pkg('b') });
    expect(out.map((m) => [m.name, m.root])).toEqual([['a', 'crates/a'], ['b', 'other/b']]);
  });

  it('leaves out packages under an excluded directory of an enclosing workspace', () => {
    const out = read({
      'rs/Cargo.toml': pkg('root') + lines('[workspace]', 'exclude = [', '  "vendor",', '  "./fuzz/",', ']'),
      'rs/vendor/x/Cargo.toml': pkg('x'),
      'rs/fuzz/Cargo.toml': pkg('fuzz'),
      'rs/vendored/Cargo.toml': pkg('vendored'),
      'vendor/y/Cargo.toml': pkg('y'),
    });
    expect(out.map((m) => m.name)).toEqual(['root', 'vendored', 'y']);
  });

  it('yields nothing, without throwing, for manifests it cannot understand', () => {
    expect(read({ 'Cargo.toml': '[package\n' })).toEqual([]);
    expect(read({ 'Cargo.toml': 'package = "x"\n' })).toEqual([]);
    expect(read({ 'Cargo.toml': '[package]\nname.workspace = true\n' })).toEqual([]);
    expect(read({ 'Cargo.toml': pkg('p') + 'dependencies = 1\n[workspace]\nexclude = "a"\n' })).toMatchObject([{ name: 'p', deps: [] }]);
  });

  it('ignores files of other names', () => {
    expect(read({ 'NotCargo.toml': pkg('n'), 'Cargo.toml.orig': pkg('o') })).toEqual([]);
  });

  it('keeps an excluded package that "members" lists literally', () => {
    const out = read({
      'rs/Cargo.toml': lines('[workspace]', 'members = ["vendor/kept", "./vendor/dotted/", "vendor/globbed/*", "vendor/g?"]', 'exclude = ["vendor"]'),
      'rs/vendor/kept/Cargo.toml': pkg('kept'),
      'rs/vendor/dotted/Cargo.toml': pkg('dotted'),
      'rs/vendor/globbed/x/Cargo.toml': pkg('x'),
      'rs/vendor/g1/Cargo.toml': pkg('g1'),
      'rs/vendor/other/Cargo.toml': pkg('other'),
      'rs/vendor/kept/inner/Cargo.toml': pkg('inner'),
    });
    expect(out.map((m) => m.name)).toEqual(['dotted', 'kept']);
  });

  it('tolerates "members" of the wrong shape', () => {
    for (const members of ['"a"', '[1, ["a"]]']) {
      const out = read({ 'Cargo.toml': `[workspace]\nmembers = ${members}\nexclude = ["a"]\n`, 'a/Cargo.toml': pkg('a') });
      expect(out).toEqual([]);
    }
  });

  it('keeps an excluded package that is a workspace of its own', () => {
    const out = read({
      'rs/Cargo.toml': pkg('root') + lines('[workspace]', 'exclude = ["fuzz", "vendor"]'),
      'rs/fuzz/Cargo.toml': pkg('fuzz') + lines('[workspace]', 'members = ["."]', '[dependencies]', 'libfuzzer-sys = "0.4"'),
      'rs/vendor/x/Cargo.toml': pkg('x'),
    });
    expect(out.map((m) => [m.name, m.deps])).toEqual([['root', []], ['fuzz', ['libfuzzer-sys']]]);
  });
});
