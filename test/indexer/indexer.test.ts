import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { EngineNotConfiguredError, IndexLockedError, indexProject, MAX_FILE_BYTES, readDump } from '../../src/core/indexer.ts';
import { acquireWriteLock } from '../../src/core/lock.ts';
import { openStore, SchemaVersionError } from '../../src/core/store/store.ts';
import { FACTS_VERSION } from '../../src/core/types.ts';
import { PRODUCT } from '../../src/product.ts';
import { deny, needsPermissions, restorePermissions } from '../core/permissions.ts';
import { createFakeExtractor, type ExtractorFactory, spyOn } from './fake-extractor.ts';
import { addresses, arrows, Project, stored } from './project.ts';

const createExtractor = createFakeExtractor;
const TWO_FILES = {
  'src/a.ts': "import { b } from './b';\nexport const a = 1;\n",
  'src/b.ts': 'export const b = 1;\n',
};

/** The fake engine under another version string. */
const versioned = (version: string): ExtractorFactory => async (registry) => ({
  ...(await createFakeExtractor(registry)),
  version: () => version,
});

/** The fake engine, with `note` in the facts of a source that contains "boom". */
const noting = (note: string, errors: number): ExtractorFactory => async (registry) => {
  const inner = await createFakeExtractor(registry);
  return {
    ...inner,
    async extract(lang, source) {
      const facts = await inner.extract(lang, source);
      return source.includes('boom') ? { ...facts, errors, note, defs: [] } : facts;
    },
  };
};

/** The fake engine, throwing for a source that contains "boom". */
const throwing = spyOn(createFakeExtractor, (source) => {
  if (source.includes('boom')) throw new Error('engine failure');
}).factory;

describe('a run', () => {
  it('stores a row and the facts of every file, also of no language', async () => {
    const project = new Project({ ...TWO_FILES, 'notes.txt': 'one\ntwo\n' });
    await indexProject(project.root, { createExtractor });
    const { rows, facts } = stored(project);
    expect([...rows.keys()]).toEqual(['notes.txt', 'src/a.ts', 'src/b.ts']);
    expect(rows.get('src/b.ts')).toMatchObject({
      hash: createHash('sha256').update(TWO_FILES['src/b.ts']).digest('hex'),
      lang: 'typescript',
      ver: 'fake-typescript',
    });
    expect(rows.get('notes.txt')).toMatchObject({ lang: '', ver: '' });
    expect(facts.get('notes.txt')).toMatchObject({ lang: '', loc: 2, defs: [] });
  });

  it('hashes the bytes, not the decoded text', async () => {
    const project = new Project();
    const bytes = Buffer.from([0x61, 0xff, 0xfe, 0x0a]);
    writeFileSync(project.path('latin.txt'), bytes);
    await indexProject(project.root, { createExtractor });
    expect(stored(project).rows.get('latin.txt')!.hash).toBe(createHash('sha256').update(bytes).digest('hex'));
  });

  it('reads manifests and links across modules', async () => {
    const project = new Project({
      'package.json': '{"name":"root","workspaces":["packages/*"]}',
      'packages/core/package.json': '{"name":"@x/core"}',
      'packages/core/src/index.ts': 'export const core = 1;\n',
      'packages/app/package.json': '{"name":"@x/app","dependencies":{"@x/core":"*"}}',
      'packages/app/main.ts': "import { core } from '@x/core';\nimport { z } from 'zod';\n",
    });
    const report = await indexProject(project.root, { createExtractor });
    const dump = project.dump();
    expect(arrows(dump, 'depends')).toEqual(['@@x/app -> @@x/core']);
    // The bare name of a package of the workspace leads to its entry file, and the imported name is looked up there.
    expect(arrows(dump)).toEqual(['packages/app/main.ts -> @zod', 'packages/app/main.ts -> packages/core/src/index.ts::core']);
    expect(report.nodes).toMatchObject({ module: 3, external: 1 });
  });

  it('indexes an empty project', async () => {
    const project = new Project();
    const report = await indexProject(project.root, { createExtractor });
    expect(addresses(project.dump())).toEqual(['.']);
    expect(report.files.total).toBe(0);
    expect(report.imports).toEqual({ resolved: 0, internal: 0, external: 0, unresolved: 0, resolvedShare: null });
  });

  it('indexes a path with a space, Cyrillic letters and a leading "@"', async () => {
    const project = new Project(
      {
        '@types/мод уль.ts': 'export const b = 1;\n',
        'main.ts': "import { b } from './@types/мод уль';\n",
      },
      '@мо дуль',
    );
    await indexProject(project.root, { createExtractor });
    const dump = project.dump();
    // Without a manifest the directory stands in for a module, too.
    expect(addresses(dump)).toEqual(['%40types', '%40types/мод%20уль.ts', '%40types/мод%20уль.ts::b', '.', '@@types', 'main.ts']);
    expect(arrows(dump)).toEqual(['main.ts -> %40types/мод%20уль.ts::b']);
    expect((await indexProject(project.root, { createExtractor })).files).toMatchObject({ extracted: 0, reused: 2 });
  });
});

