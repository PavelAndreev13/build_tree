/** What a run says: the fields of the report and, word for word, the text. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, truncateSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { type IndexReport, indexProject, MAX_FILE_BYTES } from '../../src/core/indexer.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { deny, needsPermissions } from '../core/permissions.ts';
import { packageRoot } from '../extract/package-root.ts';
import { cli } from './command.ts';
import { createFakeExtractor, type ExtractorFactory } from './fake-extractor.ts';
import { type Files, Project } from './project.ts';

// Which languages are parsed changes with the project: here it is TypeScript and Python, not Go and Rust.
const languages = vi.hoisted(() => ({ root: '' }));
vi.mock('../../src/core/paths.ts', () => ({
  get PACKAGE_ROOT() {
    return languages.root;
  },
}));

beforeAll(() => {
  const shipped = loadLanguages(fileURLToPath(new URL('../../', import.meta.url))).languages;
  const language = (id: string, structure?: string) => ({
    [id]: { grammar: 'none', spec: shipped.get(id)!, ...(structure === undefined ? {} : { structure }) },
  });
  languages.root = packageRoot({ ...language('typescript', ''), ...language('python', ''), ...language('go'), ...language('rust') });
  // git reads the configuration of the user, and speaks the language of the user.
  for (const [name, value] of Object.entries({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', LC_ALL: 'C' })) vi.stubEnv(name, value);
  return () => vi.unstubAllEnvs();
});

/** The fake engine; it does not read a source that starts with the note it is to give. */
const createExtractor: ExtractorFactory = async (registry) => {
  const inner = await createFakeExtractor(registry);
  return {
    ...inner,
    async extract(lang, source) {
      const note = /^(binary|too-large)\b/.exec(source)?.[1];
      if (source.startsWith('throw')) throw new Error('engine failure');
      return { ...(await inner.extract(lang, source)), ...(note === undefined ? {} : { note }) };
    },
  };
};

const report = (project: Project): Promise<IndexReport> => indexProject(project.root, { createExtractor });

/** The lines of the text without the last one, whose numbers change, and without the end of the text. */
async function text(project: Project, ...options: string[]): Promise<string[]> {
  const { code, out, err } = await cli(['index', project.root, ...options], createExtractor);
  expect({ code, err }).toEqual({ code: 0, err: '' });
  const lines = out.split('\n');
  expect(lines.splice(-2)).toEqual([
    expect.stringMatching(/^Time: {5}\d+ ms \(discover \d+, read and extract \d+, link \d+, write \d+\)$/),
    '',
  ]);
  return lines;
}

/** The lines that start with `label`, and those below them that belong to it. */
function section(lines: string[], label: string): string[] {
  const start = lines.findIndex((line) => line.startsWith(`${label}:`));
  const length = lines.slice(start + 1).findIndex((line) => !line.startsWith(' '));
  return lines.slice(start, length < 0 ? undefined : start + 1 + length);
}

const git = (project: Project): void => void execFileSync('git', ['init', '-q'], { cwd: project.root });

/** Something of everything: 11 files that are nodes, one that may not be read and a directory that may not be listed. */
const MIXED: Files = {
  'package.json': '{"name":"app"}\n',
  'src/a.ts': "import { b } from './b';\nimport { z } from 'zod';\nimport { x } from './gone';\nimport { m } from 'app';\nexport class A {}\n",
  'src/b.ts': 'export const b = 1;\n???\n',
  'src/big.ts': '',
  'src/image.ts': 'binary\n',
  'src/closed.ts': 'export const closed = 1;\n',
  'src/long.ts': 'too-large\n',
  'tools/m.py': 'import os\n',
  'tools/x.rs': '',
  'tools/y.rs': '',
  'tools/z.rs': '',
  'x.go': '',
  'y.go': '',
  'secret/s.ts': '',
};

function mixedProject(): Project {
  const project = new Project(MIXED);
  truncateSync(project.path('src/big.ts'), MAX_FILE_BYTES + 1);
  deny(project.path('src/closed.ts'));
  deny(project.path('secret'));
  return project;
}

