/**
 * Tokens of C, C++ and Objective-C, for the rewrite in macros.ts. One reading serves the three languages: a header
 * does not say which of them it is written in. Comments are passed over, directives are kept apart from the tokens.
 */
import type { Span } from './spans.ts';

/** Where an index of a token is expected and there is none. */
export const NONE = -1;

export interface Token extends Span {
  /** `word`, `number`, `string`, or the punctuation mark itself. An `@` belongs to the word or the string after it. */
  kind: string;
  /** The token before stands on an earlier line. */
  first: boolean;
  /** An empty line or a directive stands between the token before and this one. */
  apart: boolean;
  /** The innermost round, square or curly bracket that is open here. */
  up: number;
  /** The other bracket of the pair, for angle brackets too. */
  pair: number;
  /** The innermost conditional group around it. */
  group: Group | undefined;
}

export interface Directive extends Span {
  name: string;
  /** Index of the first token after it. */
  at: number;
  /** The conditional group that it opens, divides or closes. */
  group: Group | undefined;
}

/** A conditional group: `#if … #elif … #else … #endif`. */
export interface Group {
  branches: Branch[];
  /** The branch behind which the text goes on: the first one that is not `#if 0`. */
  followed: Branch | undefined;
  /** The innermost bracket that is open around the group, and the innermost curly one. */
  up: number;
  curly: number;
  /** A branch opens or closes brackets of the text around the group. `@interface` and `@end` are brackets here. */
  unbalanced: boolean;
  /** Every bracket in the followed branch has its other half. */
  paired: boolean;
}

/** A part of a group, from its directive to the next one. */
export interface Branch {
  from: Directive;
  to: Directive;
  /** The last token outside of brackets ends a declaration; undefined when there is no such token. */
  ended: boolean | undefined;
  /** Something follows the end of a declaration. */
  whole: boolean;
  /** It defines macros or includes files. */
  defines: boolean;
}

export interface Tokens {
  tokens: Token[];
  directives: Directive[];
  /** The conditional groups that have an `#endif`. */
  groups: Group[];
}

const LINE_FEED = 10;