describe('reuse', () => {
  it('extracts nothing and writes nothing when the tree is unchanged', async () => {
    const project = new Project({ ...TWO_FILES, 'notes.txt': 'x\n' });
    await indexProject(project.root, { createExtractor });
    const other = new DatabaseSync(project.dbPath);
    try {
      const version = () => other.prepare('PRAGMA data_version').get()!['data_version'];
      const before = version();
      const spy = spyOn(createExtractor);
      const report = await indexProject(project.root, { createExtractor: spy.factory });
      expect(spy.calls).toEqual([]);
      expect(report.files).toMatchObject({ total: 3, extracted: 0, reused: 3 });
      expect(version()).toBe(before);

      project.edit('src/b.ts', 'export const b = 22;\n');
      await indexProject(project.root, { createExtractor });
      expect(version()).not.toBe(before);
    } finally {
      other.close();
    }
  });

  it('records the new time of a file whose content did not change', async () => {
    const project = new Project(TWO_FILES);
    await indexProject(project.root, { createExtractor });
    const before = stored(project).rows.get('src/b.ts')!;
    project.touch('src/b.ts');
    await indexProject(project.root, { createExtractor });
    const after = stored(project).rows.get('src/b.ts')!;
    expect(after.mtimeNs).toBeGreaterThan(before.mtimeNs);
    expect(after).toEqual({ ...before, mtimeNs: after.mtimeNs });
  });

  it('extracts again when the version of the extractor changes', async () => {
    const project = new Project(TWO_FILES);
    await indexProject(project.root, { createExtractor: versioned('1') });
    const spy = spyOn(versioned('2'));
    await indexProject(project.root, { createExtractor: spy.factory });
    expect(spy.calls).toHaveLength(2);
    expect(stored(project).rows.get('src/a.ts')!.ver).toBe('2');
  });

  it('is no part of a full run, which replaces stored facts whatever they are', async () => {
    const project = new Project(TWO_FILES);
    await indexProject(project.root, { createExtractor });
    const expected = stored(project).facts;
    const db = new DatabaseSync(project.dbPath);
    db.exec("UPDATE file_facts SET facts = 'garbage'");
    db.close();
    expect((await indexProject(project.root, { full: true, createExtractor })).files).toMatchObject({ extracted: 2, reused: 0 });
    expect(stored(project).facts).toEqual(expected);
  });

  it('extracts everything again when the shape of the facts changes', async () => {
    const project = new Project({ 'notes.txt': 'x\n' });
    await indexProject(project.root, { createExtractor });
    const store = openStore(project.dbPath);
    store.setMeta('facts_version', String(FACTS_VERSION - 1));
    store.close();
    expect((await indexProject(project.root, { createExtractor })).files.extracted).toBe(1);
    expect((await indexProject(project.root, { createExtractor })).files.extracted).toBe(0);
  });

  describe.each([
    ['extract-failed', throwing],
    ['parse-failed', noting('parse-failed', 1)],
  ])('of a file noted as %s', (note, failing) => {
    const FILES = { ...TWO_FILES, 'src/bad.ts': 'export const boom = 1;\n' };

    it.each<[string, (project: Project) => void]>([
      ['is unchanged', () => {}],
      ['has only a new time', (project) => project.touch('src/bad.ts')],
    ])('does not happen: the next run extracts it again although it %s', async (_case, change) => {
      const project = new Project(FILES);
      await indexProject(project.root, { createExtractor: failing });
      expect(stored(project).facts.get('src/bad.ts')).toMatchObject({ note });

      change(project);
      const spy = spyOn(createExtractor);
      const report = await indexProject(project.root, { createExtractor: spy.factory });
      expect(spy.calls).toEqual([{ lang: 'typescript', source: FILES['src/bad.ts'] }]);
      expect(report).toMatchObject({ files: { total: 3, extracted: 1, reused: 2 }, parseErrors: [] });
      expect(stored(project).facts.get('src/bad.ts')).not.toHaveProperty('note');
      expect(addresses(project.dump())).toContain('src/bad.ts::boom');
      expect((await indexProject(project.root, { createExtractor })).files.extracted).toBe(0);
    });

    it('is tried in every run for as long as it fails', async () => {
      const project = new Project(FILES);
      const first = await indexProject(project.root, { createExtractor: failing });
      expect(first.parseErrors).toEqual([{ path: 'src/bad.ts', errors: 1, note }]);
      for (let run = 0; run < 2; run++) {
        const report = await indexProject(project.root, { createExtractor: failing });
        expect(report).toMatchObject({ files: { extracted: 1, reused: 2 }, parseErrors: first.parseErrors });
      }
    });
  });

  it('does not happen for a file of no language either when the engine failed on it', async () => {
    const project = new Project({ 'notes.txt': 'boom\n' });
    for (let run = 0; run < 2; run++) {
      expect(await indexProject(project.root, { createExtractor: throwing })).toMatchObject({ files: { extracted: 1, reused: 0 } });
    }
  });

  it('includes a file with syntax errors and files that were not parsed for a reason of their own', async () => {
    const project = new Project({ 'broken.ts': 'export const a = 1;\n???\n', 'boom.ts': 'boom\n' });
    for (const note of ['binary', 'too-large']) {
      const extracting = noting(note, 0);
      await indexProject(project.root, { full: true, createExtractor: extracting });
      const spy = spyOn(extracting);
      const report = await indexProject(project.root, { createExtractor: spy.factory });
      expect(spy.calls).toEqual([]);
      expect(report.parseErrors).toEqual([{ path: 'broken.ts', errors: 1 }]);
    }
  });
});

