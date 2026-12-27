import { posix } from 'node:path';
import type { Description, FileFacts, ModuleFact } from '../types.ts';
import { description, directoriesOf, type ManifestReader } from './reader.ts';

export type Dialect = 'groovy' | 'kotlin' | 'swift';

export interface Token {
  kind: 'word' | 'string' | 'punct';
  /** For a string: its content between the quotes, with escapes undone and interpolations as written. */
  text: string;
  /** The value of this string is not known: it needs evaluation, or the literal is not terminated. */
  interpolated: boolean;
  /** Where it begins in the source. */
  at: number;
}

/** Bounds the recursion on hostile input: a string inside an interpolation inside a string... */
const MAX_NESTING = 16;
const WORD = /[\p{L}\p{N}_$]+/uy;
const SLASHY = /\/(?:\\.|[^/\\\n])*\//y;
const CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

/** Words, string literals and punctuation of a build script, comments removed. */
export function lex(source: string, dialect: Dialect): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const afterComment = skipComment(source, i, dialect);
    if (afterComment > i) {
      i = afterComment;
      continue;
    }
    const literal = readString(source, i, dialect, 0) ?? (dialect === 'groovy' ? readSlashy(source, i, tokens.at(-1)) : null);
    if (literal) {
      tokens.push(literal.token);
      i = literal.end;
      continue;
    }
    WORD.lastIndex = i;
    const word = WORD.exec(source)?.[0];
    if (word) tokens.push({ kind: 'word', text: word, interpolated: false, at: i });
    else if (source[i]!.trim()) tokens.push({ kind: 'punct', text: source[i]!, interpolated: false, at: i });
    i += word?.length ?? 1;
  }
  return tokens;
}

/** Index of the bracket that closes the one at `open`, or -1 when the brackets do not pair up. */
export function matching(tokens: readonly Token[], open: number): number {
  const expected: string[] = [];
  for (let i = open; i < tokens.length; i++) {
    const { kind, text } = tokens[i]!;
    if (kind !== 'punct') continue;
    const closer = CLOSERS[text];
    if (closer) expected.push(closer);
    else if (text === ')' || text === ']' || text === '}') {
      if (expected.pop() !== text) return -1;
      if (expected.length === 0) return i;
    }
  }
  return -1;
}

export const isPunct = (token: Token | undefined, text: string): boolean => token?.kind === 'punct' && token.text === text;

function skipComment(source: string, i: number, dialect: Dialect): number {
  if (source.startsWith('//', i)) {
    const end = source.indexOf('\n', i);
    return end < 0 ? source.length : end;
  }
  if (!source.startsWith('/*', i)) return i;
  // Kotlin and Swift block comments nest, Groovy ones do not.
  let depth = 1;
  for (let j = i + 2; j < source.length; j++) {
    if (source.startsWith('*/', j)) {
      if (--depth === 0) return j + 2;
      j++;
    } else if (dialect !== 'groovy' && source.startsWith('/*', j)) {
      depth++;
      j++;
    }
  }
  return source.length;
}

function readString(source: string, start: number, dialect: Dialect, nesting: number): { token: Token; end: number } | null {
  let i = start;
  if (dialect === 'swift') while (source[i] === '#') i++;
  const hashes = source.slice(start, i);
  const quote = source[i];
  if (quote !== '"' && (quote !== "'" || dialect === 'swift')) return null;
  const triple = source.startsWith(quote.repeat(3), i);
  const delimiter = quote.repeat(triple ? 3 : 1);
  const closer = delimiter + hashes;
  const escape = dialect === 'kotlin' && triple ? null : `\\${hashes}`;
  const opener = dialect === 'swift' ? `\\${hashes}(` : quote === '"' ? '${' : null;

  let text = '';
  let interpolated = false;
  const done = (end: number) => ({ token: { kind: 'string', text, interpolated, at: start } as Token, end });
  i += delimiter.length;
  while (i < source.length) {
    if (source.startsWith(closer, i)) return done(i + closer.length);
    if (!triple && source[i] === '\n') break;
    if (opener && source.startsWith(opener, i)) {
      const end = skipInterpolation(source, i + opener.length, opener.at(-1)!, dialect, nesting);
      text += source.slice(i, end);
      interpolated = true;
      i = end;
    } else if (escape && source.startsWith(escape, i)) {
      text += source[i + escape.length] ?? '';
      i += escape.length + 1;
    } else {
      if (dialect !== 'swift' && quote === '"' && source[i] === '$' && /[\p{L}_]/u.test(source[i + 1] ?? '')) interpolated = true;
      text += source[i++];
    }
  }
  interpolated = true;
  return done(i);
}

