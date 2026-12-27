import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { deny, needsPermissions } from './permissions.ts';

const created: string[] = [];
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

function fakeRoot(languages: Record<string, object>): string {
  const root = mkdtempSync(join(tmpdir(), 'registry-'));
  created.push(root);
  for (const [dir, spec] of Object.entries(languages)) {
    mkdirSync(join(root, 'queries', dir), { recursive: true });
    writeFileSync(join(root, 'queries', dir, 'language.json'), JSON.stringify(spec));
  }
  return root;
}
const spec = (id: string, extensions: string[], extra: object = {}) => ({
  id, name: id, extensions, grammar: `${id}.wasm`, comments: [], docComments: 'none', resolver: '', scope: 'file', ...extra,
});

describe('loadLanguages', () => {
  it('finds every language shipped in queries/', () => {
    const registry = loadLanguages();
    expect([...registry.languages.keys()].sort()).toEqual(
      ['c', 'c_sharp', 'cpp', 'go', 'java', 'javascript', 'kotlin', 'objc', 'php', 'python', 'ruby', 'rust', 'swift', 'tsx', 'typescript'],
    );
  });

  it('maps a file extension to its language, ignoring case', () => {
    const registry = loadLanguages();
    expect(registry.byExtension('.ts')?.id).toBe('typescript');
    expect(registry.byExtension('.TSX')?.id).toBe('tsx');
    expect(registry.byExtension('.md')).toBeUndefined();
  });

  it('lets a language reuse the queries of another one', () => {
    const registry = loadLanguages();
    expect(registry.queryDir('tsx')).toBe(registry.queryDir('typescript'));
    expect(registry.grammarPath('tsx').endsWith('/grammars/tsx.wasm')).toBe(true);
  });

  it('rejects a language whose id differs from its directory', () => {
    expect(() => loadLanguages(fakeRoot({ a: spec('b', ['.a']) }))).toThrow(/id/);
  });

  it('rejects an extension claimed by two languages', () => {
    expect(() => loadLanguages(fakeRoot({ a: spec('a', ['.x']), b: spec('b', ['.x']) }))).toThrow(/\.x/);
  });

  it('rejects an unknown language id', () => {
    expect(() => loadLanguages().queryDir('cobol')).toThrow(/cobol/);
  });

  it('passes over what is no language: a directory without a language.json, or a file', () => {
    const root = fakeRoot({ a: spec('a', ['.a']) });
    mkdirSync(join(root, 'queries/stray'));
    writeFileSync(join(root, 'queries/notes.txt'), '');
    expect([...loadLanguages(root).languages.keys()]).toEqual(['a']);
  });

  it('does not pass over a language whose directory may not be entered', (ctx) => {
    needsPermissions(ctx);
    const root = fakeRoot({ a: spec('a', ['.a']), b: spec('b', ['.b']) });
    deny(join(root, 'queries/b'));
    expect(() => loadLanguages(root)).toThrow(/permission denied.*queries\/b\/language\.json/);
  });

  it('calls a language parsed when the queries directory it uses has a structure.scm', () => {
    const root = fakeRoot({
      full: spec('full', ['.a']),
      partial: spec('partial', ['.b']),
      bare: spec('bare', ['.c']),
      guest: spec('guest', ['.d'], { queries: 'full' }),
    });
    writeFileSync(join(root, 'queries/full/structure.scm'), '');
    writeFileSync(join(root, 'queries/partial/imports.scm'), '');
    const registry = loadLanguages(root);
    expect(['full', 'partial', 'bare', 'guest'].map((id) => registry.isParsed(id))).toEqual([true, false, false, true]);
  });

  it('calls a language it does not know not parsed, even when there are queries under that name', () => {
    const root = fakeRoot({ known: spec('known', ['.a']) });
    mkdirSync(join(root, 'queries/stray'));
    writeFileSync(join(root, 'queries/stray/structure.scm'), '');
    const registry = loadLanguages(root);
    expect(['stray', 'cobol', ''].map((id) => registry.isParsed(id))).toEqual([false, false, false]);
  });
});