const isBlank = (code: number): boolean => code <= 32 || code === 0xa0 || code === 0xfeff;
const isDigit = (code: number): boolean => code >= 48 && code <= 57;
/** Letters of other alphabets count as well: it is enough to know where a word ends. */
const isWordPart = (code: number): boolean =>
  (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || isDigit(code) || code === 95 || code === 36 || (code > 127 && !isBlank(code));

/** Marks that mean something else when they are read character by character. `<<` and `>>` may be two angle brackets. */
const LONG_MARK = /\.\.\.|->|::|<=>|<<=|>>=|[-+*/%&|^=!<>]=/y;
const RAW_STRING = /(?:u8|[uUL])?R"([^()\\\s]{0,16})\(/y;
const LITERAL_PREFIX = /^(?:u8|[uUL])$/;

export function readTokens(source: string): Tokens {
  const { tokens, directives } = split(source);
  return { tokens, directives, groups: nest(source, tokens, directives) };
}

function split(source: string): { tokens: Token[]; directives: Directive[] } {
  const tokens: Token[] = [];
  const directives: Directive[] = [];
  let first = true;
  let apart = false;
  /** Line breaks since the last token or comment. */
  let breaks = 0;
  let at = 0;
  const add = (kind: string, end: number): void => {
    tokens.push({ kind, start: at, end, first, apart, up: NONE, pair: NONE, group: undefined });
    first = apart = false;
    at = end;
  };

  while (at < source.length) {
    const code = source.charCodeAt(at);
    if (isBlank(code)) {
      if (code === LINE_FEED) {
        first = true;
        if (++breaks > 1) apart = true;
      }
      at++;
      continue;
    }
    breaks = 0;
    const char = source[at]!;
    const next = source[at + 1];
    if (char === '/' && next === '/') at = endOfLine(source, at);
    else if (char === '/' && next === '*') {
      const end = endOfComment(source, at);
      if (source.slice(at, end).includes('\n')) first = true;
      at = end;
    } else if (char === '#' && first) {
      const end = endOfDirective(source, at);
      directives.push({ name: /^#\s*(\w*)/.exec(source.slice(at, end))![1]!, start: at, end, at: tokens.length, group: undefined });
      apart = true;
      at = end;
    } else if (char === '"' || char === "'") add('string', endOfLiteral(source, at));
    else if (char === '@' && next === '"') add('string', endOfLiteral(source, at + 1));
    else if (isDigit(code) || (char === '.' && isDigit(source.charCodeAt(at + 1)))) add('number', endOfNumber(source, at));
    else if (isWordPart(char === '@' ? source.charCodeAt(at + 1) : code)) {
      const end = endOfWord(source, at + 1);
      const quote = source[end];
      if (quote === '"' && endOfRaw(source, at) !== NONE) add('string', endOfRaw(source, at));
      else if ((quote === '"' || quote === "'") && LITERAL_PREFIX.test(source.slice(at, end))) add('string', endOfLiteral(source, end));
      else add('word', end);
    } else if (char === '\\') at++;
    else {
      LONG_MARK.lastIndex = at;
      const mark = LONG_MARK.exec(source)?.[0] ?? char;
      add(mark, at + mark.length);
    }
  }
  return { tokens, directives };
}

function endOfWord(source: string, from: number): number {
  let at = from;
  while (at < source.length && isWordPart(source.charCodeAt(at))) at++;
  return at;
}

/** Digits, letters and points, `'` between them and the sign of an exponent: `0x1.8p-3`, `1'000`. */
function endOfNumber(source: string, from: number): number {
  let at = from + 1;
  for (; at < source.length; at++) {
    const char = source[at]!;
    if (isWordPart(source.charCodeAt(at)) || char === '.') continue;
    if (char === "'" && isWordPart(source.charCodeAt(at + 1))) continue;
    if ((char === '+' || char === '-') && /[eEpP]/.test(source[at - 1]!)) continue;
    break;
  }
  return at;
}

/** The end of the string or character that starts with the quote at `from`. One that is never closed ends with its line. */
function endOfLiteral(source: string, from: number): number {
  const quote = source[from];
  for (let at = from + 1; at < source.length; at++) {
    const char = source[at];
    if (char === quote) return at + 1;
    if (char === '\n') return at;
    if (char === '\\') at += source.startsWith('\r\n', at + 1) ? 2 : 1;
  }
  return source.length;
}

function endOfRaw(source: string, from: number): number {
  RAW_STRING.lastIndex = from;
  const open = RAW_STRING.exec(source);
  if (!open) return NONE;
  const close = `)${open[1]}"`;
  const end = source.indexOf(close, RAW_STRING.lastIndex);
  return end < 0 ? source.length : end + close.length;
}

function endOfComment(source: string, from: number): number {
  const end = source.indexOf('*/', from + 2);
  return end < 0 ? source.length : end + 2;
}

/** The line break that ends the line of `from`; one after a backslash does not. */
function endOfLine(source: string, from: number): number {
  for (let at = from; ; at++) {
    at = source.indexOf('\n', at);
    if (at < 0) return source.length;
    const last = source[at - 1] === '\r' ? at - 2 : at - 1;
    if (last < from || source[last] !== '\\') return at;
  }
}

/** Like a line, but a comment that starts on it takes the lines it covers along. */
function endOfDirective(source: string, from: number): number {
  for (let at = from; at < source.length; at++) {
    const char = source[at];
    if (char === '\n') return at;
    if (char === '\\') at += source.startsWith('\r\n', at + 1) ? 2 : 1;
    else if (char === '/' && source[at + 1] === '/') return endOfLine(source, at);
    else if (char === '/' && source[at + 1] === '*') at = endOfComment(source, at) - 1;
    else if (char === '"') {
      // A single quote is more often an apostrophe here, in the text of an #error.
      const end = endOfLiteral(source, at);
      if (source[end - 1] === '"') at = end - 1;
    }
  }
  return source.length;
}

/** What is open at some place of the text. */
interface Open {
  /** The innermost round, square or curly bracket. */
  bracket: number;
  /** The word `@interface`, `@implementation` or `@protocol` that waits for its `@end`. */
  container: number;
}

/**
 * Finds the pairs of brackets and the conditional groups. The branches of an `#if` stand in for one another, so each
 * of them starts from the brackets that were open at the `#if`, and the text after the `#endif` goes on from where the
 * first one ended:
 *
 *   #ifdef A
 *   int f(int a) {
 *   #else
 *   int f(long a) {
 *   #endif
 *     return a; }
 *
 * The brackets that are open are a chain by `up`, never a stack that is changed: that is what makes going back to
 * an earlier state cost nothing.
 */
function nest(source: string, tokens: Token[], directives: readonly Directive[]): Group[] {
  const groups: Group[] = [];
  /** The groups around the token that is read, with what is open in front of each and behind its followed branch. */
  const around: { group: Group; before: Open; after: Open }[] = [];
  let now: Open = { bracket: NONE, container: NONE };
  /** The innermost open `<` inside of the innermost bracket. */
  let angle = NONE;
  /** The `<` that was open in front of a bracket. */
  const angleBefore = new Int32Array(tokens.length);
  /** The innermost open `{` for a bracket, itself included. */
  const curly = new Int32Array(tokens.length);
  /** Containers without an `@end`, and the other way round. */
  const lonely = new Set<number>();

  const text = (i: number): string => source.slice(tokens[i]!.start, tokens[i]!.end);
  const curlyAround = (bracket: number): number => (bracket === NONE ? NONE : curly[bracket]!);

  const newBranch = (from: Directive): Branch => ({ from, to: from, ended: undefined, whole: false, defines: false });
  const isNever = ({ start, end }: Directive): boolean => /^#\s*if\s+0\b/.test(source.slice(start, end));

  function pass(directive: Directive): void {
    angle = NONE;
    if (/^if/.test(directive.name)) {
      const { bracket: up } = now;
      directive.group = { branches: [newBranch(directive)], followed: undefined, up, curly: curlyAround(up), unbalanced: false, paired: true };
      around.push({ group: directive.group, before: now, after: now });
      return;
    }
    const inner = around.at(-1);
    const branch = inner?.group.branches.at(-1);
    if (!inner || !branch) return;
    if (/^(?:define|include|import)/.test(directive.name)) branch.defines = true;
    if (!/^(?:el|endif$)/.test(directive.name)) return;

    const { group, before } = inner;
    directive.group = group;
    branch.to = directive;
    if (now.bracket !== before.bracket || now.container !== before.container) group.unbalanced = true;
    if (!group.followed && !isNever(branch.from)) {
      group.followed = branch;
      inner.after = now;
    }
    if (directive.name === 'endif') {
      now = inner.after;
      around.pop();
      groups.push(group);
      enclose(group);
    } else {
      now = before;
      group.branches.push(newBranch(directive));
    }
  }

  /** What a group holds belongs to the branch around it as well. */
  function enclose({ up, branches }: Group): void {
    const outer = around.at(-1)?.group;
    const into = outer?.branches.at(-1);
    if (!outer || !into) return;
    into.defines ||= branches.some(({ defines }) => defines);
    if (outer.up !== up || branches.every(({ ended }) => ended === undefined)) return;
    into.whole ||= into.ended === true || branches.some(({ whole }) => whole);
    into.ended = branches.some(({ ended }) => ended);
  }

  function open(i: number): void {
    angleBefore[i] = angle;
    curly[i] = tokens[i]!.kind === '{' ? i : curlyAround(now.bracket);
    now = { ...now, bracket: i };
    angle = NONE;
  }

  function close(i: number, opening: number): void {
    const token = tokens[i]!;
    if (tokens[opening]!.pair === NONE) tokens[opening]!.pair = i;
    token.pair = opening;
    token.up = tokens[opening]!.up;
    now = { ...now, bracket: token.up };
    angle = angleBefore[opening]!;
  }

  /** `@protocol A;` and `@protocol(A)` have no `@end`. */
  function contain(i: number): void {
    const word = text(i);
    const declares = tokens[i + 1]?.kind === 'word' && ![',', ';'].includes(tokens[i + 2]?.kind ?? ';');
    if (word === '@interface' || word === '@implementation' || (word === '@protocol' && declares)) {
      lonely.add(i);
      now = { ...now, container: i };
    } else if (word === '@end') {
      if (!lonely.delete(now.container)) lonely.add(i);
      now = { ...now, container: NONE };
    }
  }

  /** A list between angle brackets follows a name or another list; `operator<` is a name itself. */
  const opensArguments = (i: number): boolean => {
    const before = tokens[i - 1]?.kind;
    return before === 'word' ? text(i - 1) !== 'operator' : before === ')' || before === '>';
  };

  function read(i: number): void {
    const token = tokens[i]!;
    switch (token.kind) {
      case 'word':
        if (source[token.start] === '@') contain(i);
        break;
      case '(':
      case '[':
      case '{':
        open(i);
        break;
      case ')':
      case ']':
        if (now.bracket !== NONE && tokens[now.bracket]!.kind === (token.kind === ')' ? '(' : '[')) close(i, now.bracket);
        break;
      case '}': {
        // Whatever is still open inside of the block was never closed.
        const opening = curlyAround(now.bracket);
        if (opening !== NONE) close(i, opening);
        else {
          token.up = angle = NONE;
          now = { ...now, bracket: NONE };
        }
        break;
      }
      case '<':
        if (opensArguments(i)) {
          angleBefore[i] = angle;
          angle = i;
        }
        break;
      case '>':
        if (angle !== NONE) {
          token.pair = angle;
          tokens[angle]!.pair = i;
          angle = angleBefore[angle]!;
        }
        break;
      case ';':
        angle = NONE;
        break;
    }
  }

  let next = 0;
  tokens.forEach((token, i) => {
    for (; directives[next]?.at === i; next++) pass(directives[next]!);
    const group = around.at(-1)?.group;
    token.group = group;
    token.up = now.bracket;
    read(i);
    if (!group || token.up !== group.up) return;
    const branch = group.branches.at(-1)!;
    if (branch.ended && token.kind !== ';') branch.whole = true;
    branch.ended = token.kind === ';' || token.kind === '}' || text(i) === '@end';
  });
  for (; next < directives.length; next++) pass(directives[next]!);

  /** For every token the number of brackets in front of it that have no other half. */
  const single = new Int32Array(tokens.length + 1);
  tokens.forEach(({ kind, pair }, i) => {
    single[i + 1] = single[i]! + ((pair === NONE && '{}()[]'.includes(kind)) || lonely.has(i) ? 1 : 0);
  });
  for (const group of groups) {
    const { followed } = group;
    if (followed) group.paired = single[followed.from.at] === single[followed.to.at];
  }
  return groups;
}
