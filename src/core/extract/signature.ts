/** The signature of a declaration: its header on one line (docs/query-conventions.md, 1.1). */
import { endOfCharacters } from '../characters.ts';
import { firstFrom, type Span } from './spans.ts';

export const SIGNATURE_MAX = 240;

/**
 * The header [start, end) of a declaration without the nodes a signature leaves out, on one line and in full.
 * Nothing is taken off the end of the name, which ends at `nameEnd`: an operator may be called `=` or `,`.
 * `lead` is what stands before the header in the statement that declares several names.
 * In the definition of a macro the backslash that continues a line belongs to the line break. Elsewhere it is the author's text.
 */
export function signature(
  text: string, skipped: readonly Span[], start: number, end: number, nameEnd: number, lead = '', isMacro = false,
): string {
  const cut = (from: number, to: number): string => {
    const header = withoutSkipped(text, skipped, from, to);
    return isMacro ? header.replace(/\\(?=\r?\n)/g, '') : header;
  };
  const split = nameEnd > start && nameEnd <= end ? nameEnd : start;
  const upToName = onOneLine(lead + cut(start, split));
  return (upToName + withoutTail(onOneLine(cut(split, end)))).trimStart();
}

/** What the facts carry; the hash of an overload suffix is taken from the signature in full. */
export function shortenSignature(full: string): string {
  return endOfCharacters(full, SIGNATURE_MAX) === full.length ? full : `${full.slice(0, endOfCharacters(full, SIGNATURE_MAX - 1))}…`;
}

/** The text of [start, end) with a line break for every node that is left out: like one, it says nothing about how the author writes a line. */
export function withoutSkipped(text: string, skipped: readonly Span[], start: number, end: number): string {
  let line = '';
  let at = start;
  for (let i = firstFrom(skipped, start); i < skipped.length && skipped[i]!.start < end; i++) {
    const cut = skipped[i]!;
    if (cut.start >= at) line += text.slice(at, cut.start) + '\n';
    at = Math.max(at, Math.min(cut.end, end));
  }
  return line + text.slice(at, end);
}

/**
 * Puts a header on one line the way it would be written there: a line break inside brackets leaves no space, and the
 * comma that formatters add after the last element goes with it. Spaces the author wrote within a line stay, one for each run.
 */
function onOneLine(header: string): string {
  return header
    .replace(/\s+/g, (run) => (/[\r\n]/.test(run) ? '\n' : ' '))
    .replace(/[ \n]?,\n(?=[)\]>}])/g, '\n')
    .replace(/(?<=[([<])\n|\n(?=[)\]>,;])/g, '')
    .replaceAll('\n', ' ');
}

/** What only opens a body or ends a statement is not part of the header: `{`, `:`, `=`, `;`, `,`, `=>` and spaces, however many. */
function withoutTail(line: string): string {
  let end = line.length;
  for (;;) {
    while (end > 0 && line.charCodeAt(end - 1) === 0x20) end--;
    if (line.endsWith('=>', end)) end -= 2;
    else if (end > 0 && '{:=;,'.includes(line[end - 1]!)) end--;
    else return line.slice(0, end);
  }
}