describe('the report', () => {
  it('names the files that were not read or not parsed, the languages that are only nodes, and where imports lead', async (ctx) => {
    needsPermissions(ctx);
    const project = mixedProject();
    const first = await report(project);
    expect(first).toMatchObject({
      files: {
        total: 12, extracted: 11, tooLarge: 1, source: 'walk',
        byLanguage: { '': 1, go: 2, python: 1, rust: 3, typescript: 5 },
        treeOnly: ['go', 'rust'],
      },
      skipped: { binary: ['src/image.ts'], tooLarge: ['src/big.ts', 'src/long.ts'], unreadable: ['secret/', 'src/closed.ts'] },
      imports: { resolved: 4, internal: 2, external: 2, unresolved: 1, resolvedShare: 4 / 5 },
    });
    expect(first.rebuilt).toBeUndefined();
    expect(first.files.gitError).toBeUndefined();
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);

    // They are those of the whole index, not only those that this run came across.
    const second = await report(project);
    expect(second.files).toMatchObject({ extracted: 0, reused: 11, tooLarge: 1, treeOnly: first.files.treeOnly });
    expect(second.skipped).toEqual(first.skipped);
  });

  it('sorts the paths as strings, not as the bytes that the database goes by', async () => {
    const paths = ['\u{1F600}.ts', '\uFF5E.ts'];
    const { skipped } = await report(new Project(Object.fromEntries(paths.map((path) => [path, 'binary\n']))));
    expect(skipped.binary).toEqual(paths.toSorted());
  });
});

describe('the text', () => {
  it('has a line for everything there is to say', async (ctx) => {
    needsPermissions(ctx);
    const project = mixedProject();
    expect(await text(project)).toEqual([
      `Indexed ${project.root}`,
      'Files:    12, listed by walking the folder',
      '          parsed: typescript 5, python 1',
      '          tree only: rust 3, go 2, (no language) 1',
      '          11 extracted, 0 reused, 0 removed',
      '          skipped: 1 binary, 2 too large',
      'Nodes:    20 (file 12, dir 2, external 2, member 1, module 1, repo 1, type 1)',
      'Edges:    5 (imports 5)',
      'Imports:  2 in the project, 2 external, 1 not found',
      'Errors:   1 file with parse errors, 2 unreadable',
      '          src/b.ts: 1',
      '          secret/: unreadable',
      '          src/closed.ts: unreadable',
    ]);
    project.remove('x.go');
    expect(section(await text(project), 'Files')).toContain('          0 extracted, 10 reused, 1 removed');
  });

  it('leaves out what there is nothing of', async () => {
    const project = new Project();
    expect(await text(project)).toEqual([
      `Indexed ${project.root}`,
      'Files:    0, listed by walking the folder',
      '          0 extracted, 0 reused, 0 removed',
      'Nodes:    1 (repo 1)',
      'Edges:    0',
      'Imports:  0 in the project, 0 external, 0 not found',
      'Errors:   0 files with parse errors',
    ]);
  });

  it.each<[string, Files, string[]]>([
    ['every file is parsed', { 'a.ts': '', 'b.py': '', 'c.py': '' }, ['parsed: python 2, typescript 1']],
    ['no file is parsed', { 'a.go': '', 'b.go': '', 'notes.txt': '' }, ['tree only: go 2, (no language) 1']],
    ['no file has a language', { 'notes.txt': '' }, ['tree only: (no language) 1']],
    ['most files have no language', { 'a.go': '', 'notes.txt': '', README: '' }, ['tree only: (no language) 2, go 1']],
  ])('lists the languages when %s', async (_case, files, expected) => {
    const total = Object.keys(files).length;
    expect(section(await text(new Project(files)), 'Files')).toEqual([
      `Files:    ${total}, listed by walking the folder`,
      ...expected.map((line) => `          ${line}`),
      `          ${total} extracted, 0 reused, 0 removed`,
    ]);
  });

  it.each<[string, Files]>([
    ['1 binary', { 'a.ts': 'binary\n' }],
    ['2 too large', { 'a.ts': 'too-large\n', 'b.ts': 'too-large\n' }],
  ])('names what was skipped: %s', async (skipped, files) => {
    expect(section(await text(new Project(files)), 'Files').at(-1)).toBe(`          skipped: ${skipped}`);
  });

  it('says who listed the files and what git said when it failed', async () => {
    const project = new Project({ 'a.ts': '' });
    git(project);
    expect((await text(project))[1]).toBe('Files:    1, listed by git');
    expect((await report(project)).files).toMatchObject({ source: 'git' });

    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1');
    try {
      const gitError = `detected dubious ownership in repository at '${project.root}'`;
      expect((await text(project))[1]).toBe(`Files:    1, listed by walking the folder because git failed: ${gitError}`);
      expect((await report(project)).files).toMatchObject({ source: 'walk', gitError });
    } finally {
      vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', undefined);
    }
  });

  it('says why the stored index was not used', async () => {
    const project = new Project({ 'a.ts': '' });
    mkdirSync(project.stateDir);
    writeFileSync(project.dbPath, 'garbage '.repeat(1_000));
    expect((await text(project)).slice(0, 3)).toEqual([
      `Indexed ${project.root}`,
      'Rebuilt:  the stored index was damaged',
      'Files:    1, listed by walking the folder',
    ]);
    const db = new DatabaseSync(project.dbPath);
    db.exec('DROP TABLE meta');
    db.close();
    expect((await text(project))[1]).toBe('Rebuilt:  the stored index was written by another version');
    expect(section(await text(project), 'Rebuilt')).toEqual([]);
  });
});

