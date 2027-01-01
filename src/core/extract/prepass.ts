import { maskMacros, type Prepared } from './macros.ts';

/**
 * Rewrites of the source text that run before parsing, by language id. This table is the only place where the
 * engine names a language (2.4 of docs/query-conventions.md); a rewrite must keep the number of lines.
 */
const PREPASS: Readonly<Record<string, (source: string) => Prepared>> = {
  typescript: (source) => same(endStatementBeforeAngle(source)),
  tsx: (source) => same(endStatementBeforeAngle(source)),
  c: maskMacros,
  cpp: maskMacros,
  objc: maskMacros,
};

export function prepass(lang: string, source: string): Prepared {
  const prepare = Object.hasOwn(PREPASS, lang) ? PREPASS[lang]! : same;
  return prepare(source);
}

/** One text for the grammar and for everything that is cut out of it. */
function same(text: string): Prepared {
  return { parsed: text, shown: text, attributes: [] };
}

/**
 * The TypeScript grammar does not insert a semicolon before a line that starts with "<", so a member written
 * without one swallows the generic signature below it:
 *
 *   get(path: string): Route
 *   <T>(handler: Handler<T>): Route
 *
 * A ";" is put at the end of the line above. Two cases are left alone because there the "<" continues the
 * expression: a line above that ends with "=>" (an arrow function returning a generic function or JSX),
 * and "<" followed by a space and more text (a comparison).
 */
function endStatementBeforeAngle(text: string): string {
  const lines = text.split('\n');
  let above = -1;
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (inBlockComment) {
      if (line.includes('*/')) inBlockComment = false;
      continue;
    }
    if (line === '' || line.startsWith('//')) continue;
    if (line.startsWith('/*')) {
      if (!line.includes('*/')) inBlockComment = true;
      continue;
    }
    if (above >= 0 && /^<(?![<=])(?!\s+\S)/.test(line)) {
      const end = lines[above]!.trimEnd();
      if (/[\w\])>}'"`]$/.test(end) && !end.endsWith('=>')) lines[above] = end + ';';
    }
    above = i;
  }
  return lines.join('\n');
}
