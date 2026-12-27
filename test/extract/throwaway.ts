/** A language of a few query lines over a real grammar, for rules that no shipped language can show. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { PACKAGE_ROOT } from '../../src/core/paths.ts';
import type { Extractor, FileFacts, LanguageSpec } from '../../src/core/types.ts';

export interface TestLanguage {
  grammar: string;
  structure: string;
  imports?: string;
  uses?: string;
  spec?: Partial<LanguageSpec>;
}

const extractors: Extractor[] = [];
const roots: string[] = [];
afterAll(() => {
  for (const extractor of extractors.splice(0)) extractor.dispose();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** An extractor for one throwaway language `t`, built in a temporary package root that borrows the real grammars. */
export function throwaway(language: TestLanguage): (source: string) => Promise<FileFacts> {
  let ready: Promise<Extractor> | undefined;
  const start = async (): Promise<Extractor> => {
    const root = mkdtempSync(join(tmpdir(), 'extract-rules-'));
    roots.push(root);
    symlinkSync(join(PACKAGE_ROOT, 'grammars'), join(root, 'grammars'));
    const dir = join(root, 'queries', 't');
    mkdirSync(dir, { recursive: true });
    const spec: LanguageSpec = {
      id: 't', name: 't', extensions: ['.t'], grammar: `${language.grammar}.wasm`,
      comments: ['comment'], docComments: 'none', overloads: false, resolver: '', scope: 'file', ...language.spec,
    };
    writeFileSync(join(dir, 'language.json'), JSON.stringify(spec));
    writeFileSync(join(dir, 'structure.scm'), language.structure);
    if (language.imports !== undefined) writeFileSync(join(dir, 'imports.scm'), language.imports);
    if (language.uses !== undefined) writeFileSync(join(dir, 'uses.scm'), language.uses);
    const extractor = await createExtractor(loadLanguages(root));
    extractors.push(extractor);
    return extractor;
  };
  return async (source) => (await (ready ??= start())).extract('t', source);
}
