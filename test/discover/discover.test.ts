import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { discover, type Discovery } from '../../src/core/discover.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { PRODUCT } from '../../src/product.ts';
import { deny, needsPermissions } from '../core/permissions.ts';

const registry = loadLanguages();
const created: string[] = [];

/** A temporary directory holding `files`: relative path to content. */
function tree(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'discover-'));
  created.push(root);
  write(root, files);
  return root;
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function gitInit(root: string): void {
  execFileSync('git', ['init', '-q'], { cwd: root });
}

function gitTree(files: Record<string, string>): string {
  const root = tree(files);
  gitInit(root);
  return root;
}

const pathsOf = ({ files }: Discovery): string[] => files.map((f) => f.path);
const paths = (root: string): string[] => pathsOf(discover(root, registry));
const languages = (root: string) => Object.fromEntries(discover(root, registry).files.map((f) => [f.path, f.lang]));

/** Run `fn` with other environment variables: discover() hands the environment on to git. */
function withEnv<T>(env: Record<string, string>, fn: () => T): T {
  const before = Object.keys(env).map((name) => [name, process.env[name]] as const);
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  try {
    return fn();
  } finally {
    for (const [name, value] of before) vi.stubEnv(name, value);
  }
}

/** Run `fn` with a shell script in place of git; `files` lie next to it. */
function withGit<T>(script: string, files: Record<string, string>, fn: () => T): T {
  const bin = tree({ git: `#!/bin/sh\n${script}`, ...files });
  chmodSync(join(bin, 'git'), 0o755);
  return withEnv({ PATH: `${bin}${delimiter}${process.env['PATH']}` }, fn);
}

beforeAll(() => {
  // discover() runs git with the process environment: keep the user's configuration and language out of it.
  const home = tree();
  vi.stubEnv('LC_ALL', 'C');
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_SYSTEM', '/dev/null');
  vi.stubEnv('XDG_CONFIG_HOME', home);
  vi.stubEnv('GIT_DIR', undefined);
  vi.stubEnv('GIT_WORK_TREE', undefined);
  vi.stubEnv('GIT_INDEX_FILE', undefined);
});

