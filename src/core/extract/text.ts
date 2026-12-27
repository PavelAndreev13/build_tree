/** Text rules of the facts: how a signature, a documentation line and a name are cut out of source text. */

/** Number of lines: a last line without a line break counts, an empty text has none. */
export function countLines(text: string): number {
  let lines = 0;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines++;
  return text.length > 0 && !text.endsWith('\n') ? lines + 1 : lines;
}

export function collapseSpace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Puts the text on one line: white space with a line break in it becomes one space, all other stays as written. */
export function breaksToSpaces(text: string): string {
  return text.replace(/\s+/g, (run) => (/[\r\n]/.test(run) ? ' ' : run)).trim();
}

/** Lone surrogates cannot be encoded into an address; source read from a file never has them. */
export function wellFormed(text: string): string {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

/** What an expression matches is replaced by its first group, or by nothing. The expressions are global. */
export function stripped(text: string, expressions: readonly RegExp[]): string {
  return expressions.reduce((rest, expression) => rest.replace(expression, (_, group?: string | number) => (typeof group === 'string' ? group : '')), text);
}

const CLOSING_QUOTE: Record<string, string> = { '"': '"', "'": "'", '`': '`', '<': '>' };

/** A module specifier as written, without its quotes or angle brackets. */
export function unquote(text: string): string {
  const trimmed = text.trim();
  const close = CLOSING_QUOTE[trimmed.charAt(0)];
  return close !== undefined && trimmed.length >= 2 && trimmed.endsWith(close) ? trimmed.slice(1, -1) : trimmed;
}

/** A type name as written, without generic arguments, call parentheses and white space: `Base<T>` gives `Base`. */
export function typeName(text: string): string {
  let name = '';
  let depth = 0;
  for (const ch of text) {
    if (ch === '<' || ch === '(' || ch === '[') depth++;
    else if (ch === '>' || ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && !/\s/.test(ch)) name += ch;
  }
  return name;
}

/** The type as written up to its generic arguments: `*pkg.Server[T]` gives `*pkg.Server`. */
export function withoutArguments(text: string): string {
  const at = text.search(/(?<=[\p{L}\p{N}_]\s*)[<([]/u);
  return at < 0 ? text : text.slice(0, at);
}

/** The names a type is reached by, without pointers, references and generic arguments: `*pkg.Server[T]` gives `pkg`, `Server`. */
export function pathOf(text: string): string[] {
  return typeName(text).replace(/[*&?!]/g, '').split(/\.|::|->/).filter((name) => name !== '');
}

const BLOCK_COMMENT_OPEN = /^(?:\/\*|\(\*|\{-|<!--|--\[=*\[|=begin\b)/;

/** A comment that ends with its line, as opposed to one with an opening and a closing mark. */
export function isLineComment(text: string): boolean {
  const comment = text.trimEnd();
  return !comment.includes('\n') && !BLOCK_COMMENT_OPEN.test(comment);
}