describe('files that are not extracted', () => {
  it('writes the facts of a file over the size limit without reading it', async () => {
    const project = new Project(TWO_FILES);
    project.write('src/big.ts', '');
    truncateSync(project.path('src/big.ts'), MAX_FILE_BYTES + 1);
    const spy = spyOn(createExtractor);
    const report = await indexProject(project.root, { createExtractor: spy.factory });
    expect(spy.calls).toHaveLength(2);
    expect(report.files).toMatchObject({ total: 3, extracted: 2, reused: 0, tooLarge: 1 });
    const { rows, facts } = stored(project);
    expect(rows.get('src/big.ts')).toMatchObject({ hash: '', size: MAX_FILE_BYTES + 1, ver: 'fake-typescript' });
    expect(facts.get('src/big.ts')).toEqual({
      v: FACTS_VERSION, lang: 'typescript', loc: 0, errors: 0, note: 'too-large', defs: [], imports: [], exports: [], refs: [],
    });

    project.edit('src/big.ts', 'export const small = 1;\n');
    await indexProject(project.root, { createExtractor });
    expect(addresses(project.dump())).toContain('src/big.ts::small');
  });

  it('extracts a file of exactly the size limit', async () => {
    const project = new Project({ 'a.txt': 'x'.repeat(MAX_FILE_BYTES) });
    expect((await indexProject(project.root, { createExtractor })).files).toMatchObject({ extracted: 1, tooLarge: 0 });
  });

  it('keeps going when the extractor throws for one file', async () => {
    const project = new Project({ ...TWO_FILES, 'src/bad.ts': 'export const boom = 1;\n' });
    const report = await indexProject(project.root, { createExtractor: throwing });
    expect(stored(project).facts.get('src/bad.ts')).toMatchObject({
      v: FACTS_VERSION, lang: 'typescript', errors: 1, note: 'extract-failed', defs: [],
    });
    expect(report.parseErrors).toEqual([{ path: 'src/bad.ts', errors: 1, note: 'extract-failed' }]);
    const dump = project.dump();
    expect(addresses(dump)).toContain('src/bad.ts');
    expect(arrows(dump)).toEqual(['src/a.ts -> src/b.ts::b']);
  });

  it('treats a file that vanishes before it is read as absent', async () => {
    const project = new Project(TWO_FILES);
    await indexProject(project.root, { createExtractor });
    project.edit('src/a.ts', `${TWO_FILES['src/a.ts']}// vanish\n`);
    project.edit('src/b.ts', 'export const b = 22;\n');
    const spy = spyOn(createExtractor, (source) => {
      if (source.includes('vanish')) project.remove('src/b.ts');
    });
    const report = await indexProject(project.root, { createExtractor: spy.factory });
    expect(report.files).toMatchObject({ total: 1, removed: 1 });
    expect(report).toMatchObject({ skipped: { unreadable: [] } });
    expect([...stored(project).rows.keys()]).toEqual(['src/a.ts']);
    expect(arrows(project.dump())).toEqual(['src/a.ts -> ? ./b']);
  });

  it('does not call an unchanged file unreadable when it vanishes during the run', async () => {
    const project = new Project(TWO_FILES);
    await indexProject(project.root, { createExtractor });
    project.edit('src/a.ts', 'export const a = 11;\n');
    const spy = spyOn(createExtractor, () => project.remove('src/b.ts'));
    const report = await indexProject(project.root, { createExtractor: spy.factory });
    expect(spy.calls).toHaveLength(1);
    expect(report).toMatchObject({ skipped: { unreadable: [] } });
  });
});

