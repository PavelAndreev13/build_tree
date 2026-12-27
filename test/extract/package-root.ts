import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll } from 'vitest';
import type { LanguageSpec } from '../../src/core/types.ts';

/** Found from here, not through src/core/paths.ts: a test may replace that. */
const SHIPPED = fileURLToPath(new URL('../../grammars', import.meta.url));

export interface TestLanguage {
  /** Name of a shipped grammar. Any other name makes a language whose grammar file is missing. */
  grammar: string;
  structure?: string;
  imports?: string;
  uses?: string;
  spec?: Partial<LanguageSpec>;
}

/** A structure.scm for Python that reads functions only. */
export const FUNCTIONS = '(function_definition name: (identifier) @name body: (block) @body) @def.member.function';

const created: string[] = [];
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A temporary package root with the given languages, for loadLanguages(). Its grammars are copies: a test may damage them. */
export function packageRoot(languages: Record<string, TestLanguage>): string {
  const root = mkdtempSync(join(tmpdir(), 'package-root-'));
  created.push(root);
  const grammars = join(root, 'grammars');
  mkdirSync(grammars);
  copyFileSync(join(SHIPPED, 'grammars.lock.json'), join(grammars, 'grammars.lock.json'));
  for (const [id, language] of Object.entries(languages)) {
    const grammar = `${language.grammar}.wasm`;
    if (existsSync(join(SHIPPED, grammar))) copyFileSync(join(SHIPPED, grammar), join(grammars, grammar), constants.COPYFILE_FICLONE);
    const dir = join(root, 'queries', id);
    mkdirSync(dir, { recursive: true });
    const spec: LanguageSpec = {
      id, name: id, extensions: [`.${id}`], grammar,
      comments: ['comment'], docComments: 'none', overloads: false, resolver: '', scope: 'file', ...language.spec,
    };
    writeFileSync(join(dir, 'language.json'), JSON.stringify(spec));
    for (const file of ['structure', 'imports', 'uses'] as const) {
      const text = language[file];
      if (text !== undefined) writeFileSync(join(dir, `${file}.scm`), text);
    }
  }
  return root;
}
