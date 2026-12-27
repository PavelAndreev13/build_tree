/** What a comment or a documentation string says: its first paragraph (docs/query-conventions.md, 1.1). */
import { clipDoc } from '../doc.ts';
import { stripped } from './text.ts';

export interface CommentText {
  /** As written, with the signs of the comment. */
  text: string;
  /** 0-based. */
  row: number;
}

export interface DocRules {
  /** Beginnings of comments that are not documentation: with the sign (`#--`) or as the first words (`TODO`). */
  ignore: readonly string[];
  /** Global expressions; what one matches is replaced by its first group, or by nothing. */
  strip: readonly RegExp[];
}

export interface DocText {
  doc: string;
  /** 1-based. */
  line: number;
}

interface Line {
  text: string;
  row: number;
}

/** What follows can only be cut off, so no more is read of one line and of one paragraph. */
const MAX_READ = 4096;

const BLOCK_OPEN = /^(?:\/\*+!?|\(\*+|\{-+\|?|<!--+|--\[=*\[|=begin\b.*)/;
const BLOCK_CLOSE = /(?:\*+\/|\*+\)|-+\}|--+>|\]=*\]|^=end\b.*)$/;
const BLOCK_MARGIN = /^\*+(?=\s|$)/;
const LINE_SIGN = /^(?:\/\/+!?|#+!?|--+|;+|%+)/;
const STRING_OPEN = /^[A-Za-z]{0,3}("""|'''|"|'|`)/;

const SAYS_SOMETHING = /[\p{L}\p{N}]/u;
/** Before the first sentence such a line is no part of it: one tag, one file name, one link. */
const LONE = [/^(?:[@\\][A-Za-z][\w-]*|<\/?\w+\s*\/?>)$/, /^[\w+-]+(?:\.[\w+-]+)*\.[A-Za-z]\w{0,9}$/, /^<?https?:\/\/\S+$/];
const HEADING = /^(?:#{1,6}\s|={1,6}\s|<h[1-6]\b)/i;
const PARAGRAPH_TAG = /^<p\b[^>]*>\s*/i;
const STRUCTURED = new RegExp(
  [
    '[@\\\\][A-Za-z]', // @param, \\param
    ':\\w[^:]*:(?:\\s|$)', // :param x:
    '(?:[-*+]|\\d{1,3}[.)])\\s', // a list
    '```', // code
    '[\\p{L}\\w]+:$', // Args:
    '</?(?:p|ul|ol|li|dl|dt|dd|pre|table|h[1-6]|blockquote|div|hr|br)\\b',
  ].map((part) => `^(?:${part})`).join('|'),
  'iu',
);

/** One block comment, or a run of line comments. */
export function commentDoc(block: readonly CommentText[], rules: DocRules): DocText | undefined {
  return firstParagraph(linesOf(block, rules), rules);
}

/** A string that documents what it stands in; `row` is the 0-based row it begins at. */
export function stringDoc(source: string, row: number, rules: DocRules): DocText | undefined {
  let text = source.trimStart();
  row += source.slice(0, source.length - text.length).split('\n').length - 1;
  text = text.trimEnd();
  const quote = STRING_OPEN.exec(text)?.[1];
  if (quote !== undefined) {
    text = text.slice(text.indexOf(quote) + quote.length);
    if (text.endsWith(quote)) text = text.slice(0, -quote.length);
  }
  return firstParagraph(text.split('\n').map((line, i) => ({ text: line, row: row + i })), rules);
}

/** The sign a line comment begins with: `//`, `///`, `#`; '' for any other text. */
export function lineSign(comment: string): string {
  return LINE_SIGN.exec(comment)?.[0] ?? '';
}

/** Whether the settings of the language say that the comment documents nothing. */
export function isIgnored(comment: string, rules: DocRules): boolean {
  if (rules.ignore.length === 0) return false;
  if (rules.ignore.some((mark) => beginsWith(comment, mark))) return true;
  for (const { text } of withoutSigns({ text: comment, row: 0 })) {
    const line = text.trim();
    if (SAYS_SOMETHING.test(line)) return rules.ignore.some((mark) => beginsWith(line, mark));
  }
  return false;
}

/** A mark that ends with a word ends there in the text too: `region` is not the beginning of "regional". */
function beginsWith(text: string, mark: string): boolean {
  return text.startsWith(mark) && !(/\w$/.test(mark) && /^\w/.test(text.slice(mark.length, mark.length + 1)));
}

function* linesOf(block: readonly CommentText[], rules: DocRules): Generator<Line> {
  for (const comment of block) {
    if (!isIgnored(comment.text, rules)) yield* withoutSigns(comment);
  }
}

function* withoutSigns({ text, row }: CommentText): Generator<Line> {
  const lines = text.trimEnd().split('\n');
  const isBlock = BLOCK_OPEN.test(lines[0]!);
  for (const [i, raw] of lines.entries()) {
    let line = raw.trim();
    if (!isBlock) line = line.replace(LINE_SIGN, '');
    else {
      // The closing sign goes first: in a line of nothing but `*/` the asterisk is no margin.
      if (i === lines.length - 1) line = line.replace(BLOCK_CLOSE, '');
      line = line.replace(i === 0 ? BLOCK_OPEN : BLOCK_MARGIN, '');
    }
    yield { text: line, row: row + i };
  }
}

function firstParagraph(lines: Iterable<Line>, rules: DocRules): DocText | undefined {
  const words: string[] = [];
  let length = 0;
  let first = 0;
  for (const { text, row } of lines) {
    let line = stripped(text.trim().slice(0, MAX_READ), rules.strip).trim();
    const structured = !SAYS_SOMETHING.test(line) || HEADING.test(line);
    if (words.length > 0) {
      if (structured || STRUCTURED.test(line) || length > MAX_READ) break;
    } else {
      if (line.startsWith('```')) return undefined;
      if (structured || LONE.some((lone) => lone.test(line))) continue;
      line = line.replace(PARAGRAPH_TAG, '');
      if (STRUCTURED.test(line)) return undefined;
      first = row;
    }
    words.push(line);
    length += line.length;
  }
  // Once more, for what begins on one line and ends on the next.
  const doc = clipDoc(stripped(words.join(' '), rules.strip));
  return SAYS_SOMETHING.test(doc) ? { doc, line: first + 1 } : undefined;
}
