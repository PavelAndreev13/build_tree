/** A stored index that cannot be used: damaged, or written by another version. And errors that must not cost the user the index. */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { type IndexReport, indexProject } from '../../src/core/indexer.ts';
import { acquireWriteLock } from '../../src/core/lock.ts';
import { EngineLoadError } from '../../src/core/types.ts';
import { PRODUCT } from '../../src/product.ts';
import { deny, needsPermissions, restorePermissions } from '../core/permissions.ts';
import { alterRows, DAMAGE, damageTree, trees } from './damage.ts';
import { createFakeExtractor, spyOn } from './fake-extractor.ts';
import { type Files, Project, stored } from './project.ts';

/** Real SQLite that gives up on a lock soon, and that can be given a limit in place of a full disk, or a file that breaks again and again. */
const limits = vi.hoisted(() => ({ maxPages: 0, brokenCommits: 0 }));
vi.mock('../../src/core/sqlite.ts', async (original) => {
  const sqlite = await original<typeof import('../../src/core/sqlite.ts')>();
  return {
    ...sqlite,
    DatabaseSync: class extends sqlite.DatabaseSync {
      constructor(path: string | URL | Buffer, options: object = {}) {
        super(path, { ...options, timeout: 20 });
        if (limits.maxPages) this.exec(`PRAGMA max_page_count = ${limits.maxPages}`);
      }

      override exec(sql: string): void {
        if (sql === 'COMMIT' && limits.brokenCommits > 0) {
          limits.brokenCommits--;
          throw Object.assign(new Error('database disk image is malformed'), { errcode: 11 });
        }
        super.exec(sql);
      }
    },
  };
});

const createExtractor = createFakeExtractor;
const BEFORE: Files = {
  'package.json': '{"name":"app","dependencies":{"zod":"*"}}\n',
  'src/a.ts': "import { b } from './b';\nexport class A extends Base {}\n",
  'src/b.ts': 'export const b = 1;\n',
  'src/base.ts': 'export class Base {}\n',
};
const AFTER: Files = { ...BEFORE, 'src/b.ts': "import { added } from './new';\nexport const b = 2;\n", 'src/new.ts': 'export const added = 1;\n' };

const everything = (project: Project) => ({ dump: project.dump(), facts: stored(project).facts });
const untimed = ({ ms: _, root: __, ...report }: IndexReport) => report;

/** An index of BEFORE and one file more, in a project whose files are those of AFTER by now. */
async function changedProject(): Promise<Project> {
  const project = new Project({ ...BEFORE, 'src/old.ts': 'export const old = 1;\n' });
  await indexProject(project.root, { createExtractor });
  project.edit('src/b.ts', AFTER['src/b.ts']!);
  project.write('src/new.ts', AFTER['src/new.ts']!);
  project.remove('src/old.ts');
  return project;
}

/** What a first run on the files of AFTER reports and stores. */
async function fresh(): Promise<{ report: ReturnType<typeof untimed>; index: ReturnType<typeof everything> }> {
  const project = new Project(AFTER);
  return { report: untimed(await indexProject(project.root, { createExtractor })), index: everything(project) };
}