describe('files that may not be read', () => {
  const FILES = { ...TWO_FILES, 'notes.txt': 'x\n' };

  it('have no row and no node', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project(FILES);
    deny(project.path('src/b.ts'));
    deny(project.path('notes.txt'));
    const spy = spyOn(createExtractor);
    const report = await indexProject(project.root, { createExtractor: spy.factory });
    expect(spy.calls).toHaveLength(1);
    expect(report.files).toMatchObject({ total: 1, byLanguage: { typescript: 1 }, extracted: 1 });
    expect(report).toMatchObject({ skipped: { unreadable: ['notes.txt', 'src/b.ts'] } });
    expect([...stored(project).rows.keys()]).toEqual(['src/a.ts']);
    expect(addresses(project.dump())).toEqual(['.', '@src', 'src', 'src/a.ts', 'src/a.ts::a']);
    expect(arrows(project.dump())).toEqual(['src/a.ts -> ? ./b']);
  });

  it('leave the index although their size and time are what it remembers, and come back with the permission', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project(FILES);
    await indexProject(project.root, { createExtractor });
    const before = { dump: project.dump(), ...stored(project) };

    deny(project.path('src/b.ts'));
    deny(project.path('notes.txt'));
    const without = await indexProject(project.root, { createExtractor });
    expect(without.files).toMatchObject({ total: 1, extracted: 0, reused: 1, removed: 2 });
    expect(without).toMatchObject({ skipped: { unreadable: ['notes.txt', 'src/b.ts'] } });
    expect([...stored(project).rows.keys()]).toEqual(['src/a.ts']);
    expect(arrows(project.dump())).toEqual(['src/a.ts -> ? ./b']);
    const still = await indexProject(project.root, { createExtractor });
    expect(still).toMatchObject({ files: { reused: 1, removed: 0 }, skipped: { unreadable: ['notes.txt', 'src/b.ts'] } });

    restorePermissions();
    const report = await indexProject(project.root, { createExtractor });
    expect(report.files).toMatchObject({ total: 3, extracted: 2, reused: 1 });
    expect(report).toMatchObject({ skipped: { unreadable: [] } });
    expect({ dump: project.dump(), ...stored(project) }).toEqual(before);
  });

  it.runIf(process.platform === 'darwin')('leave it also when an access control list closes them and the mode does not show it', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project(FILES);
    await indexProject(project.root, { createExtractor });
    execFileSync('chmod', ['+a', 'everyone deny read', project.path('src/b.ts')]);
    const report = await indexProject(project.root, { createExtractor });
    expect(report).toMatchObject({ files: { total: 2, removed: 1 }, skipped: { unreadable: ['src/b.ts'] } });
  });

  it('are treated the same way when the permission goes during the run', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project(TWO_FILES);
    const spy = spyOn(createExtractor, () => deny(project.path('src/b.ts')));
    const report = await indexProject(project.root, { createExtractor: spy.factory });
    expect(spy.calls).toHaveLength(1);
    expect(report).toMatchObject({ skipped: { unreadable: ['src/b.ts'] } });
    expect([...stored(project).rows.keys()]).toEqual(['src/a.ts']);
  });

  it('do not include a file over the size limit, which nobody would read', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project({ ...TWO_FILES, 'src/big.ts': '' });
    truncateSync(project.path('src/big.ts'), MAX_FILE_BYTES + 1);
    deny(project.path('src/big.ts'));
    for (let run = 0; run < 2; run++) {
      const report = await indexProject(project.root, { createExtractor });
      expect(report).toMatchObject({ files: { total: 3, tooLarge: 1 }, skipped: { tooLarge: ['src/big.ts'], unreadable: [] } });
    }
    expect(addresses(project.dump())).toContain('src/big.ts');
  });

  it('are reported in one sorted list with what could not even be listed', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project({ ...TWO_FILES, '.gitignore': '*.md\n', 'secret/c.ts': '', 'src/secret/d.ts': '', 'z.txt': '' });
    for (const path of ['z.txt', 'src/b.ts', 'src/secret', 'secret', '.gitignore']) deny(project.path(path));
    const report = await indexProject(project.root, { createExtractor });
    expect(report).toMatchObject({ skipped: { unreadable: ['.gitignore', 'secret/', 'src/b.ts', 'src/secret/', 'z.txt'] } });
    expect(report.files.total).toBe(1);
  });
});

