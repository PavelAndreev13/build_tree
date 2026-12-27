import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { acquireWriteLock } from '../../src/core/lock.ts';
import { PRODUCT } from '../../src/product.ts';
import { deny, needsPermissions } from '../core/permissions.ts';
import { cli, failure } from './command.ts';
import { alterRows, DAMAGE, damageTree } from './damage.ts';
import { createFakeExtractor, type ExtractorFactory } from './fake-extractor.ts';
import { Project } from './project.ts';

// The exit code for a missing engine must stay testable after the engine is wired in.
vi.mock('../../src/cli/wiring.ts', () => ({ extractorFactory: () => null }));

const MAIN = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));
const FILES = {
  'src/a.ts': "import { b } from './b';\nimport { x } from './gone';\nexport const a = 1;\n",
  'src/b.ts': 'export const b = 1;\n???\n',
};

const oneLine = expect.stringMatching(/^[^\n]+\n$/);

/** Run `fn` as if the command had been started in `dir`. */
async function startedIn<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir);
  try {
    return await fn();
  } finally {
    cwd.mockRestore();
  }
}

describe('index', () => {
  it('prints a readable summary', async () => {
    const project = new Project(FILES);
    const { code, out, err } = await cli(['index', project.root]);
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(out).toContain('typescript 2');
    expect(out).toContain('2 extracted');
    expect(out).toContain('1 in the project, 0 external, 1 not found');
    expect(out).toMatch(/src\/b\.ts/);
    expect((await cli(['index', project.root])).out).toContain('0 extracted, 2 reused');
    expect((await cli(['index', '--full', project.root])).out).toContain('2 extracted, 0 reused');
  });

  it('prints the report as JSON', async () => {
    const project = new Project(FILES);
    const { code, out, err } = await cli(['index', project.root, '--json']);
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(JSON.parse(out)).toMatchObject({
      files: { total: 2, extracted: 2, source: 'walk', treeOnly: [] },
      skipped: { binary: [], tooLarge: [], unreadable: [] },
      imports: { resolved: 1, internal: 1, external: 0, unresolved: 1, resolvedShare: 0.5 },
    });
  });

  it('indexes the current directory by default', async () => {
    const project = new Project(FILES);
    expect((await startedIn(project.root, () => cli(['index']))).code).toBe(0);
    expect(existsSync(project.dbPath)).toBe(true);
  });

  it('exits with 3 and one line when another process holds the lock', async () => {
    const project = new Project(FILES);
    const lock = acquireWriteLock(project.stateDir)!;
    try {
      const { code, out, err } = await cli(['index', project.root]);
      expect({ code, out, err }).toEqual({ code: 3, out: '', err: oneLine });
      expect(err).toContain('another process is writing the index');
    } finally {
      lock.release();
    }
  });

  it('exits with 1 when the directory does not exist', async () => {
    const project = new Project();
    expect(await cli(['index', project.path('missing')])).toEqual({ code: 1, out: '', err: oneLine });
  });
});

describe('without an engine', () => {
  it('exits with 2 and one line where the engine is needed', async () => {
    const project = new Project(FILES);
    expect(await cli(['index', project.root], null)).toEqual({ code: 2, out: '', err: oneLine });
    expect(await cli(['debug', 'facts', project.path('src/a.ts')], null)).toEqual({ code: 2, out: '', err: oneLine });
    expect(existsSync(project.stateDir)).toBe(false);
  });

  it('still dumps an index', async () => {
    const project = new Project(FILES);
    await cli(['index', project.root]);
    expect((await cli(['debug', 'dump', project.root], null)).code).toBe(0);
  });
});

describe('debug dump', () => {
  it('prints the canonical dump', async () => {
    const project = new Project(FILES);
    await cli(['index', project.root]);
    const { code, out, err } = await cli(['debug', 'dump', project.root]);
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(JSON.parse(out)).toEqual(project.dump());
  });

  it('exits with 1, says how to build an index and creates nothing when there is none', async () => {
    const project = new Project(FILES);
    const none = failure(`no index in ${project.root}; build it with "${PRODUCT.name} index"`);
    expect(await cli(['debug', 'dump', project.root])).toEqual(none);
    expect(await startedIn(project.root, () => cli(['debug', 'dump']))).toEqual(none);
    expect(existsSync(project.stateDir)).toBe(false);
  });

  it('exits with 1 when the path is missing or no directory', async () => {
    const project = new Project(FILES);
    for (const path of ['missing', 'src/a.ts']) {
      const refused = failure(`not a directory: ${project.path(path)}`);
      expect(await cli(['debug', 'dump', project.path(path)])).toEqual(refused);
      expect(await startedIn(project.root, () => cli(['debug', 'dump', path]))).toEqual(refused);
    }
    expect(existsSync(project.path('missing'))).toBe(false);
  });

  it.each<[string, (file: string) => void]>([
    ...Object.entries(DAMAGE),
    ['everything but the table of the nodes', (file) => damageTree(file, 'nodes')],
    ['a node with parts that end in the middle', (file) => alterRows(file, "UPDATE nodes SET parts = '[' WHERE addr = 'src/a.ts'")],
  ])('exits with 1 and changes nothing when the index is damaged so that it holds %s', async (_left, damage) => {
    const project = new Project(FILES);
    await cli(['index', project.root]);
    damage(project.dbPath);
    const state = () => ({ files: readdirSync(project.stateDir), bytes: readFileSync(project.dbPath) });
    const before = state();
    const damaged = failure(`the index in ${project.stateDir} is damaged; build it again with "${PRODUCT.name} index"`);
    expect(await cli(['debug', 'dump', project.root])).toEqual(damaged);
    expect(await startedIn(project.root, () => cli(['debug', 'dump']))).toEqual(damaged);
    expect(state()).toEqual(before);
    await cli(['index', project.root]);
    expect((await cli(['debug', 'dump', project.root])).code).toBe(0);
  });

  it('does not call an index damaged that may not be read', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project(FILES);
    await cli(['index', project.root]);
    deny(project.dbPath);
    expect(await cli(['debug', 'dump', project.root])).toEqual(failure('unable to open database file'));
  });
});

