/**
 * Runs once before all tests. Hundreds of them need the grammars, which are not in git: rather than let each one fail,
 * a run without them ends here.
 */
import { existsSync, readFileSync } from 'node:fs';

const GRAMMARS = new URL('../grammars/', import.meta.url);

export default function setup(): void {
  const lock = JSON.parse(readFileSync(new URL('grammars.lock.json', GRAMMARS), 'utf8')) as { grammars: Record<string, { file: string }> };
  const files = Object.values(lock.grammars).map(({ file }) => file);
  const missing = files.filter((file) => !existsSync(new URL(file, GRAMMARS)));
  if (missing.length === 0) return;
  console.error(`${missing.length} of ${files.length} grammars are missing, and the tests need them; copy them with: npm run grammars`);
  // Not an error thrown: vitest would print it with a stack trace and three headings.
  process.exit(1);
}