/** Index after the bracket that closes an interpolation whose code starts at `start`. */
function skipInterpolation(source: string, start: number, open: string, dialect: Dialect, nesting: number): number {
  if (nesting >= MAX_NESTING) return source.length;
  const close = CLOSERS[open]!;
  let depth = 1;
  let i = start;
  while (i < source.length) {
    const afterComment = skipComment(source, i, dialect);
    const literal = afterComment > i ? null : readString(source, i, dialect, nesting + 1);
    if (afterComment > i) i = afterComment;
    else if (literal) i = literal.end;
    else {
      if (source[i] === open) depth++;
      else if (source[i] === close && --depth === 0) return i + 1;
      i++;
    }
  }
  return source.length;
}

/** A Groovy `/regex/`, told apart from division by what stands before it; its quotes must not open strings. */
function readSlashy(source: string, start: number, previous: Token | undefined): { token: Token; end: number } | null {
  if (source[start] !== '/' || (previous && !(previous.kind === 'punct' && '=(~,:['.includes(previous.text)))) return null;
  SLASHY.lastIndex = start;
  const found = SLASHY.exec(source)?.[0];
  return found ? { token: { kind: 'string', text: found.slice(1, -1), interpolated: true, at: start }, end: start + found.length } : null;
}

// ---------------------------------------------------------------------------------------------------------------

const SETTINGS_FILES: ReadonlySet<string> = new Set(['settings.gradle', 'settings.gradle.kts']);
const BUILD_FILES = ['build.gradle', 'build.gradle.kts'];
/** `group:artifact` or `group:artifact:version`; the version may be interpolated, group and artifact may not. */
const COORDINATES = /^([\w.-]+:[\w.-]+)(:(?=.)|$)/;
/** A group or an artifact given by itself. */
const COORDINATE_PART = /^[\w.-]+$/;
/** Calls that hand their argument on to the configuration call around them. */
const WRAPPERS: ReadonlySet<string> = new Set(['platform', 'enforcedPlatform', 'testFixtures']);
/**
 * Calls that take strings inside `dependencies { }` and declare nothing. Configurations have no closed list (builds
 * define their own), so any other call that is not part of an expression counts as one.
 */
const NOT_CONFIGURATIONS: ReadonlySet<string> = new Set([
  'attribute', 'because', 'capability', 'exclude', 'fileTree', 'files', 'module', 'prefer', 'print', 'println', 'reject',
  'replacedBy', 'require', 'requireCapability', 'strictly', 'to', 'version', 'withModule',
]);
/** After one of these a call is an argument, a value or a method of some object. */
const BEFORE_EXPRESSION: ReadonlySet<string> = new Set(['(', ',', '.', '=', '+', ':', '@']);

export const readGradleModules: ManifestReader = (files, readText) => {
  const dirs = directoriesOf(files);
  const modules = new Map<string, ModuleFact>();
  for (const manifest of [...files.keys()].sort()) {
    if (!SETTINGS_FILES.has(posix.basename(manifest))) continue;
    const text = readText(manifest);
    if (text === null) continue;
    const base = posix.dirname(manifest);
    const { rootName, included } = readSettings(lex(text, dialectOf(manifest)));
    const declared = included.map((name) => ({ name, root: posix.join(base, name) })).filter(({ root }) => dirs.has(root));
    if (rootName) declared.unshift({ name: rootName, root: base === '.' ? '' : base });
    for (const { name, root } of declared) {
      const key = `${root}\0${name}`;
      if (!modules.has(key)) modules.set(key, { name, root, eco: 'gradle', manifest, ...readBuild(root, files, readText) });
    }
  }
  return [...modules.values()];
};

const dialectOf = (path: string): Dialect => (path.endsWith('.kts') ? 'kotlin' : 'groovy');

/** `:a:b` as the module name `a/b`; '' for the root project and for anything that is not a plain project path. */
function projectName(path: string): string {
  const segments = path.replace(/^:/, '').split(':');
  return segments.some((segment) => segment === '' || segment === '.' || segment === '..') ? '' : segments.join('/');
}

