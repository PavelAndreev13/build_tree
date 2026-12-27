/**
 * What a README says about its project: its first paragraph that describes something. Reads as much Markdown, HTML
 * and reStructuredText as that takes. A construction that is not known here costs a worse sentence, never an error.
 */
import { clipDoc } from '../doc.ts';

export interface ReadmeDescription {
  doc: string;
  /** Line where the paragraph starts, 1-based. */
  line: number;
}

interface Paragraph {
  text: string;
  line: number;
}

/** The paragraph is looked for in this many characters, and as many of one paragraph are read: any file must be read quickly. */
const [MAX_SOURCE, MAX_PARAGRAPH] = [65_536, 8_192];

/** Stands for a tag that ends a paragraph inside a line. */
const BREAK = '\0';
/** Around the text of a link and around code, until it is known how much of a paragraph is neither. */
const [LINK, LINK_END, CODE, CODE_END] = ['\uE000', '\uE001', '\uE002', '\uE003'];
/** Around the number of a piece of text that must be read as it stands. */
const [KEPT, KEPT_END] = ['\uE004', '\uE005'];

export function readmeDescription(source: string): ReadmeDescription | null {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\0\uE000-\uE005]/g, ' ');
  // Links are often defined at the very end.
  const labels = linkLabels(text);
  for (const paragraph of paragraphs(hideBlocks(text.slice(0, MAX_SOURCE)).split('\n'))) {
    const plain = plainText(paragraph.text.slice(0, MAX_PARAGRAPH), labels);
    if (describes(plain)) return { doc: clipDoc(plain.replace(/[\uE000-\uE003]/g, '')), line: paragraph.line };
  }
  return null;
}

/**
 * A row of badges, a command or a row of links describes nothing. Next to links one plain word is not enough
 * either: such a row often names the language of the page.
 */
function describes(plain: string): boolean {
  const outside = plain.replace(/\uE000[^\uE001]*\uE001|\uE002[^\uE003]*\uE003/g, ' ');
  const words = outside.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|\p{L}[\p{L}\p{N}]*/gu)?.length ?? 0;
  return words >= (plain.includes(LINK) ? 2 : 1);
}

// ---------------------------------------------------------------------------------------------------------------
// Blocks

const blank = (text: string): string => text.replace(/[^\n]/g, ' ');

/** Front matter, fenced code, HTML comments and elements that hold no paragraph become blanks; lines stay where they are. */
function hideBlocks(text: string): string {
  return hideFences(text.replace(/^---\n[\s\S]*?\n(?:---|\.\.\.)(?=\n|$)/, blank))
    .replace(/<!--[\s\S]*?(?:-->|$)/g, blank)
    .replace(/<(table|details|style|script|svg|pre|ul|ol|dl|h[1-6])\b[\s\S]*?<\/\1\s*>/gi, blank)
    .replace(/<\/?(?:p|div|center|section|header|main|article|blockquote|hr)\b[^<>]*>/gi, (tag) => BREAK + blank(tag).slice(1));
}

function hideFences(text: string): string {
  let fence = '';
  return text
    .split('\n')
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (!fence) {
        if (!mark) return line;
        fence = mark;
      } else if (mark?.startsWith(fence) && line.trim() === mark) {
        fence = '';
      }
      return '';
    })
    .join('\n');
}

const DEFINITION = /^ {0,3}\[([^\]]+)\]:/;

/** Labels that "[label]: address" defines, in lower case. */
function linkLabels(text: string): Set<string> {
  return new Set(text.split('\n').flatMap((line) => DEFINITION.exec(line)?.[1]?.toLowerCase() ?? []));
}

const UNDERLINE = /^\s*([=\-~^])\1{2,}\s*$/;
const RULE = /^\s*([-*_=~^])(?:\s*\1){2,}\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$|^\s*\|\s*:?-+:?\s*\|\s*$/;
const ITEM = /^ {0,3}(?:[-*+]|\d+[.)])\s+\S/;
/** Only a list that begins with 1 can follow a line of a paragraph: a year at the start of a line is no item. */
const ITEM_IN_TEXT = /^ {0,3}(?:[-*+]|1[.)])\s+\S/;

function* paragraphs(lines: readonly string[]): Generator<Paragraph> {
  let open: Paragraph | null = null;
  for (let i = 0; i < lines.length; i++) {
    const other = lines[i]!.trim() === '' ? 1 : otherBlock(lines, i, open !== null);
    if (other > 0) {
      if (open) yield open;
      open = null;
      i += other - 1;
      continue;
    }
    const pieces = lines[i]!.replace(/^(?: {0,3}>\s?)+/, '').split(BREAK);
    for (const [n, piece] of pieces.entries()) {
      if (n > 0 && open) {
        yield open;
        open = null;
      }
      if (piece.trim() === '') continue;
      if (open) open.text += `\n${piece}`;
      else open = { text: piece, line: i + 1 };
    }
  }
  if (open) yield open;
}