describe('a damaged index', () => {
  it.each(Object.keys(DAMAGE).flatMap((left) => [false, true].map((full) => ({ left, full }))))(
    'of which is left $left is built again from nothing (full: $full)',
    async ({ left, full }) => {
      const expected = await fresh();
      const project = await changedProject();
      DAMAGE[left]!(project.dbPath);
      const report = await indexProject(project.root, { full, createExtractor });
      expect(untimed(report)).toEqual({ ...expected.report, rebuilt: 'damaged' });
      expect(everything(project)).toEqual(expected.index);

      const next = await indexProject(project.root, { createExtractor });
      expect(next.rebuilt).toBeUndefined();
      expect(next.files).toMatchObject({ extracted: 0, reused: 5 });
    },
  );

  it.each([
    ['garbage', 0xa5],
    ['zeros', 0],
  ])('is built again whichever table or index of it holds only %s', async (_what, value) => {
    const expected = await fresh();
    const names = trees((await changedProject()).dbPath);
    const noticed: string[] = [];
    for (const name of names) {
      const project = await changedProject();
      damageTree(project.dbPath, name, value);
      const report = await indexProject(project.root, { createExtractor });
      if (report.rebuilt) noticed.push(name);
      expect({ name, ...everything(project) }).toEqual({ name, ...expected.index });
    }
    // Without this the loop could have damaged nothing. A table that no run reads may stay damaged.
    expect(noticed).toEqual(expect.arrayContaining(['files', 'file_facts', 'nodes', 'leaf_edges', 'names_data']));
  });

  it.each([false, true])('is built again when only the end of a savepoint shows the damage (full: %s)', async (full) => {
    const project = new Project(BEFORE);
    await indexProject(project.root, { createExtractor });
    // One name more in a known file: SQLite keeps it back and reads the damaged table when it leaves the savepoint.
    const after = { ...BEFORE, 'src/b.ts': `${BEFORE['src/b.ts']}export class New {}\n` };
    project.edit('src/b.ts', after['src/b.ts']);
    damageTree(project.dbPath, 'names_idx', 0);
    expect(await indexProject(project.root, { full, createExtractor })).toMatchObject({ rebuilt: 'damaged', files: { extracted: 4 } });

    const expected = new Project(after);
    await indexProject(expected.root, { createExtractor });
    expect(everything(project)).toEqual(everything(expected));
  });

  it.each([
    ['facts that end in the middle', "UPDATE file_facts SET facts = substr(facts, 1, 40) WHERE path = 'src/a.ts'"],
    ['a number in place of facts', "UPDATE file_facts SET facts = 7 WHERE path = 'src/a.ts'"],
    ['facts under a path that is not in the project', "UPDATE file_facts SET path = 'src/' || char(1) WHERE path = 'src/a.ts'"],
    ['no facts of a file', "DELETE FROM file_facts WHERE path = 'src/a.ts'"],
  ])('is built again when SQLite can read it, but finds there %s', async (_what, sql) => {
    const expected = await fresh();
    const project = await changedProject();
    alterRows(project.dbPath, sql);
    const report = await indexProject(project.root, { createExtractor });
    expect(untimed(report)).toEqual({ ...expected.report, rebuilt: 'damaged' });
    expect(everything(project)).toEqual(expected.index);
  });

  it('is built again when the damage happens during the run and shows only in the last step', async () => {
    const expected = await fresh();
    const project = await changedProject();
    const spy = spyOn(createExtractor, () => {
      if (spy.calls.length === 1) breakNameIndex(project);
    });
    const report = await indexProject(project.root, { createExtractor: spy.factory });
    expect(untimed(report)).toEqual({ ...expected.report, rebuilt: 'damaged' });
    expect(everything(project)).toEqual(expected.index);
  });

  it('is built again only once in a run', async () => {
    const project = await changedProject();
    const spy = spyOn(createExtractor);
    // Not for ever: a run that goes on trying must come to an end, or this test would not.
    limits.brokenCommits = 50;
    try {
      await expect(indexProject(project.root, { createExtractor: spy.factory })).rejects.toThrow(/malformed/);
    } finally {
      limits.brokenCommits = 0;
    }
    // The two changed files, then all five.
    expect(spy.calls).toHaveLength(7);

    await indexProject(project.root, { createExtractor });
    expect(everything(project)).toEqual((await fresh()).index);
  });

  it('is replaced together with its log, while the lock is held and the other files of the directory stay', async () => {
    const project = await changedProject();
    const own = `${PRODUCT.dir}/.gitignore`;
    project.write(own, '# mine\n');
    for (const suffix of ['', '-wal', '-shm']) writeFileSync(project.dbPath + suffix, 'garbage '.repeat(5_000));
    const locks: unknown[] = [];
    const spy = spyOn(createExtractor, () => locks.push(acquireWriteLock(project.stateDir)));
    expect(await indexProject(project.root, { createExtractor: spy.factory })).toMatchObject({ rebuilt: 'damaged' });
    expect(locks).toEqual([null, null, null, null, null]);
    expect(readFileSync(project.path(own), 'utf8')).toBe('# mine\n');
    expect(everything(project)).toEqual((await fresh()).index);
  });

  it('is replaced together with a log that nothing can write to', async (ctx) => {
    needsPermissions(ctx);
    const project = await changedProject();
    writeFileSync(project.dbPath, 'garbage '.repeat(5_000));
    for (const suffix of ['-wal', '-shm']) writeFileSync(project.dbPath + suffix, '', { mode: 0o444 });
    expect(await indexProject(project.root, { createExtractor })).toMatchObject({ rebuilt: 'damaged' });
    expect(everything(project)).toEqual((await fresh()).index);
  });

  /** Take away the rows that SQLite's index of the names consists of: it notices when it writes to the index. */
  function breakNameIndex(project: Project): void {
    const db = new DatabaseSync(project.dbPath, { defensive: false });
    db.exec('DELETE FROM names_data');
    db.close();
  }
});

const OTHER_VERSION = "UPDATE meta SET value = 'other' WHERE key = 'schema_version'";

describe('an index of another schema version', () => {
  it.each([
    ['has another number', OTHER_VERSION],
    ['has no number', 'DROP TABLE meta'],
  ])('is built again when it %s', async (_case, change) => {
    const expected = await fresh();
    const project = await changedProject();
    alterRows(project.dbPath, change);
    const report = await indexProject(project.root, { createExtractor });
    expect(untimed(report)).toEqual({ ...expected.report, rebuilt: 'other-version' });
    expect(everything(project)).toEqual(expected.index);
    expect((await indexProject(project.root, { createExtractor })).rebuilt).toBeUndefined();
  });
});

