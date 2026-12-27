/** Which files of the project a run opens. It may ask the file system about all of them, but reads only what it must. */
import { chmodSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { type IndexOptions, indexProject, MAX_FILE_BYTES } from '../../src/core/indexer.ts';
import { deny, needsPermissions } from '../core/permissions.ts';
import { alterRows } from './damage.ts';
import { createFakeExtractor as createExtractor, spyOn } from './fake-extractor.ts';
import { Project, stored } from './project.ts';

const opened = vi.hoisted(() => [] as string[]);
/** Files whose permission was asked for outright. */
const asked = vi.hoisted(() => [] as string[]);
/** Files that may not be read although their mode does not show it, as an access control list can say. */
const closed = vi.hoisted(() => new Set<string>());
/** Files that cannot be opened although their permissions say otherwise, as on some network file systems or a bad disk: path to error code. */
const refused = vi.hoisted(() => new Map<string, string>());
/**
 * `hasOneTime`: the file system keeps no time at which the permissions of a file changed, as sshfs does.
 * `stepMs`: it keeps time in steps of this length, and not by the clock of this machine.
 */
const disk = vi.hoisted(() => ({ hasOneTime: false, stepMs: 0 }));
/** Longer than any test, so that all that happens in one gets the same time. */
const LONG_STEP_MS = 1_000_000_000_000;
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const watch = <Args extends unknown[], Result>(open: (...args: Args) => Result) => (...args: Args): Result => {
    opened.push(String(args[0]));
    const code = refused.get(String(args[0]));
    if (code !== undefined) throw Object.assign(new Error(`${code}, open`), { code, errno: -1, syscall: 'open' });
    return open(...args);
  };
  /** What the file system says of a path, with the times as `disk` keeps them. */
  const timed = (stat: typeof fs.lstatSync) => (path: string, options?: { bigint: true }) => {
    const found = stat(path, options);
    if (disk.hasOneTime && found) found.ctimeMs = found.mtimeMs;
    if (disk.stepMs && found && typeof found.ctimeMs === 'number') found.ctimeMs -= found.ctimeMs % disk.stepMs;
    return found;
  };
  const accessSync = (path: string, mode?: number) => {
    asked.push(path);
    if (closed.has(path)) throw Object.assign(new Error('EACCES, access'), { code: 'EACCES', errno: -13, syscall: 'access' });
    fs.accessSync(path, mode);
  };
  return {
    ...fs, openSync: watch(fs.openSync), readFileSync: watch(fs.readFileSync), lstatSync: timed(fs.lstatSync), statSync: timed(fs.statSync),
    accessSync,
  };
});
beforeEach(() => {
  opened.splice(0);
  asked.splice(0);
  closed.clear();
  refused.clear();
  disk.hasOneTime = false;
  disk.stepMs = 0;
});

/** Only its text tells the language of a header. */
const FILES = { 'a.ts': 'export const a = 1;\n', 'b.py': 'def b(): pass\n', 'h.h': '@class H;\n', 'notes.txt': 'x\n' };

/** Index the project; the files of it that turned up in `log` meanwhile. */
async function loggedBy(project: Project, log: string[]): Promise<string[]> {
  log.splice(0);
  await indexProject(project.root, { createExtractor });
  return Object.keys(FILES).filter((path) => log.includes(project.path(path)));
}
const openedBy = (project: Project) => loggedBy(project, opened);
const askedBy = (project: Project) => loggedBy(project, asked);

/** Wait until the file system has a later time for what happens next. Its clock may go in steps, and a run cannot tell what happened before it began from what happened after, when both fall into one step. */
function passTime(project: Project): void {
  const file = project.path('../clock');
  const now = (): number => {
    writeFileSync(file, '');
    return statSync(file).ctimeMs;
  };
  for (const before = now(); now() === before; );
}

it('opens the files that are new or changed and no other', async () => {
  const project = new Project(FILES);
  expect(await openedBy(project)).toEqual(['a.ts', 'b.py', 'h.h', 'notes.txt']);
  expect(await openedBy(project)).toEqual([]);
  project.edit('b.py', 'def c(): pass\n');
  expect(await openedBy(project)).toEqual(['b.py']);
  project.edit('h.h', 'namespace h {}\n');
  expect(await openedBy(project)).toEqual(['h.h']);
  expect(stored(project).rows.get('h.h')!.lang).toBe('cpp');
});

it.each<[string, IndexOptions]>([
  ['a full run', { full: true, createExtractor }],
  ['an engine of another version', { createExtractor: async (registry) => ({ ...(await createExtractor(registry)), version: () => 'other' }) }],
])('looks at an unchanged header again for %s', async (_what, options) => {
  const project = new Project(FILES);
  await indexProject(project.root, { createExtractor });
  // What another rule may have made of the file.
  alterRows(project.dbPath, "UPDATE files SET lang = 'cpp', grammar_ver = 'fake-cpp' WHERE path = 'h.h'");
  const langAfter = async (opts: IndexOptions) => {
    await indexProject(project.root, opts);
    return stored(project).rows.get('h.h')!.lang;
  };
  expect(await langAfter({ createExtractor })).toBe('cpp');
  expect(await langAfter(options)).toBe('objc');
});