/** Number of lines of the block that begins at line `i` when it is not a paragraph, else 0. */
function otherBlock(lines: readonly string[], i: number, inText: boolean): number {
  const line = lines[i]!;
  const next = lines[i + 1] ?? '';
  /** Lines from `i` on, up to the first that does not belong to the block. */
  const until = (belongs: (line: string, following: string) => boolean): number => {
    let end = i + 1;
    while (end < lines.length && belongs(lines[end]!, lines[end + 1] ?? '')) end++;
    return end - i;
  };

  if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) return 1;
  if (RULE.test(line)) return UNDERLINE.test(line) && next.trim() !== '' && (lines[i + 2] ?? '').trim() === line.trim() ? 3 : 1;
  if (line.includes('|') && TABLE_RULE.test(next)) return until((row) => row.trim() !== '');
  if (UNDERLINE.test(next)) return 2;
  if ((inText ? ITEM_IN_TEXT : ITEM).test(line)) {
    return until((item, following) => (item.trim() === '' ? /^\s{2,}\S/.test(following) : true));
  }
  if (DEFINITION.test(line)) return 1;
  if (/^\.\. /.test(line)) return until((body) => /^(?:\s|$)/.test(body));
  // A note of GitHub, "[!NOTE]" or, in its first form, "**Note**".
  if (/^ {0,3}>\s*(?:\[!\w+\]|\*\*(?:Note|Warning)\*\*)/.test(line)) return until((quoted) => /^ {0,3}>/.test(quoted));
  if (!inText && /^(?: {4}|\t)\s*[^\s<\0]/.test(line)) return 1;
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Text of a paragraph

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', trade: '™',
};
const TEXT_IN_BRACKETS = String.raw`(?:[^\[\]]|\[[^\[\]]*\])*`;
const ADDRESS = String.raw`\([^()]*(?:\([^()]*\)[^()]*)*\)`;

/** The paragraph without its markup; links stand between LINK and LINK_END, code between CODE and CODE_END. */
function plainText(paragraph: string, labels: ReadonlySet<string>): string {
  const kept: string[] = [];
  const keep = (text: string): string => `${KEPT}${kept.push(text) - 1}${KEPT_END}`;
  const link = (text: string): string => (text.trim() === '' ? '' : `${LINK}${text}${LINK_END}`);
  const isLabel = (label: string): boolean => labels.has(label.toLowerCase());

  let text = paragraph
    .replace(/\\([!-/:-@[-`{-~])/g, (_all, sign: string) => keep(sign))
    // Roles and links of reStructuredText, before their backquotes are read as code.
    .replace(/:[a-z][\w:.+-]*:`([^`<]+?)(?:\s*<[^`>]*>)?`/gi, (_all, name: string) => link(name))
    .replace(/(?<!`)`([^`<]+?)\s*<[^`<>]+>`__?/g, (_all, name: string) => link(name))
    .replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (_all, _signs, code: string) => `${CODE}${keep(code.trim())}${CODE_END}`)
    .replace(new RegExp(String.raw`!\[${TEXT_IN_BRACKETS}\](?:${ADDRESS}|\[[^\[\]]*\])`, 'g'), '')
    .replace(/(?<!\S)\|[\w.+-]+\|_{0,2}(?!\S)/g, '')
    .replace(new RegExp(String.raw`\[(${TEXT_IN_BRACKETS})\]${ADDRESS}`, 'g'), (_all, name: string) => link(name))
    .replace(new RegExp(String.raw`\[(${TEXT_IN_BRACKETS})\] ?\[([^\[\]]*)\]`, 'g'), (all, name: string, label: string) =>
      name.trim() === '' || isLabel(label || name) ? link(name) : all)
    .replace(/\[([^\[\]]+)\]/g, (all, name: string) => (name.startsWith('^') ? '' : isLabel(name) ? link(name) : all))
    .replace(/<a\b[^<>]*>([\s\S]*?)<\/a\s*>/gi, (_all, name: string) => link(name.replace(/<[^<>]*>/g, '')))
    .replace(/<((?:https?|mailto):[^<>\s]+)>/g, (_all, address: string) => link(keep(address)))
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/(?<![\w:]):[a-z0-9_+-]+:(?![\w:])/g, '');
  for (let before = ''; before !== text; ) {
    before = text;
    text = text
      .replace(/(\*\*|~~)(?=\S)([\s\S]+?)(?<=\S)\1/g, '$2')
      .replace(/(?<![\w*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\w*])/g, '$1')
      .replace(/(?<!\w)(__?)(?=[^\s_])([\s\S]+?)(?<=[^\s_])\1(?!\w)/g, '$2');
  }
  return text
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, decimal?: string, hex?: string, name?: string) => {
      if (name !== undefined) return ENTITIES[name] ?? all;
      const code = decimal === undefined ? parseInt(hex!, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
    })
    .replace(/\uE004(\d+)\uE005/g, (_all, n: string) => kept[Number(n)]!)
    .replace(/\s+/g, ' ')
    .trim();
}