describe('debug facts', () => {
  it('prints the facts of one file without touching a database', async () => {
    const project = new Project(FILES);
    const { code, out, err } = await cli(['debug', 'facts', project.path('src/a.ts')]);
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(JSON.parse(out)).toMatchObject({ lang: 'typescript', loc: 3, defs: [{ sym: 'a' }], imports: [{ spec: './b' }, { spec: './gone' }] });
    expect(existsSync(project.stateDir)).toBe(false);
  });

  it('tells the language of a .h file by its content, as indexing does', async () => {
    const files = { 'plain.h': 'int f(void);\n', 'cpp.h': 'class A {};\n', 'objc.h': '@interface A\n@end\n', 'UPPER.H': 'namespace n {}\n' };
    const project = new Project(files);
    const langs: Record<string, string> = {};
    for (const name of Object.keys(files)) {
      langs[name] = JSON.parse((await cli(['debug', 'facts', project.path(name)])).out).lang;
    }
    expect(langs).toEqual({ 'plain.h': 'c', 'cpp.h': 'cpp', 'objc.h': 'objc', 'UPPER.H': 'cpp' });
  });

  it('gives a file of no language to the extractor too', async () => {
    const project = new Project({ 'notes.txt': 'x\n' });
    expect(JSON.parse((await cli(['debug', 'facts', project.path('notes.txt')])).out)).toMatchObject({ lang: '', loc: 1 });
  });

  it('exits with 1 when the file is missing', async () => {
    const project = new Project(FILES);
    const missing = failure(`no such file: ${project.path('missing.ts')}`);
    expect(await cli(['debug', 'facts', project.path('missing.ts')])).toEqual(missing);
    expect(await startedIn(project.root, () => cli(['debug', 'facts', 'missing.ts']))).toEqual(missing);
  });

  it('exits with 1 for a directory, whatever its name, and for anything else that is no regular file', async () => {
    const project = new Project({ 'src/a.ts': '', 'headers.h/b.h': '' });
    for (const path of [project.path('src'), project.path('headers.h'), '/dev/null']) {
      expect(await cli(['debug', 'facts', path])).toEqual(failure(`not a file: ${path}`));
    }
    expect(await startedIn(project.root, () => cli(['debug', 'facts', '.']))).toEqual(failure(`not a file: ${project.root}`));
  });

  it('exits with 1 when the file may not be read', async (ctx) => {
    needsPermissions(ctx);
    const project = new Project(FILES);
    deny(project.path('src/a.ts'));
    expect(await cli(['debug', 'facts', project.path('src/a.ts')])).toEqual({ code: 1, out: '', err: oneLine });
  });

  it('exits with 1 when the extractor throws', async () => {
    const project = new Project(FILES);
    const broken: ExtractorFactory = async (registry) => ({
      ...(await createFakeExtractor(registry)),
      extract: () => Promise.reject(new Error('engine failure')),
    });
    const failed = await cli(['debug', 'facts', project.path('src/a.ts')], broken);
    expect(failed).toEqual({ code: 1, out: '', err: oneLine });
    expect(failed.err).toContain('engine failure');
  });
});

describe('usage', () => {
  it.each([
    [[]],
    [['nope']],
    [['index', 'a', 'b']],
    [['index', '--nope']],
    [['debug']],
    [['debug', 'nope']],
    [['debug', 'facts']],
    [['debug', 'facts', 'a', 'b']],
    [['debug', 'dump', 'a', 'b']],
    [['debug', 'dump', '--full']],
  ])('exits with 1 on %j', async (argv) => {
    const { code, out, err } = await cli(argv);
    expect({ code, out }).toEqual({ code: 1, out: '' });
    expect(err).toContain(`${PRODUCT.name} index [path]`);
  });

  it('prints the usage on request', async () => {
    const { code, out, err } = await cli(['--help']);
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(out).toContain(`${PRODUCT.name} debug facts <file>`);
  });
});

describe('as an executable', () => {
  const start = (file: string, ...argv: string[]) => spawnSync(process.execPath, [file, ...argv], { encoding: 'utf8' });

  it('starts with a shebang line', () => {
    expect(readFileSync(MAIN, 'utf8')).toMatch(/^#!\/usr\/bin\/env node\n/);
  });

  it('prints the whole dump to a pipe and exits with the code of the command', async () => {
    const text = Array.from({ length: 3_000 }, (_, i) => `export const name${i} = 1;\n`).join('');
    const project = new Project({ 'a.ts': text });
    await cli(['index', project.root]);
    const dumped = start(MAIN, 'debug', 'dump', project.root);
    expect(dumped.status).toBe(0);
    expect(JSON.parse(dumped.stdout)).toEqual(project.dump());
    expect(start(MAIN, 'nope').status).toBe(1);
  });

  it('runs through a symbolic link, as npm installs it', () => {
    const project = new Project();
    const link = join(project.root, 'linked.ts');
    symlinkSync(MAIN, link);
    expect(start(link, '--help')).toMatchObject({ status: 0, stdout: expect.stringContaining(PRODUCT.name) });
  });
});