/** A string literal that is the whole expression, not a piece of a concatenation. */
function literalAt(tokens: readonly Token[], i: number): string | null {
  const token = tokens[i];
  return token?.kind === 'string' && !token.interpolated && !isPunct(tokens[i + 1], '+') && !isPunct(tokens[i - 1], '+') ? token.text : null;
}

function readSettings(tokens: readonly Token[]): { rootName: string; included: string[] } {
  let rootName = '';
  const included: string[] = [];
  const include = (i: number) => {
    const name = projectName(literalAt(tokens, i) ?? '');
    if (name) included.push(name);
  };
  for (let i = 0; i < tokens.length; i++) {
    const { kind, text } = tokens[i]!;
    if (kind !== 'word') continue;
    if (text === 'rootProject' && isPunct(tokens[i + 1], '.') && tokens[i + 2]?.text === 'name' && isPunct(tokens[i + 3], '=')) {
      rootName = literalAt(tokens, i + 4) ?? rootName;
    } else if (text === 'include' && (!isPunct(tokens[i - 1], '.') || tokens[i - 2]?.text === 'settings')) {
      if (isPunct(tokens[i + 1], '(')) {
        const close = matching(tokens, i + 1);
        // Stopping here keeps a file of unclosed calls from being scanned once per call.
        if (close < 0) break;
        for (let j = i + 2; j < close; j++) include(j);
        i = close;
      } else {
        for (let j = i + 1; tokens[j]?.kind === 'string'; j += 2) {
          include(j);
          if (!isPunct(tokens[j + 1], ',')) break;
        }
      }
    }
  }
  return { rootName, included };
}

/** What the build files of a project say: what it depends on and what it is. */
function readBuild(root: string, files: ReadonlyMap<string, FileFacts>, readText: (path: string) => string | null): Pick<ModuleFact, 'deps' | 'doc'> {
  const deps = new Set<string>();
  let about: { doc?: Description } = {};
  for (const file of BUILD_FILES) {
    const path = posix.join(root, file);
    const text = files.has(path) ? readText(path) : null;
    if (text === null) continue;
    const tokens = lex(text, dialectOf(path));
    addDependencies(tokens, deps);
    const words = descriptionAt(tokens);
    if (words) about = description(words.text, path, text.slice(0, words.at).split('\n').length);
  }
  return { deps: [...deps].sort(), ...about };
}

/** The literal of `description = "..."` or `description "..."` outside of every block, which is the project's own. */
function descriptionAt(tokens: readonly Token[]): Token | undefined {
  let depth = 0;
  let found: Token | undefined;
  for (const [i, { kind, text }] of tokens.entries()) {
    if (kind === 'punct') depth += CLOSERS[text] ? 1 : ')]}'.includes(text) ? -1 : 0;
    if (depth !== 0 || kind !== 'word' || text !== 'description') continue;
    if (isPunct(tokens[i - 1], '.') && tokens[i - 2]?.text !== 'project') continue;
    const value = isPunct(tokens[i + 1], '=') ? i + 2 : i + 1;
    if (literalAt(tokens, value) !== null) found = tokens[value];
  }
  return found;
}

/** Only `dependencies { }` blocks count: elsewhere `project(":x")` and `a:b:c` strings mean other things. */
function addDependencies(tokens: readonly Token[], deps: Set<string>): void {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.text !== 'dependencies' || tokens[i]!.kind !== 'word' || !isPunct(tokens[i + 1], '{')) continue;
    const close = matching(tokens, i + 1);
    const end = close < 0 ? tokens.length : close;
    let argumentsEnd = 0;
    for (i += 2; i < end; i++) {
      const { kind, text } = tokens[i]!;
      if (kind === 'word' && text === 'project') {
        const at = projectPathAt(tokens, i + 1);
        const name = projectName(literalAt(tokens, at) ?? '');
        if (name) deps.add(name);
        // A project path such as "a:b" must not be read again as coordinates.
        if (tokens[at]?.kind === 'string') i = at;
      } else if (i >= argumentsEnd && isLabel(tokens, i)) {
        argumentsEnd = addNamedCoordinates(tokens, i, deps);
      } else if (isConfigurationCall(tokens, i)) {
        i = addCallArguments(tokens, i, deps);
      }
    }
  }
}