describe('the errors in the text', () => {
  const broken = (count: number): Files => Object.fromEntries(Array.from({ length: count }, (_, i) => [`e${i + 10}.ts`, '???\n???\n']));
  const closed = (count: number): string[] => Array.from({ length: count }, (_, i) => `u${i + 10}.ts`);

  /** The lines about errors of a project with `errors` broken files and `unreadable` ones that may not be read. */
  async function errors(errorCount: number, unreadableCount: number): Promise<string[]> {
    const project = new Project({ ...broken(errorCount), ...Object.fromEntries(closed(unreadableCount).map((path) => [path, ''])) });
    for (const path of closed(unreadableCount)) deny(project.path(path));
    return section(await text(project), 'Errors');
  }
  const named = (errorCount: number, unreadableCount: number): string[] => [
    ...Object.keys(broken(errorCount)).map((path) => `          ${path}: 2`),
    ...closed(unreadableCount).map((path) => `          ${path}: unreadable`),
  ];

  it('are counted in the singular and in the plural, and the unreadable files only when there are any', async (ctx) => {
    needsPermissions(ctx);
    expect(await errors(1, 0)).toEqual(['Errors:   1 file with parse errors', ...named(1, 0)]);
    expect(await errors(2, 0)).toEqual(['Errors:   2 files with parse errors', ...named(2, 0)]);
    expect(await errors(0, 1)).toEqual(['Errors:   0 files with parse errors, 1 unreadable', ...named(0, 1)]);
  });

  it('are named up to ten together, those with parse errors first', async (ctx) => {
    needsPermissions(ctx);
    expect(await errors(7, 3)).toEqual(['Errors:   7 files with parse errors, 3 unreadable', ...named(7, 3)]);
    expect(await errors(8, 5)).toEqual(['Errors:   8 files with parse errors, 5 unreadable', ...named(8, 2), '          and 3 more']);
    expect(await errors(11, 1)).toEqual(['Errors:   11 files with parse errors, 1 unreadable', ...named(10, 0), '          and 2 more']);
  });

  it('are named with the reason, by addresses that no path can break out of', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project({ 'a b/с\nd.ts': '???\n', 'throws.ts': 'throw\n', 'my secret/s.ts': '', 'z\u001b[2J.ts': '' });
    deny(project.path('my secret'));
    deny(project.path('z\u001b[2J.ts'));
    expect(section(await text(project), 'Errors')).toEqual([
      'Errors:   2 files with parse errors, 2 unreadable',
      '          a%20b/с%0Ad.ts: 1',
      '          throws.ts: extract-failed',
      '          my%20secret/: unreadable',
      '          z%1B%5B2J.ts: unreadable',
    ]);
  });
});