it('does not open a file to find out that it may not be read', async (ctx) => {
  needsPermissions(ctx);
  const project = new Project(FILES);
  deny(project.path('a.ts'));
  expect(await openedBy(project)).toEqual(['b.py', 'h.h', 'notes.txt']);
  deny(project.path('b.py'));
  expect(await openedBy(project)).toEqual([]);
  project.touch('b.py');
  expect(await openedBy(project)).toEqual([]);
});

it('asks outright only for files that something has happened to since a run looked at them: it is slow', async () => {
  const project = new Project(FILES);
  for (const path of Object.keys(FILES)) {
    chmodSync(project.path(path), 0o600);
    project.setTime(path, 1_000_000_000_000); // As in a copy that keeps the times or an unpacked archive.
  }
  passTime(project);
  expect(await askedBy(project)).toEqual(Object.keys(FILES));
  expect(await askedBy(project)).toEqual([]);
  chmodSync(project.path('b.py'), 0o644);
  expect(await askedBy(project)).toEqual(['b.py']);
});

it.each<[string, (project: Project) => void]>([
  ['touched', (project) => project.touch('a.ts')],
  ['removed', (project) => project.remove('notes.txt')],
])('asks about a file again in every run until one has something to write to the index: a file was %s', async (_what, change) => {
  const project = new Project(FILES);
  passTime(project);
  await indexProject(project.root, { createExtractor });
  chmodSync(project.path('b.py'), 0o600);
  expect(await askedBy(project)).toEqual(['b.py']);
  expect(await askedBy(project)).toEqual(['b.py']);
  change(project);
  passTime(project);
  await indexProject(project.root, { createExtractor });
  expect(await askedBy(project)).toEqual([]);
});

it('asks outright about a file of another owner unless everybody may read it', async (ctx) => {
  ctx.skip(process.getuid === undefined, 'files have no owners here');
  const project = new Project(FILES);
  for (const path of Object.keys(FILES)) chmodSync(project.path(path), path === 'a.ts' ? 0o640 : 0o644);
  passTime(project);
  const self = vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1);
  try {
    await indexProject(project.root, { createExtractor });
    expect(await askedBy(project)).toEqual(['a.ts']);
  } finally {
    self.mockRestore();
  }
});

it.each([
  ['', 0],
  [', also where the file system keeps time in long steps and not by the clock of this machine', LONG_STEP_MS],
])('notices in the next run that a file was closed after this one had looked at it%s', async (_where, stepMs) => {
  disk.stepMs = stepMs;
  const project = new Project(FILES);
  const path = project.path('a.ts');
  const { factory } = spyOn(createExtractor, (source) => {
    if (source !== FILES['b.py']) return;
    // a.ts comes first and has been read. Every change of the permissions moves the change time.
    closed.add(path);
    chmodSync(path, statSync(path).mode);
  });
  expect(await indexProject(project.root, { createExtractor: factory })).toMatchObject({ files: { total: 4 } });
  expect(await indexProject(project.root, { createExtractor })).toMatchObject({ files: { reused: 3 }, skipped: { unreadable: ['a.ts'] } });
});

it('notices that a file may no longer be read on a file system that does not say when that changed', async (ctx) => {
  needsPermissions(ctx);
  const project = new Project(FILES);
  disk.hasOneTime = true;
  await indexProject(project.root, { createExtractor });
  deny(project.path('a.ts'));
  expect(await indexProject(project.root, { createExtractor })).toMatchObject({ files: { reused: 3 }, skipped: { unreadable: ['a.ts'] } });
});

it.each([
  ['EACCES', ['a.ts', 'h.h']],
  ['EPERM', ['a.ts', 'h.h']],
  ['EIO', ['a.ts', 'h.h']],
  ['ENOENT', []],
])('reports a file as unreadable when only opening it shows that it cannot be read, but not when it has vanished: %s', async (code, unreadable) => {
  const project = new Project(FILES);
  for (const path of ['a.ts', 'h.h']) refused.set(project.path(path), code);
  const report = await indexProject(project.root, { createExtractor });
  expect(report).toMatchObject({ files: { total: 2 }, skipped: { unreadable } });
});

it('does not open a file over the size limit', async () => {
  const project = new Project(FILES);
  for (const path of ['a.ts', 'h.h']) truncateSync(project.path(path), MAX_FILE_BYTES + 1);
  expect(await openedBy(project)).toEqual(['b.py', 'notes.txt']);
});