/** Whether `name(...)` or `name "..."` starts at `i` and `name` can be a configuration. */
function isConfigurationCall(tokens: readonly Token[], i: number): boolean {
  const { kind, text } = tokens[i]!;
  const before = tokens[i - 1];
  const next = tokens[i + 1];
  if (before?.kind === 'punct' && BEFORE_EXPRESSION.has(before.text)) return false;
  // Kotlin calls a configuration that has no accessor by its name in a string: "custom"("g:a").
  if (kind === 'string') return isPunct(next, '(');
  if (kind !== 'word' || NOT_CONFIGURATIONS.has(text)) return false;
  return isPunct(next, '(') || next?.kind === 'string' || (next?.kind === 'word' && WRAPPERS.has(next.text));
}

/**
 * Adds the coordinates among the arguments of the call at `i`: `api("g:a")`, `api 'g:a', 'g:b'`, `add("api", "g:a")`,
 * `api(platform("g:a:1"))`. Returns the end of the trailing closure of a call that declared some, because the strings in
 * there (reasons, exclusions, version constraints) declare nothing; otherwise `i`.
 */
function addCallArguments(tokens: readonly Token[], i: number, deps: Set<string>): number {
  let open = isPunct(tokens[i + 1], '(') ? 1 : 0;
  let j = i + 1 + open;
  let declared = false;
  for (;;) {
    for (;;) {
      if (isPunct(tokens[j], '[')) j += 1;
      else if (tokens[j]?.kind === 'word' && WRAPPERS.has(tokens[j]!.text) && isPunct(tokens[j + 1], '(')) j += 2;
      else break;
      open++;
    }
    const token = tokens[j];
    if (token?.kind === 'string') {
      const found = COORDINATES.exec(token.text);
      // Without a version, a piece of a concatenation may stop in the middle of the artifact.
      if (found && (found[2] || literalAt(tokens, j) !== null)) {
        deps.add(found[1]!);
        declared = true;
      }
      j++;
    } else {
      // A plain reference may stand before the coordinates: add(configurationName, "g:a").
      while (tokens[j]?.kind === 'word' && isPunct(tokens[j + 1], '.')) j += 2;
      if (tokens[j]?.kind !== 'word' || !isPunct(tokens[j + 1], ',')) break;
      j++;
    }
    for (; open > 0 && (isPunct(tokens[j], ')') || isPunct(tokens[j], ']')); j++) open--;
    if (!isPunct(tokens[j], ',')) break;
    j++;
  }
  if (!declared || !isPunct(tokens[j], '{')) return i;
  const close = matching(tokens, j);
  return close < 0 ? tokens.length : close;
}

/** Where the path argument of `project(":a")`, `project ':a'`, `project(path: ':a')` or `project(path = ":a")` stands. */
function projectPathAt(tokens: readonly Token[], i: number): number {
  if (isPunct(tokens[i], '(')) i++;
  return tokens[i]?.text === 'path' && isLabel(tokens, i) ? i + 2 : i;
}

/** The `label:` (Groovy) or `label =` (Kotlin) of a named argument. */
const isLabel = (tokens: readonly Token[], i: number): boolean =>
  tokens[i]?.kind === 'word' && (isPunct(tokens[i + 1], ':') || isPunct(tokens[i + 1], '='));

/**
 * Reads the run of named arguments that starts at `i`: a literal `group` and `name` in one run are coordinates.
 * Returns where the run ends.
 */
function addNamedCoordinates(tokens: readonly Token[], i: number, deps: Set<string>): number {
  const values = new Map<string, string | null>();
  while (isLabel(tokens, i)) {
    values.set(tokens[i]!.text, literalAt(tokens, i + 2));
    // Past the value: one token, or a plain reference such as `libs.versions.x.get()`.
    i += 3;
    while (isPunct(tokens[i], '.') && tokens[i + 1]?.kind === 'word') i += 2;
    if (isPunct(tokens[i], '(') && isPunct(tokens[i + 1], ')')) i += 2;
    if (!isPunct(tokens[i], ',')) break;
    i++;
  }
  const group = values.get('group') ?? '';
  const name = values.get('name') ?? '';
  if (COORDINATE_PART.test(group) && COORDINATE_PART.test(name)) deps.add(`${group}:${name}`);
  return i;
}