describe('an index that must be built again while the engine cannot be loaded', () => {
  /** Extracts `working` files, then finds that it cannot load the language of the next one. */
  const failingAfter = (working: number) => {
    const spy = spyOn(createExtractor, () => {
      if (spy.calls.length > working) throw new EngineLoadError('cannot load the parser');
    });
    return spy.factory;
  };

  it.each<{ index: string; spoil: (file: string) => void; working: number; rebuilt: IndexReport['rebuilt'] }>([
    { index: 'one of another version', spoil: (file) => alterRows(file, OTHER_VERSION), working: 0, rebuilt: 'other-version' },
    { index: 'a damaged one', spoil: DAMAGE['only garbage']!, working: 0, rebuilt: 'damaged' },
    // The two changed files are extracted, then the damage shows, and then all files are.
    { index: 'one whose damage shows when it is written', spoil: (file) => damageTree(file, 'names_data'), working: 2, rebuilt: 'damaged' },
  ])('stays as it is until a run can replace it: $index', async ({ spoil, working, rebuilt }) => {
    const project = await changedProject();
    spoil(project.dbPath);
    const bytes = readFileSync(project.dbPath);
    for (const full of [false, true]) {
      await expect(indexProject(project.root, { full, createExtractor: failingAfter(full ? 0 : working) })).rejects.toThrow(EngineLoadError);
      expect(readFileSync(project.dbPath).equals(bytes)).toBe(true);
    }

    const expected = await fresh();
    const report = await indexProject(project.root, { createExtractor });
    expect(untimed(report)).toEqual({ ...expected.report, rebuilt });
    expect(everything(project)).toEqual(expected.index);
  });
});

describe('a first run', () => {
  it('has nothing to build again, not even where an empty file lies', async () => {
    const project = new Project(BEFORE);
    expect((await indexProject(project.root, { createExtractor })).rebuilt).toBeUndefined();
    const blank = new Project({ ...BEFORE, [`${PRODUCT.dir}/${PRODUCT.dbFile}`]: '' });
    expect((await indexProject(blank.root, { createExtractor })).rebuilt).toBeUndefined();
  });
});

describe('an error that says nothing about the content of the index', () => {
  /** The run must fail with `message` and leave the files as they are; without the obstacle the next run succeeds. */
  async function expectKept(project: Project, message: RegExp, obstacle: () => (() => void)): Promise<void> {
    const bytes = readFileSync(project.dbPath);
    const files = readdirSync(project.stateDir);
    const remove = obstacle();
    try {
      await expect(indexProject(project.root, { createExtractor })).rejects.toThrow(message);
    } finally {
      remove();
    }
    expect(readFileSync(project.dbPath).equals(bytes)).toBe(true);
    expect(readdirSync(project.stateDir)).toEqual(files);
    const report = await indexProject(project.root, { createExtractor });
    expect(report.rebuilt).toBeUndefined();
    expect(report.files).toMatchObject({ extracted: 2, reused: 3, removed: 1 });
  }

  it('is passed on when the file is read-only', async (ctx) => {
    needsPermissions(ctx);
    const project = await changedProject();
    await expectKept(project, /readonly database/, () => {
      deny(project.dbPath, 0o444);
      return restorePermissions;
    });
  });

  it('is passed on when the file may not be opened', async (ctx) => {
    needsPermissions(ctx);
    const project = await changedProject();
    await expectKept(project, /unable to open/, () => {
      deny(project.dbPath);
      return restorePermissions;
    });
  });

  it('is passed on when a directory lies in place of the file', async () => {
    const project = await changedProject();
    rmSync(project.dbPath);
    mkdirSync(project.dbPath);
    writeFileSync(`${project.dbPath}/keep`, '');
    await expect(indexProject(project.root, { createExtractor })).rejects.toThrow(/unable to open/);
    expect(readdirSync(project.dbPath)).toEqual(['keep']);
  });

  it('is passed on when another program holds the database', async () => {
    const project = await changedProject();
    await expectKept(project, /locked/, () => {
      const other = new DatabaseSync(project.dbPath);
      other.exec('BEGIN IMMEDIATE');
      return () => other.close();
    });
  });

  it('is passed on when the disk is full', async () => {
    const project = await changedProject();
    const many = Array.from({ length: 500 }, (_, i) => `export const name${i} = 1;\n`).join('');
    project.write('src/new.ts', many);
    await expectKept(project, /full/, () => {
      // Less than the file has: SQLite takes the present size for the limit.
      limits.maxPages = 1;
      return () => void (limits.maxPages = 0);
    });
  });
});