describe('failures', () => {
  it('needs an engine and says so before touching the project', async () => {
    const project = new Project(TWO_FILES);
    await expect(indexProject(project.root)).rejects.toThrow(EngineNotConfiguredError);
    await expect(indexProject(project.root)).rejects.toThrow(/not configured/);
    expect(existsSync(project.stateDir)).toBe(false);
  });

  it('does not create a directory that does not exist', async () => {
    const project = new Project();
    await expect(indexProject(project.path('missing'), { createExtractor })).rejects.toThrow(/missing/);
    expect(existsSync(project.path('missing'))).toBe(false);
  });

  it('refuses to run while the lock is held and leaves the database alone', async () => {
    const project = new Project(TWO_FILES);
    const first = acquireWriteLock(project.stateDir)!;
    try {
      await expect(indexProject(project.root, { createExtractor })).rejects.toThrow(IndexLockedError);
      expect(existsSync(project.dbPath)).toBe(false);
    } finally {
      first.release();
    }
    await indexProject(project.root, { createExtractor });
    const bytes = readFileSync(project.dbPath);
    const second = acquireWriteLock(project.stateDir)!;
    try {
      project.remove('src/b.ts');
      await expect(indexProject(project.root, { createExtractor })).rejects.toThrow(IndexLockedError);
      expect(readFileSync(project.dbPath)).toEqual(bytes);
    } finally {
      second.release();
    }
    await indexProject(project.root, { createExtractor });
    expect(arrows(project.dump())).toEqual(['src/a.ts -> ? ./b']);
  });

  it('refuses the second of two simultaneous runs', async () => {
    const project = new Project(TWO_FILES);
    const results = await Promise.allSettled([1, 2].map(() => indexProject(project.root, { createExtractor })));
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(arrows(project.dump())).toEqual(['src/a.ts -> src/b.ts::b']);
  });

  it('leaves the previous index intact when a run dies while writing', async () => {
    const project = new Project(TWO_FILES);
    await indexProject(project.root, { createExtractor });
    const before = { dump: project.dump(), ...stored(project) };

    project.edit('src/a.ts', 'export const changed = 1;\n');
    project.edit('src/b.ts', 'export const poison = 1;\n');
    // The first file is written by then: a bigint cannot be stored as JSON.
    const poisoned: ExtractorFactory = async (registry) => {
      const inner = await createFakeExtractor(registry);
      return {
        ...inner,
        async extract(lang, source) {
          const facts = await inner.extract(lang, source);
          return source.includes('poison') ? { ...facts, loc: 1n as unknown as number } : facts;
        },
      };
    };
    const spy = spyOn(poisoned);
    await expect(indexProject(project.root, { createExtractor: spy.factory })).rejects.toThrow(/BigInt/);
    expect({ dump: project.dump(), ...stored(project) }).toEqual(before);
    expect(spy.disposed).toBe(1);

    await indexProject(project.root, { createExtractor });
    expect(addresses(project.dump())).toContain('src/a.ts::changed');
  });

  it('releases the lock when the engine fails to start', async () => {
    const project = new Project(TWO_FILES);
    const broken: ExtractorFactory = async () => {
      throw new Error('no grammar');
    };
    await expect(indexProject(project.root, { createExtractor: broken })).rejects.toThrow('no grammar');
    await indexProject(project.root, { createExtractor });
  });
});

