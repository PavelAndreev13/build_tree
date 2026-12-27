/**
 * Print the facts of one source file as JSON, for debugging the queries of a language:
 *
 *   node src/core/extract/dump.ts <path-to-source-file> [lang]
 *
 * Without `lang` the language is the one that owns the file's extension.
 */
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { loadLanguages } from '../lang/registry.ts';
import { createExtractor } from './index.ts';

const [file, givenLang] = process.argv.slice(2);
if (file === undefined) {
  process.stderr.write('usage: node src/core/extract/dump.ts <path-to-source-file> [lang]\n');
  process.exit(2);
}

const registry = loadLanguages();
const lang = givenLang ?? registry.byExtension(extname(file))?.id ?? '';
const extractor = await createExtractor(registry);
try {
  const facts = await extractor.extract(lang, readFileSync(file, 'utf8'));
  process.stdout.write(JSON.stringify(facts, null, 2) + '\n');
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  extractor.dispose();
}