afterAll(() => {
  vi.unstubAllEnvs();
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

const modes = [
  { mode: 'git', make: gitTree },
  { mode: 'walk', make: tree },
];

describe.each(modes)('discover ($mode)', ({ mode, make }) => {
  it('lists every regular file, sorted by path, with its language', () => {
    const root = make({
      'z.py': '',
      'src/a.ts': 'export {};\n',
      'src/b.TSX': '',
      'README': '',
      'src-x/c.go': '',
      '.github/ci.yml': '',
      'Upper.rs': '',
    });
    expect(discover(root, registry).files.map((f) => [f.path, f.lang])).toEqual([
      ['.github/ci.yml', ''],
      ['README', ''],
      ['Upper.rs', 'rust'],
      ['src-x/c.go', 'go'],
      ['src/a.ts', 'typescript'],
      ['src/b.TSX', 'tsx'],
      ['z.py', 'python'],
    ]);
  });

  it('reports size and the exact modification time', () => {
    const root = make({ 'a.py': 'x = 1\n' });
    utimesSync(join(root, 'a.py'), 1_700_000_000.123456, 1_700_000_000.123456);
    const [file] = discover(root, registry).files;
    const st = lstatSync(join(root, 'a.py'), { bigint: true });
    expect(file).toEqual({ path: 'a.py', size: 6, mtimeNs: st.mtimeNs, lang: 'python' });
  });

  it('returns a file of any size', () => {
    const root = make({ 'big.py': '#'.repeat(2 * 1024 * 1024) });
    expect(discover(root, registry).files[0]?.size).toBe(2 * 1024 * 1024);
  });

  it('says who listed the files', () => {
    const { files, ...rest } = discover(make({ 'a.ts': '' }), registry);
    expect(files).toHaveLength(1);
    expect(rest).toEqual({ source: mode, unreadable: [] });
  });

  it('lists a file that may be examined but not read', (ctx) => {
    needsPermissions(ctx);
    const root = make({ 'a.ts': 'x\n' });
    deny(join(root, 'a.ts'));
    expect(discover(root, registry)).toMatchObject({ files: [{ path: 'a.ts', size: 2 }], unreadable: [] });
  });

  it('goes on without the rules of a .gitignore that may not be read', (ctx) => {
    needsPermissions(ctx);
    const root = make({ '.gitignore': 'a.log\n', 'a.log': '', 'b.ts': '' });
    deny(join(root, '.gitignore'));
    expect(pathsOf(discover(root, registry))).toEqual(['.gitignore', 'a.log', 'b.ts']);
  });

  it('always excludes dependency, build and state directories at any depth', () => {
    const excluded = ['node_modules', 'Pods', 'DerivedData', '.build', 'dist', PRODUCT.dir];
    const files: Record<string, string> = { 'a.ts': '', 'distance/b.ts': '', 'pkg/dist.ts': '' };
    for (const dir of excluded) {
      files[`${dir}/x.ts`] = '';
      files[`pkg/deep/${dir}/y.ts`] = '';
    }
    const root = make(files);
    write(root, { 'sub/.git': 'gitdir: elsewhere\n' });
    expect(paths(root)).toEqual(['a.ts', 'distance/b.ts', 'pkg/dist.ts']);
  });

  it('skips symbolic links to files and directories', () => {
    const outside = tree({ 'secret.ts': '', 'dir/inner.ts': '' });
    const root = make({ 'real/a.ts': '' });
    symlinkSync(join(outside, 'secret.ts'), join(root, 'file-link.ts'));
    symlinkSync(join(outside, 'dir'), join(root, 'dir-link'));
    symlinkSync('real/a.ts', join(root, 'inner-link.ts'));
    symlinkSync('real', join(root, 'real-link'));
    symlinkSync('missing', join(root, 'broken.ts'));
    expect(paths(root)).toEqual(['real/a.ts']);
  });

  it('keeps spaces, Cyrillic, emoji and leading punctuation in paths', () => {
    const names = ['мой каталог/файл (1).py', '-x.py', '@scope/+a 🎉.ts'];
    const root = make(Object.fromEntries(names.map((n) => [n, ''])));
    expect(paths(root)).toEqual([...names].sort());
  });

  it('sniffs the language of a .h file', () => {
    const root = make({
      'plain.h': '#include <stdio.h>\nstruct s { int x; };\n',
      'empty.h': '',
      'objc-interface.h': '@interface A : NSObject\n@end\n',
      'objc-protocol.h': '@protocol P\n@end\n',
      'objc-implementation.h': '@implementation A\n@end\n',
      'objc-import.h': '#import <Foundation/Foundation.h>\nclass X;\n',
      'cpp-class.h': 'class A {};\n',
      'cpp-namespace.h': 'namespace n {}\n',
      'cpp-template.h': 'template<typename T> struct S {};\n',
      'cpp-template-space.h': 'template <typename T> struct S {};\n',
      'cpp-std.h': 'void f(std::string s);\n',
      'cpp-extern.h': 'extern "C++" { void f(); }\n',
      'UPPER.H': 'namespace n {}\n',
    });
    expect(Object.fromEntries(discover(root, registry).files.map((f) => [f.path, f.lang]))).toEqual({
      'plain.h': 'c',
      'empty.h': 'c',
      'objc-interface.h': 'objc',
      'objc-protocol.h': 'objc',
      'objc-implementation.h': 'objc',
      'objc-import.h': 'objc',
      'cpp-class.h': 'cpp',
      'cpp-namespace.h': 'cpp',
      'cpp-template.h': 'cpp',
      'cpp-template-space.h': 'cpp',
      'cpp-std.h': 'cpp',
      'cpp-extern.h': 'cpp',
      'UPPER.H': 'cpp',
    });
  });

  it('ignores comments when it looks for the markers of a .h file', () => {
    const root = make({
      'line.h': '// the class of errors, see namespace docs and std::string\nint f(void);\n',
      'block.h': '/*\n * A class for every namespace.\n * template <T>\n */\nint f(void);\n',
      'objc-words.h': '/* mirrors @interface A */\n// #import <A.h>\nint f(void);\n',
      'unterminated.h': 'int f(void);\n/* a licence that names a class of users\n',
      'cut.h': `/*\nclass A {};${' '.repeat(65536)}*/\n`,
      'after-block.h': '/* http://example.com */ class A {};\n',
      'after-line.h': '// see src/* for details\nclass A {};\n',
      'glob-in-string.h': '#define ANY "*/*"\nnamespace n {}\n',
      'slashes-in-string.h': 'const char *u = "http://x"; class A {};\n',
      'quote-char.h': "const char q = '\"'; // not a class of its own\n",
      'digit-separator.h': "int n = 1'000; // one class\n",
      'comment-as-space.h': 'class/* final */A {};\n',
    });
    expect(Object.fromEntries(discover(root, registry).files.map((f) => [f.path, f.lang]))).toEqual({
      'line.h': 'c',
      'block.h': 'c',
      'objc-words.h': 'c',
      'unterminated.h': 'c',
      'cut.h': 'c',
      'after-block.h': 'cpp',
      'after-line.h': 'cpp',
      'glob-in-string.h': 'cpp',
      'slashes-in-string.h': 'cpp',
      'quote-char.h': 'c',
      'digit-separator.h': 'c',
      'comment-as-space.h': 'cpp',
    });
  });

  it('looks only at the first 64 KB of a .h file', () => {
    const marker = 'namespace{'; // Nothing less than the whole of it says C++.
    const root = make({
      'inside.h': `${' '.repeat(65536 - marker.length)}${marker}}\n`,
      'outside.h': `${' '.repeat(65536 - marker.length + 1)}${marker}}\n`,
    });
    expect(languages(root)).toEqual({ 'inside.h': 'cpp', 'outside.h': 'c' });
  });
});

describe('the language of a .h file', () => {
  /** The language of each text, when it is all that a .h file holds. */
  function sniffed(texts: string[]): Record<string, string | undefined> {
    const found = languages(tree(Object.fromEntries(texts.map((text, i) => [`${i}.h`, text]))));
    return Object.fromEntries(texts.map((text, i) => [text, found[`${i}.h`]]));
  }
  const all = (texts: string[], lang: string) => Object.fromEntries(texts.map((text) => [text, lang]));

  it('is Objective-C by any one of its markers, whatever C++ stands next to it', () => {
    const markers = [
      '@interface A : NSObject\n@end\n',
      '@protocol P\n@end\n',
      '@implementation A\n@end\n',
      '#import <Foundation/Foundation.h>\n',
      '@class A;\n',
      '@import UIKit;\n',
      'typedef NS_ENUM(NSInteger, Kind) { KindA };\n',
      'typedef NS_OPTIONS(NSUInteger, Mask) { MaskA = 1 };\n',
      'NS_ASSUME_NONNULL_BEGIN\n',
    ];
    const mixed = markers.map((marker) => `class A;\nstd::string s;\n${marker}`);
    expect(sniffed([...markers, ...mixed])).toEqual(all([...markers, ...mixed], 'objc'));
  });

  it('is not Objective-C by a longer name that ends like one of its macros', () => {
    const texts = ['typedef BNNS_ENUM(BNNSFlags, uint32_t) { BNNSFlagsNone };\n', 'enum DNS_OPTIONS(x);\n', '#define MY_NS_ENUM(name) enum name\n'];
    expect(sniffed(texts)).toEqual(all(texts, 'c'));
  });

  it('does not depend on a byte order mark', () => {
    const texts: [string, string][] = [
      ['\uFEFFnamespace n {}\n', 'cpp'],
      ['\uFEFF#ifdef __cplusplus\nclass A;\n#endif\n', 'c'],
    ];
    expect(sniffed(texts.map(([text]) => text))).toEqual(Object.fromEntries(texts));
  });

  it('is C++ when a line begins with what C cannot begin one with', () => {
    const lines = [
      'class A;\n',
      'class API_EXPORT A final {};\n',
      'namespace n {}\n',
      'namespace {}\n',
      'namespace\n{\n}\n',
      'namespace [[deprecated]] n {}\n',
      'template <typename T> struct S;\n',
      'template<> struct S<int>;\n',
      'using Name = int;\n',
      'struct A {\npublic:\n};\n',
      'struct A {\nprivate:\n};\n',
      'struct A {\nprotected :\n};\n',
    ];
    const indented = lines.map((line) => line.replace(/^(?=[a-z])/gm, '\t  '));
    expect(sniffed([...lines, ...indented])).toEqual(all([...lines, ...indented], 'cpp'));
  });

  it('is C++ when std::, enum class or extern "C++" stands anywhere', () => {
    const texts = ['void f(int a, std::string b);\n', 'typedef enum  class E E;\n', '#define CXX extern "C++"\n'];
    expect(sniffed(texts)).toEqual(all(texts, 'cpp'));
  });

  it('is C where names that only C++ reserves are used as names', () => {
    const texts = [
      'struct class *cls;\nextern struct class block_class;\nint add(struct class *class, struct pid_namespace *namespace);\n',
      'struct s {\n\tstruct class *class;\n\tint namespace, template, using, public;\n\tunsigned int private : 1;\n};\n',
      // Wrapped lines and assignments that begin with such a name.
      'int f(int first, int\n\tclass, int\n\tnamespace);\nint g(int first, int\n\tnamespace, int\n\tclass);\n',
      'static inline void f(struct s *class, struct s *namespace)\n{\n\tclass->a = 1;\n\tclass = 0;\n\tnamespace->a = 1;\n\tnamespace[0].a = 1;\n\tnamespace = 0;\n}\n',
      'static inline void f(struct s *template, int using, int public)\n{\n\ttemplate->a = 1;\n\tusing = 0;\n\tpublic = 0;\n}\n',
      'static struct\n\tclass *cls;\nextern struct\n\tnamespace *ns;\n',
      '#define class_find(x) ((x)->class)\n#define CLASS struct class\nenum { class_a, namespace_a };\nclass_t c;\nnamespace_t n;\n',
    ];
    expect(sniffed(texts)).toEqual(all(texts, 'c'));
  });

  it('is C where only a comment or a string mentions a marker', () => {
    const words = 'class A; namespace n {} template <T> using N = int; public: std::string enum class @class A; NS_ENUM(';
    const texts = [
      `/*\n${words.replaceAll(' ', '\n')}\n${words}\n */\nint f(void);\n`,
      `// ${words}\nint f(void);\n`,
      `static const char *help = "${words} extern \\"C++\\"";\n`,
      `static const char *help = "one string on two lines \\\n${words}";\n`,
      `static const char *help =\n\t"a quote \\" and then"\n\t"${words}";\n`,
      `#define QUOTE '"'\n#define HELP "${words}"\n`,
      `#error a string that is not closed: "${words}\nint f(void);\n`,
    ];
    expect(sniffed(texts)).toEqual(all(texts, 'c'));
  });

  it('is found at once in a header that is one unclosed string of escaped quotes', () => {
    const texts = [1, 2, 3, 4].map((n) => `int a${n};\n"${'\\"'.repeat(40_000)}`);
    const start = performance.now();
    expect(sniffed(texts)).toEqual(all(texts, 'c'));
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it('is C when the header only opens extern "C" for C++', () => {
    const texts = ['#ifdef __cplusplus', '#if defined(__cplusplus)'].map(
      (condition) => `${condition}\nextern "C" {\n#endif\nint f(void);\n${condition}\n}\n#endif\n`,
    );
    expect(sniffed(texts)).toEqual(all(texts, 'c'));
  });

  it('does not depend on what stands between #ifdef __cplusplus and its #else or #endif', () => {
    const part = '#ifdef __cplusplus\nclass A;\nstd::string f();\n@class A;\n';
    const texts = [
      `${part}#endif\nint g(void);\n`,
      `${part}#else\ntypedef struct A A;\n#endif\nint g(void);\n`,
      `${part}#if defined(A) || defined(B)\nint a;\n#elif defined(C)\nclass C;\n#else\nclass D;\n#endif\nclass E;\n#endif\nint g(void);\n`,
      `#if defined(A)\n${part}#endif\n#endif\nint g(void);\n`,
      `  #  ifdef  __cplusplus /* C++ */\nclass A;\n  #  if B\nint b;\n  #  endif\nclass B;\n  #  endif\nint g(void);\n`,
      `${part}/*\n#endif\n*/\nclass B;\n#endif\nint g(void);\n`,
      part,
    ];
    expect(sniffed(texts)).toEqual(all(texts, 'c'));
  });

  it('does depend on everything else', () => {
    const rest: [string, string][] = [
      ['#ifdef __cplusplus\nextern "C" {\n#endif\nclass A;\n', 'cpp'],
      ['#ifdef __cplusplus\n#if A\n#endif\n#endif\nclass A;\n', 'cpp'],
      ['#ifdef __cplusplus\nextern "C" {\n#else\n@class A;\n#endif\n', 'objc'],
      ['#ifdef __cplusplus\nextern "C" {\n#elif defined(__OBJC__)\n@class A;\n#endif\n', 'objc'],
      ['#ifdef __cplusplus\nextern "C" {\n#endif\nint f(void);\n#ifdef __cplusplus\n}\n#endif\nclass A;\n', 'cpp'],
      ['  #  ifdef __cplusplus\nint a;\n  #  else\n@class A;\n  #  endif\n', 'objc'],
      ['  #  ifdef __cplusplus\nint a;\n  #  endif\nclass A;\n', 'cpp'],
      ['/*\n#ifdef __cplusplus\n*/\nclass A;\n', 'cpp'],
      ['#ifndef __cplusplus\n@class A;\n#endif\n', 'objc'],
      ['#ifdef __cplusplus_winrt\nclass A;\n#endif\n', 'cpp'],
      ['#ifdef DEBUG\nclass A;\n#endif\n', 'cpp'],
    ];
    expect(sniffed(rest.map(([text]) => text))).toEqual(Object.fromEntries(rest));
  });
});

describe('discover in a git work tree', () => {
  it('honours ignore rules of git, nested ones included', () => {
    const root = gitTree({
      '.gitignore': '*.log\n!keep.log\n',
      'a.log': '',
      'keep.log': '',
      'sub/.gitignore': 'gen/\n',
      'sub/gen/x.ts': '',
      'sub/y.ts': '',
    });
    expect(paths(root)).toEqual(['.gitignore', 'keep.log', 'sub/.gitignore', 'sub/y.ts']);
  });

  it('lists paths relative to a root that is a subdirectory of the repository', () => {
    const root = gitTree({ '.gitignore': '*.log\n', 'top.ts': '', 'pkg/a.ts': '', 'pkg/b.log': '', 'pkg/lib/c.ts': '' });
    expect(paths(join(root, 'pkg'))).toEqual(['a.ts', 'lib/c.ts']);
  });

  it('skips a nested repository', () => {
    const root = gitTree({ 'a.ts': '', 'vendor/nested/b.ts': '' });
    gitInit(join(root, 'vendor/nested'));
    expect(paths(root)).toEqual(['a.ts']);
  });

  it('names a listed path that may not be examined, however deep it lies', (ctx) => {
    needsPermissions(ctx);
    const root = gitTree({ 'a.ts': '', 'closed/b.ts': '', 'closed/deep/c.ts': '', 'dist/x.js': '' });
    execFileSync('git', ['add', '.'], { cwd: root });
    deny(join(root, 'closed'));
    deny(join(root, 'dist'));
    expect(discover(root, registry)).toEqual({
      source: 'git',
      files: [expect.objectContaining({ path: 'a.ts' })],
      unreadable: ['closed/b.ts', 'closed/deep/c.ts'],
    });
  });

  it('is not misled by repository variables set by a git hook', () => {
    const other = gitTree({ 'other.ts': '' });
    // keep.log is listed by git only, so its presence shows that git was asked about `root`.
    const root = gitTree({ '.gitignore': '*.log\n!keep.log\n', 'a.ts': '', 'b.log': '', 'keep.log': '' });
    vi.stubEnv('GIT_DIR', join(other, '.git'));
    vi.stubEnv('GIT_WORK_TREE', other);
    try {
      expect(paths(root)).toEqual(['.gitignore', 'a.ts', 'keep.log']);
    } finally {
      vi.stubEnv('GIT_DIR', undefined);
      vi.stubEnv('GIT_WORK_TREE', undefined);
    }
  });

  it('never runs a command configured by the repository', () => {
    const root = gitTree({ 'a.ts': '' });
    const marker = join(root, '.git', 'ran');
    const hook = join(root, '.git', 'fsmonitor.sh');
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(hook, 0o755);
    execFileSync('git', ['config', 'core.fsmonitor', hook], { cwd: root });
    expect(paths(root)).toEqual(['a.ts']);
    expect(existsSync(marker)).toBe(false);
  });
});

// The root has no .git of its own here, as a project inside a home-directory dotfiles repository.
describe('discover below the top of a git work tree', () => {
  const project = { 'proj/a.ts': '', 'proj/lib/b.py': '', 'proj/c.log': '' };

  it.each([
    ['its name', 'proj/\n'],
    ['everything', '*\n'],
    ['everything at the top', '/*\n!/kept/\n'],
  ])('walks a root that the repository ignores by %s', (_case, rules) => {
    const outer = gitTree({ '.gitignore': rules, ...project, 'proj/.gitignore': '*.log\n' });
    expect(paths(join(outer, 'proj'))).toEqual(['.gitignore', 'a.ts', 'lib/b.py']);
  });

  it('walks an ignored root several levels down', () => {
    const outer = gitTree({ '.gitignore': '/*\n', 'code/my proj/a.ts': '' });
    expect(paths(join(outer, 'code/my proj'))).toEqual(['a.ts']);
  });

  it('walks an ignored root given through a symbolic link', () => {
    const outer = gitTree({ '.gitignore': '*\n', 'proj/a.ts': '' });
    const link = join(tree(), 'link');
    symlinkSync(join(outer, 'proj'), link);
    expect(paths(link)).toEqual(['a.ts']);
  });

  it('asks git about its own repository despite the variables of a git hook', () => {
    const other = gitTree({ 'other.ts': '' });
    const outer = gitTree({ '.gitignore': '*\n', 'proj/a.ts': '' });
    vi.stubEnv('GIT_DIR', join(other, '.git'));
    vi.stubEnv('GIT_WORK_TREE', other);
    try {
      expect(paths(join(outer, 'proj'))).toEqual(['a.ts']);
    } finally {
      vi.stubEnv('GIT_DIR', undefined);
      vi.stubEnv('GIT_WORK_TREE', undefined);
    }
  });

  it('keeps git for an ignored directory that has a repository of its own', () => {
    // keep.log is listed by git only.
    const outer = gitTree({
      '.gitignore': '*\n',
      'proj/.gitignore': '*.log\n!keep.log\n',
      'proj/keep.log': '',
    });
    gitInit(join(outer, 'proj'));
    expect(paths(join(outer, 'proj'))).toEqual(['.gitignore', 'keep.log']);
  });

  // The walk would list these files: it supports neither a lone "*" nor .git/info/exclude.
  it('keeps git when the repository that ignores every file is the root itself', () => {
    const byIgnoreFile = gitTree({ '.gitignore': '*\n', 'a.ts': '' });
    const byExclude = gitTree({ 'a.ts': '' });
    write(byExclude, { '.git/info/exclude': '*\n' });
    for (const root of [byIgnoreFile, byExclude]) {
      expect(discover(root, registry)).toEqual({ source: 'git', files: [], unreadable: [] });
    }
  });

  it.each([
    ['the contents of the root', 'proj/*\n'],
    ['the contents of the root, anchored', '/proj/**\n'],
    ['every kind of file in the root', '*.ts\n*.py\n*.js\n*.log\n.gitignore\n'],
  ])('walks a root that is not ignored itself when git lists nothing in it: %s', (_case, rules) => {
    const outer = gitTree({ '.gitignore': rules, ...project, 'proj/.gitignore': '*.log\n', 'proj/dist/x.js': '' });
    expect(paths(join(outer, 'proj'))).toEqual(['.gitignore', 'a.ts', 'lib/b.py']);
  });

  it.each([
    ['the root', 'proj/\n'],
    ['the contents of the root', 'proj/*\n'],
  ])('blames nothing on git where the repository ignores %s: that is a choice', (_case, rules) => {
    const outer = gitTree({ '.gitignore': rules, 'proj/a.ts': '' });
    expect(discover(join(outer, 'proj'), registry)).toEqual({
      source: 'walk',
      files: [expect.objectContaining({ path: 'a.ts' })],
      unreadable: [],
    });
  });

  it('keeps git for a root where it lists at least one file', () => {
    const outer = gitTree({ '.gitignore': 'proj/*\n!proj/a.ts\n', ...project });
    expect(paths(join(outer, 'proj'))).toEqual(['a.ts']);
  });

  it('finds nothing in a root that holds no file outside the excluded directories', () => {
    const outer = gitTree({ '.gitignore': '*.js\n', 'built/dist/x.js': '', 'built/node_modules/y/z.js': '' });
    mkdirSync(join(outer, 'empty'));
    expect(paths(join(outer, 'built'))).toEqual([]);
    expect(paths(join(outer, 'empty'))).toEqual([]);
  });

  it('never runs a command configured by the enclosing repository', () => {
    const outer = gitTree({ '.gitignore': '*\n', 'proj/a.ts': '' });
    const marker = join(outer, '.git', 'ran');
    const hook = join(outer, '.git', 'fsmonitor.sh');
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(hook, 0o755);
    execFileSync('git', ['config', 'core.fsmonitor', hook], { cwd: outer });
    expect(paths(join(outer, 'proj'))).toEqual(['a.ts']);
    expect(existsSync(marker)).toBe(false);
  });
});

// A stand-in for git: the index states behind these listings cannot be made without staging files.
describe('discover on what git may list', () => {
  function withListing(root: string, listed: string[]): Discovery {
    // A walk would find this file: its absence shows that the listing above was used.
    write(root, { 'unlisted.ts': '' });
    const script = 'case " $* " in\n*" rev-parse "*) echo true ;;\n*) cat "$0.list" ;;\nesac\n';
    return withGit(script, { 'git.list': listed.map((p) => `${p}\0`).join('') }, () => discover(root, registry));
  }

  it('lists an unmerged path once', () => {
    const root = tree({ 'a.ts': '' });
    expect(pathsOf(withListing(root, ['a.ts', 'a.ts', 'a.ts']))).toEqual(['a.ts']);
  });

  it('skips a tracked file that no longer exists and does not call it unreadable', () => {
    const root = tree({ 'a.ts': '', 'was-dir': '' });
    const found = withListing(root, ['a.ts', 'gone.ts', 'gone/b.ts', 'was-dir/c.ts']);
    expect(pathsOf(found)).toEqual(['a.ts']);
    expect(found.unreadable).toEqual([]);
  });

  it('names a tracked file whose name is too long for the file system here', () => {
    const long = `${'n'.repeat(300)}.ts`;
    const found = withListing(tree({ 'a.ts': '' }), ['a.ts', long]);
    expect(pathsOf(found)).toEqual(['a.ts']);
    expect(found.unreadable).toEqual([long]);
  });

  it('excludes tracked files of excluded directories', () => {
    const root = tree({ 'a.ts': '', 'dist/x.js': '', 'sub/node_modules/y.js': '' });
    expect(pathsOf(withListing(root, ['a.ts', 'dist/x.js', 'sub/node_modules/y.js']))).toEqual(['a.ts']);
  });

  it('skips a tracked file whose directory has become a symbolic link', () => {
    const outside = tree({ 'b.ts': '' });
    const root = tree({ 'a.ts': '' });
    symlinkSync(outside, join(root, 'linked'));
    expect(pathsOf(withListing(root, ['a.ts', 'linked/b.ts']))).toEqual(['a.ts']);
  });
});

describe('discover when git fails in a project that has a .git', () => {
  /** git would bring keep.log back; the walk does not support negation. */
  const project = { '.gitignore': '*.log\n!keep.log\n', 'a.ts': '', 'keep.log': '' };
  /** What discover() returns when the walk stands in for a git that said `gitError`. */
  const walked = (gitError: string) => ({
    source: 'walk',
    gitError,
    files: [expect.objectContaining({ path: '.gitignore' }), expect.objectContaining({ path: 'a.ts' })],
    unreadable: [],
  });

  it('walks and passes on the first line of what git said', () => {
    const root = gitTree(project);
    const found = withEnv({ GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' }, () => discover(root, registry));
    expect(found).toEqual(walked(`detected dubious ownership in repository at '${realpathSync(root)}'`));
  });

  it('walks when git knows the repository but cannot list its files', () => {
    const root = gitTree(project);
    write(root, { '.git/index': 'garbage' });
    expect(discover(root, registry)).toEqual(walked(expect.stringMatching(/^(?!fatal: ).*index file/)));
  });

  it.each([
    ['is not there', {}],
    ['may not be executed', { git: '#!/bin/sh\n' }],
  ])('says that git is not installed when it %s', (_case, bin) => {
    const root = gitTree(project);
    expect(withEnv({ PATH: tree(bin) }, () => discover(root, registry))).toEqual(walked('git is not installed'));
  });

  it('walks when git cannot tell whether it ignores the root', () => {
    const outer = gitTree(Object.fromEntries(Object.entries(project).map(([path, text]) => [`proj/${path}`, text])));
    const script =
      'case " $* " in\n*" rev-parse "*) printf "true\\nproj/\\n" ;;\n' +
      '*" check-ignore "*) echo "fatal: not today" >&2; exit 128 ;;\n*) printf "keep.log\\0" ;;\nesac\n';
    expect(withGit(script, {}, () => discover(join(outer, 'proj'), registry))).toEqual(walked('not today'));
  });

  it('does not call git missing when it was killed', () => {
    const root = gitTree(project);
    const found = withGit("echo 'fatal: out of memory' >&2; kill -9 $$\n", {}, () => discover(root, registry));
    expect(found).toEqual(walked('out of memory'));
  });

  it.each([
    ['exit 3', 'git ended with status 3'],
    ['kill -9 $$', 'git was killed by SIGKILL'],
    ["printf '\\nfatal: after an empty line\\n' >&2; exit 128", 'after an empty line'],
  ])('always has something to say about git: %s', (script, gitError) => {
    const root = gitTree(project);
    expect(withGit(`${script}\n`, {}, () => discover(root, registry))).toEqual(walked(gitError));
  });

  it('looks for the .git in the directories above the root too, also behind a symbolic link', () => {
    const outer = gitTree(Object.fromEntries(Object.entries(project).map(([path, text]) => [`proj/${path}`, text])));
    const link = join(tree(), 'link');
    symlinkSync(join(outer, 'proj'), link);
    for (const root of [join(outer, 'proj'), link]) {
      const found = withEnv({ GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' }, () => discover(root, registry));
      expect(found).toEqual(walked(`detected dubious ownership in repository at '${realpathSync(outer)}'`));
    }
  });

  it('replaces control characters in what git said', () => {
    // git itself leaves a tab in its message.
    const root = tree({ ...project, '.git': 'gitdir: /no\twhere\n' });
    expect(discover(root, registry)).toEqual(walked('not a git repository: /no?where'));
    const script = "printf 'fatal: \\033[31mred\\033[0m \\177 \\302\\233 end\\n' >&2; exit 128\n";
    expect(withGit(script, {}, () => discover(root, registry))).toEqual(walked('?[31mred?[0m ? ? end'));
  });
});

describe('discover without git', () => {
  it('applies the supported subset of the root .gitignore', () => {
    const root = tree({
      '.gitignore': [
        '\uFEFF# comment',
        '',
        'secret.txt',
        'cache/',
        '*.log',
        '/only-root.md',
        'gen/**',
        'a/b.ts',
        'trailing.txt   ',
        'crlf.txt\r',
      ].join('\n'),
      'secret.txt': '',
      'deep/secret.txt': '',
      'cache/x.ts': '',
      'deep/cache/x.ts': '',
      'other/cache': '',
      'a.log': '',
      'deep/b.log': '',
      'logs.log/inner.ts': '',
      'only-root.md': '',
      'deep/only-root.md': '',
      'gen/x.ts': '',
      'gen/more/y.ts': '',
      'deep/gen/z.ts': '',
      'a/b.ts': '',
      'deep/a/b.ts': '',
      'trailing.txt': '',
      'crlf.txt': '',
      'kept.ts': '',
    });
    expect(paths(root)).toEqual([
      '.gitignore',
      'deep/a/b.ts',
      'deep/gen/z.ts',
      'deep/only-root.md',
      'kept.ts',
      'other/cache',
    ]);
  });

  it('ignores negations, unsupported patterns and nested .gitignore files', () => {
    const root = tree({
      '.gitignore': '*\n!a.ts\n**/b.ts\nc?.ts\n[d].ts\n*.py[cod]\n# e.ts\n',
      'a.ts': '',
      'b.ts': '',
      'c1.ts': '',
      'd.ts': '',
      'e.ts': '',
      'sub/.gitignore': 'f.ts\n',
      'sub/f.ts': '',
    });
    expect(paths(root)).toEqual(['.gitignore', 'a.ts', 'b.ts', 'c1.ts', 'd.ts', 'e.ts', 'sub/.gitignore', 'sub/f.ts']);
  });

  it('blames nothing on git where there is no .git, not even when git is not installed', () => {
    const root = tree({ 'a.ts': '' });
    const found = { source: 'walk', files: [expect.objectContaining({ path: 'a.ts' })], unreadable: [] };
    expect(discover(root, registry)).toEqual(found);
    expect(withEnv({ PATH: tree() }, () => discover(root, registry))).toEqual(found);
  });

  it('names what may not be looked at, directories with a "/" at the end, sorted', (ctx) => {
    needsPermissions(ctx);
    const root = tree({ 'a.ts': '', 'z/closed/b.ts': '', 'closed/c.ts': '', 'names/d.ts': '', 'names/deep/e.ts': '' });
    deny(join(root, 'z/closed'));
    deny(join(root, 'closed'));
    // The names in it may be listed, but nothing behind them may be examined.
    deny(join(root, 'names'), 0o444);
    expect(discover(root, registry)).toEqual({
      source: 'walk',
      files: [expect.objectContaining({ path: 'a.ts' })],
      unreadable: ['closed/', 'names/d.ts', 'names/deep/', 'z/closed/'],
    });
  });

  it('names everything in a root whose names may be listed but not examined', (ctx) => {
    needsPermissions(ctx);
    const root = tree({ '.gitignore': '*.ts\n', 'a.ts': '', 'lib/b.ts': '' });
    deny(root, 0o444);
    expect(discover(root, registry)).toEqual({ source: 'walk', files: [], unreadable: ['.gitignore', 'a.ts', 'lib/'] });
  });

  it('names a directory that lies too deep to be listed and goes on', () => {
    const root = tree({ 'a.ts': '' });
    const name = 'n'.repeat(200);
    const levels = 25; // More than any system allows in one path, but a shell gets there step by step.
    execFileSync('sh', ['-c', `cd "$1"; for i in $(seq ${levels}); do mkdir ${name}; cd ${name}; done; : > b.ts`, 'sh', root]);
    try {
      const found = discover(root, registry);
      expect(pathsOf(found)).toEqual(['a.ts']);
      expect(found.unreadable).toEqual([expect.stringMatching(/^(?:n{200}\/)+$/)]);
    } finally {
      execFileSync('rm', ['-rf', join(root, name)]); // The library of Node cannot remove it either.
    }
  });

  it('does not name a closed directory that is excluded or ignored anyway', (ctx) => {
    needsPermissions(ctx);
    const root = tree({ '.gitignore': 'cache/\n', 'cache/a.ts': '', 'pkg/node_modules/b.js': '' });
    deny(join(root, 'cache'));
    deny(join(root, 'pkg/node_modules'));
    expect(discover(root, registry).unreadable).toEqual([]);
  });

  it('passes on an error that the file system did not raise, and does not call the file unreadable', () => {
    const root = tree({ 'a.h': '' });
    const remembered = (): never => {
      throw new Error('a mistake of the caller');
    };
    expect(() => discover(root, registry, remembered)).toThrow('a mistake of the caller');
  });

  it('fails on a root that does not exist', () => {
    expect(() => discover(join(tree(), 'nope'), registry)).toThrow(/ENOENT/);
  });

  it('fails on a root that may not be listed', (ctx) => {
    needsPermissions(ctx);
    const root = tree({ 'a.ts': '' });
    deny(root);
    expect(() => discover(root, registry)).toThrow(/EACCES/);
  });
});