describe('the report', () => {
  it('counts files, nodes, edges, imports and errors', async () => {
    const project = new Project({
      ...TWO_FILES,
      'src/c.ts': "import { x } from './gone';\nexport class C {}\nexport class D extends C {}\n???\n",
      'lib/m.py': 'import os\n',
      'notes.txt': 'x\n',
    });
    const spy = spyOn(createExtractor);
    const report = await indexProject(project.root, { createExtractor: spy.factory });
    expect(report).toEqual({
      root: project.root,
      files: {
        total: 5, byLanguage: { '': 1, python: 1, typescript: 3 }, treeOnly: [], source: 'walk',
        extracted: 5, reused: 0, tooLarge: 0, removed: 0,
      },
      skipped: { binary: [], tooLarge: [], unreadable: [] },
      nodes: { dir: 2, external: 1, file: 5, member: 2, module: 2, repo: 1, type: 2 },
      edges: { imports: 3, inherits: 1 },
      imports: { resolved: 2, internal: 1, external: 1, unresolved: 1, resolvedShare: 2 / 3 },
      parseErrors: [{ path: 'src/c.ts', errors: 1 }],
      changes: { nodesAdded: 15, nodesChanged: 0, nodesRemoved: 0, edgesAdded: 4, edgesRemoved: 0 },
      ms: {
        discover: expect.any(Number),
        extract: expect.any(Number),
        link: expect.any(Number),
        write: expect.any(Number),
        total: expect.any(Number),
      },
    });
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
    expect(spy.disposed).toBe(1);

    // Errors of files that were not extracted this time are still reported.
    expect((await indexProject(project.root, { createExtractor })).parseErrors).toEqual(report.parseErrors);
  });
});

describe('the state directory', () => {
  /** git without the user's own configuration, whose ignore rules could hide the directory. */
  function git(project: Project, ...args: string[]): string {
    const env = { PATH: process.env['PATH'], HOME: project.stateDir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
    return execFileSync('git', args, { cwd: project.root, env, encoding: 'utf8' });
  }

  it('never shows up as untracked in the indexed project', async () => {
    const project = new Project({ 'a.ts': 'export const a = 1;\n' });
    git(project, 'init', '-q');
    await indexProject(project.root, { createExtractor });
    expect(readFileSync(project.path(`${PRODUCT.dir}/.gitignore`), 'utf8')).toBe('*\n');
    expect(git(project, 'status', '--porcelain', '--untracked-files=all')).toBe('?? a.ts\n');
    expect(git(project, 'status', '--porcelain')).toBe('?? a.ts\n');
  });

  it('keeps a .gitignore that is already there', async () => {
    const project = new Project({ 'a.ts': '', [`${PRODUCT.dir}/.gitignore`]: '# mine\n' });
    await indexProject(project.root, { createExtractor });
    expect(readFileSync(project.path(`${PRODUCT.dir}/.gitignore`), 'utf8')).toBe('# mine\n');
  });
});

describe('readDump', () => {
  it('leaves the state directory as it was', async () => {
    const project = new Project(TWO_FILES);
    await indexProject(project.root, { createExtractor });
    const before = { files: readdirSync(project.stateDir), bytes: readFileSync(project.dbPath) };
    expect(readDump(project.root)).not.toBeNull();
    expect({ files: readdirSync(project.stateDir), bytes: readFileSync(project.dbPath) }).toEqual(before);
  });

  it('returns null and creates nothing when there is no index', () => {
    const project = new Project(TWO_FILES);
    expect(readDump(project.root)).toBeNull();
    expect(existsSync(project.stateDir)).toBe(false);
  });

  it('returns null for a database no run has completed', () => {
    const project = new Project(TWO_FILES);
    openStore(project.dbPath).close();
    expect(readDump(project.root)).toBeNull();
  });

  it('does not touch an index of another schema version', () => {
    const project = new Project(TWO_FILES);
    openStore(project.dbPath).close();
    const db = new DatabaseSync(project.dbPath);
    db.exec("UPDATE meta SET value = 'other' WHERE key = 'schema_version'");
    db.close();
    expect(() => readDump(project.root)).toThrow(SchemaVersionError);
    const again = new DatabaseSync(project.dbPath);
    expect(again.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()!['value']).toBe('other');
    again.close();
  });
});
