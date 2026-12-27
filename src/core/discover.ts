import { spawnSync } from 'node:child_process';
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, type Dirent } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { PRODUCT } from '../product.ts';
import type { LanguageRegistry } from './lang/registry.ts';
import type { DiscoveredFile } from './types.ts';

/** Never indexed, at any depth, even when git tracks what is inside. */
const EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  '.git',
  PRODUCT.dir,
  'node_modules',
  'Pods',
  'DerivedData',
  '.build',
  'dist',
]);

/** A git hook sets these, and they would point git away from the directory it is started in. */
const GIT_LOCATION_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'];

/** A larger file gets a node but is never read. */
export const MAX_FILE_BYTES = 1024 * 1024;

/** Enough of a header to get past its licence and its preprocessor settings. */
const SNIFF_BYTES = 64 * 1024;
/** What makes a header Objective-C. The macros must be whole names: `BNNS_ENUM(` stands in headers of C. */
const OBJC_MARKER = /@interface|@protocol|@implementation|@class |@import |#import|\bNS_(?:ENUM\(|OPTIONS\(|ASSUME_NONNULL_BEGIN)/;
/** What only a statement of C++ begins with. To C, words such as `class` and `namespace` are names like any other. */
const CPP_STATEMENT =
  /(?:^|[;{}])[ \t]*(?:class\s+\w|namespace\b\s*(?:[\w{]|\[\[)|template\s*<|using\s+\w+\s*=|(?:public|private|protected)\s*:)/m;
/** What C has nowhere. */
const CPP_PHRASE = /\bstd::|\benum\s+class\b|\bextern\s*"C\+\+"/;
/**
 * A comment (an unterminated block one runs to the end), or a captured literal: literals are matched so that
 * what looks like a comment inside them is not taken for one. A string that is not closed ends with its line; left
 * unmatched, it would be searched again from each of its quotes. A character literal is one character or one escape,
 * which keeps the digit separators of C++ from pairing up.
 */
const COMMENT_OR_LITERAL =
  /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|("(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\.[^'\n]{0,8}|[^'\\\n])')/g;

export interface Discovery {
  /** Who listed the files: git, or a walk of the directory where git cannot or must not. */
  source: 'git' | 'walk';
  /** What git said when it failed although the project has a .git; the walk then stands in for it. */
  gitError?: string;
  /** Regular files, sorted by path. */
  files: DiscoveredFile[];
  /** Sorted paths left out because they may not be looked at; a directory ends with "/". */
  unreadable: string[];
}

/** What is known of a file without opening it. */
type FoundFile = Omit<DiscoveredFile, 'lang'>;

/**
 * The regular files of the project under `root`. Where git does not list them (outside a work tree, or in a
 * directory that an enclosing repository ignores, itself or all it holds) only a subset of the root .gitignore
 * applies (see readRootIgnore), and negation with "!" is not supported.
 * A .h file is opened to find its language, unless `headerLang` remembers it.
 */
export function discover(
  root: string, registry: LanguageRegistry, headerLang: (file: FoundFile) => string | undefined = () => undefined,
): Discovery {
  const { paths, unreadable, ...listing } = list(root);
  const realDirs = new Map([['', true]]);
  const files: DiscoveredFile[] = [];

  // A set: git lists an unmerged path once per stage.
  for (const path of new Set(paths)) {
    const dirs = path.split('/');
    const name = dirs.pop()!;
    if (name === '.git' || dirs.some((dir) => EXCLUDED_DIRS.has(dir))) continue;
    const file = join(root, path);
    try {
      if (!isRealDir(root, dirs.join('/'), realDirs)) continue;
      const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
      if (!stat?.isFile()) continue;
      const found = { path, size: Number(stat.size), mtimeNs: stat.mtimeNs };
      files.push({ ...found, lang: languageOf(file, found.size, registry, () => headerLang(found)) });
    } catch (error) {
      if (!isFileError(error)) throw error;
      if (!isGone(error)) unreadable.push(path);
    }
  }

  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { ...listing, files, unreadable: unreadable.sort() };
}

/** Paths that git or a walk found, and those that the walk could not enter. */
interface Listing extends Pick<Discovery, 'source' | 'gitError' | 'unreadable'> {
  paths: string[];
}

function list(root: string): Listing {
  let gitError: string | undefined;
  try {
    const paths = listWithGit(root);
    if (paths) return { source: 'git', paths, unreadable: [] };
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    if (hasGitEntry(root)) gitError = error.message;
  }
  return { source: 'walk', ...(gitError === undefined ? {} : { gitError }), ...walk(root) };
}

/** Null where git works but is not the one to list the files. */
function listWithGit(root: string): string[] | null {
  const place = placeInGit(root);
  if (place === 'outside') return null;
  // At the top the rules are the project's own. No prefix also means that check-ignore must not be asked: a rule
  // such as "*" makes it call that top ignored.
  if (place === 'below' && isIgnoredByGit(root)) return null;
  const paths = git(root, ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  // A rule such as "proj/*" ignores all that the root holds, but not the root.
  return place === 'below' && paths.length === 0 ? null : paths;
}

/** git could not be started, or it ended with a status other than 0. The message is fit to be shown. */
class GitError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.status = status;
  }
}

function git(root: string, args: string[]): string {
  const env = { ...process.env };
  for (const name of GIT_LOCATION_VARS) delete env[name];
  // The repository's own config is untrusted, and core.fsmonitor names a command that git would run.
  const { error, status, signal, stdout, stderr } = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: root,
    env,
    encoding: 'utf8',
    maxBuffer: Infinity,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (error) throw new GitError('git is not installed', null);
  if (status !== 0) {
    const [firstLine = ''] = stderr.trimStart().split('\n');
    const said = firstLine.replace(/^fatal: /, '').replace(/\p{Cc}/gu, '?');
    throw new GitError(said || (signal ? `git was killed by ${signal}` : `git ended with status ${status}`), status);
  }
  return stdout;
}

/** Whether a .git lies in `root` or in a directory above it. */
function hasGitEntry(root: string): boolean {
  for (let dir = realpathSync.native(root); ; dir = dirname(dir)) {
    if (tried(() => lstatSync(join(dir, '.git')))) return true;
    if (dirname(dir) === dir) return false;
  }
}

/** Where `root` lies relative to a git work tree. */
function placeInGit(root: string): 'outside' | 'top' | 'below' {
  const [inside, prefix] = git(root, ['rev-parse', '--is-inside-work-tree', '--show-prefix']).split('\n');
  if (inside !== 'true') return 'outside';
  return prefix ? 'below' : 'top';
}

/**
 * git lists nothing, and reports no error, in a directory that the enclosing repository ignores. The question
 * names the directory by its physical path: asked about ".", check-ignore also answers yes when only the contents
 * are ignored, by the directory's own .gitignore for one.
 */
function isIgnoredByGit(root: string): boolean {
  try {
    git(root, ['check-ignore', '-q', '--', realpathSync.native(root)]);
    return true;
  } catch (error) {
    if (error instanceof GitError && error.status === 1) return false; // Not ignored.
    throw error;
  }
}

function walk(root: string): Pick<Listing, 'paths' | 'unreadable'> {
  const isIgnored = readRootIgnore(root);
  const paths: string[] = [];
  const unreadable: string[] = [];

  const visit = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch (error) {
      if (dir === '' || !isFileError(error)) throw error;
      if (!isGone(error)) unreadable.push(`${dir}/`);
      return;
    }
    for (const entry of entries) {
      const isDir = entry.isDirectory();
      if (!isDir && !entry.isFile()) continue;
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (isDir && EXCLUDED_DIRS.has(entry.name)) continue;
      if (isIgnored(path, entry.name, isDir)) continue;
      if (isDir) visit(path);
      else paths.push(path);
    }
  };

  visit('');
  return { paths, unreadable };
}

/**
 * The part of the root .gitignore that is honoured without git: blank lines and comments, `name`, `name/`,
 * `*.ext`, `/path` from the root (a pattern with an inner slash is anchored too, as in git) and `dir/**`.
 * Negation with "!" is not supported: such a line is skipped, so what it would bring back stays ignored.
 * Other wildcard patterns and nested .gitignore files have no effect. Without the file, or when it cannot be read,
 * there are no rules: git does the same.
 */
function readRootIgnore(root: string): (path: string, name: string, isDir: boolean) => boolean {
  const rules: { dirOnly: boolean; matches: (path: string, name: string) => boolean }[] = [];

  for (const raw of readRegular(join(root, '.gitignore')).replace(/^\uFEFF/, '').split('\n')) {
    const line = raw.trimEnd();
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue;
    const contents = line.endsWith('/**');
    const dirOnly = contents || line.endsWith('/');
    const body = line.slice(0, contents ? -3 : dirOnly ? -1 : line.length);
    const anchored = contents || body.includes('/');
    const suffix = !anchored && body.startsWith('*.') ? body.slice(1) : undefined;
    const literal = suffix ?? body.replace(/^\//, '');
    if (/[*?[\\]/.test(literal)) continue;

    let matches: (path: string, name: string) => boolean;
    if (suffix !== undefined) matches = (_path, name) => name.endsWith(suffix);
    else if (anchored) matches = (path) => path === literal;
    else matches = (_path, name) => name === literal;
    rules.push({ dirOnly, matches });
  }

  return (path, name, isDir) => rules.some((rule) => (isDir || !rule.dirOnly) && rule.matches(path, name));
}

/** True when `dir` and everything above it up to the root are directories, not symbolic links to them. */
function isRealDir(root: string, dir: string, known: Map<string, boolean>): boolean {
  let real = known.get(dir);
  if (real === undefined) {
    const parent = dir.slice(0, Math.max(dir.lastIndexOf('/'), 0));
    real = isRealDir(root, parent, known) && lstatSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory() === true;
    known.set(dir, real);
  }
  return real;
}

/** The file system failed on one path, which is then left out instead of failing the whole run. */
function isFileError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).errno !== undefined;
}

/** Nothing is there any more: as a rule it has vanished since it was listed. */
export function isGone(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** What `fn` finds in the file system, or undefined where that fails. */
function tried<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (error) {
    if (isFileError(error)) return undefined;
    throw error;
  }
}

/** Text of a regular file, not of what a symbolic link leads to; '' where there is none, or none that can be read. */
function readRegular(file: string): string {
  return tried(() => (lstatSync(file).isFile() ? readFileSync(file, 'utf8') : '')) ?? '';
}

/**
 * Id of the language of a file, or ''. Goes by the extension; a .h file that is not too large and whose language is
 * not `remembered` is read, and counts as empty when it cannot be.
 */
export function languageOf(
  file: string, size: number, registry: LanguageRegistry, remembered: () => string | undefined = () => undefined,
): string {
  const ext = extname(file).toLowerCase();
  const owner = registry.byExtension(ext)?.id ?? '';
  if (ext !== '.h' || size > MAX_FILE_BYTES) return owner;
  const lang = remembered() ?? sniffHeader(file);
  return registry.languages.has(lang) ? lang : owner;
}

/** A .h file belongs to C, C++ or Objective-C: only its text can tell. */
function sniffHeader(file: string): 'objc' | 'cpp' | 'c' {
  const code = withoutCppParts(withoutTexts(tried(() => readHead(file)) ?? ''));
  if (OBJC_MARKER.test(code)) return 'objc';
  return CPP_STATEMENT.test(code) || CPP_PHRASE.test(code) ? 'cpp' : 'c';
}

/** Comments and the contents of literals may mention anything. Only `"C++"` stays, for the sake of `extern "C++"`. */
function withoutTexts(source: string): string {
  return source.replace(COMMENT_OR_LITERAL, (_match, literal?: string) => {
    if (literal === undefined) return ' ';
    return literal === '"C++"' ? literal : '""';
  });
}

/** A header of C may have parts for C++: they stand between `#ifdef __cplusplus` and its #else or #endif. */
function withoutCppParts(source: string): string {
  let depth = 0; // Of the conditions inside such a part, itself included.
  const isKept = (line: string): boolean => {
    if (depth === 0) {
      if (!/^\s*#\s*ifdef\s+__cplusplus\b/.test(line)) return true;
      depth = 1;
    } else if (/^\s*#\s*if/.test(line)) {
      depth++;
    } else if (/^\s*#\s*endif/.test(line)) {
      depth--;
    } else if (depth === 1 && /^\s*#\s*(?:else|elif)/.test(line)) {
      depth = 0;
    }
    return false;
  };
  return source.split('\n').filter(isKept).join('\n');
}

/** The first bytes of a file as characters, without the byte order mark of UTF-8. */
function readHead(file: string): string {
  const buffer = Buffer.alloc(SNIFF_BYTES);
  const fd = openSync(file, 'r');
  try {
    return buffer.toString('latin1', 0, readSync(fd, buffer, 0, SNIFF_BYTES, 0)).replace(/^\xEF\xBB\xBF/, '');
  } finally {
    closeSync(fd);
  }
}
