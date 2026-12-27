import { posix } from 'node:path';
import type { ModuleFact } from '../types.ts';
import type { ManifestReader } from './reader.ts';

/** A comment, a quoted or raw string, a parenthesis, or a bare word. */
const LEXEME = /\/\/.*|"(?:\\.|[^"\\])*"|`[^`]*`|[()]|(?:(?!\/\/)[^\s()"`])+/g;

export const readGoModules: ManifestReader = (files, readText) => {
  const modules: ModuleFact[] = [];
  for (const manifest of [...files.keys()].sort()) {
    if (posix.basename(manifest) !== 'go.mod') continue;
    const text = readText(manifest);
    if (text === null) continue;
    const { name, deps } = parseGoMod(text);
    const dir = posix.dirname(manifest);
    if (name) modules.push({ name, root: dir === '.' ? '' : dir, eco: 'go', manifest, deps });
  }
  return modules;
};

function parseGoMod(text: string): { name: string; deps: string[] } {
  let name = '';
  const deps = new Set<string>();
  /** The directive whose `( ... )` block the current line is in, or ''. */
  let block = '';
  for (const line of text.split('\n')) {
    const words = line.match(LEXEME) ?? [];
    // `// indirect` is the only comment that carries meaning.
    const comment = words.at(-1)?.startsWith('//') ? words.pop()!.slice(2).trim() : '';
    if (words.length === 0) continue;
    if (block && words[0] === ')') {
      block = '';
      continue;
    }
    const directive = block || words.shift()!;
    if (!block && words.length === 1 && words[0] === '(') {
      block = directive;
      continue;
    }
    if (directive === 'module' && words.length === 1) name ||= unquote(words[0]!);
    else if (directive === 'require' && words.length === 2 && !/^indirect(;|$)/.test(comment)) deps.add(unquote(words[0]!));
  }
  return { name, deps: [...deps].sort() };
}

const unquote = (word: string): string => word.replace(/^(["`])(.*)\1$/, '$2');
