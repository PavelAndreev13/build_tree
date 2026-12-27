import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PRODUCT } from '../../src/product.ts';
import { acquireWriteLock, type WriteLock } from '../../src/core/lock.ts';

let dir: string;
let stateDir: string;
let lockFile: string;
let held: WriteLock[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lock-test-'));
  stateDir = join(dir, PRODUCT.dir);
  lockFile = join(stateDir, PRODUCT.lockFile);
  held = [];
});

afterEach(() => {
  for (const lock of held) lock.release();
  rmSync(dir, { recursive: true, force: true });
});

function acquire(): WriteLock | null {
  const lock = acquireWriteLock(stateDir);
  if (lock) held.push(lock);
  return lock;
}

/** A lock file as another process would leave it: its pid, last signal `age` milliseconds ago. */
function foreignLock(pid: number, age = 0): void {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(lockFile, JSON.stringify({ pid, token: 'foreign' }));
  const at = new Date(Date.now() - age);
  utimesSync(lockFile, at, at);
}

function deadPid(): number {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

describe('acquireWriteLock', () => {
  it('creates the state directory and writes its pid to the lock file', () => {
    expect(acquire()).not.toBeNull();
    expect(JSON.parse(readFileSync(lockFile, 'utf8'))).toMatchObject({ pid: process.pid });
  });

  it('refuses a second acquisition while the lock is held', () => {
    expect(acquire()).not.toBeNull();
    expect(acquire()).toBeNull();
  });

  it('can be taken again after release, which may be called twice', () => {
    const first = acquire()!;
    first.release();
    expect(existsSync(lockFile)).toBe(false);
    expect(acquire()).not.toBeNull();
    first.release();
    expect(existsSync(lockFile)).toBe(true);
  });

  it('release leaves alone a lock that someone else has taken over', () => {
    const lock = acquire()!;
    foreignLock(process.ppid);
    lock.release();
    expect(JSON.parse(readFileSync(lockFile, 'utf8'))).toMatchObject({ token: 'foreign' });
  });

  it('release does not throw when the state directory is gone', () => {
    const lock = acquire()!;
    rmSync(stateDir, { recursive: true });
    expect(() => lock.release()).not.toThrow();
  });

  it('refuses a lock of a live process with a recent signal', () => {
    foreignLock(process.ppid, 5_000);
    expect(acquire()).toBeNull();
  });

  it('takes the lock of a process that does not exist', () => {
    foreignLock(deadPid());
    expect(acquire()).not.toBeNull();
  });

  it('takes a lock whose last signal is older than 10 seconds', () => {
    foreignLock(process.ppid, 11_000);
    expect(acquire()).not.toBeNull();
    expect(JSON.parse(readFileSync(lockFile, 'utf8'))).toMatchObject({ pid: process.pid });
  });

  it.each(['', 'not json', '{"pid":0}', '{"pid":-1}', 'null'])('takes a lock file with content %j', (content) => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(lockFile, content);
    expect(acquire()).not.toBeNull();
  });

  it('keeps signalling while the main thread is busy', () => {
    acquire();
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockFile, old, old);
    // A synchronous link or store step blocks timers of this thread, exactly like this wait.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2_500);
    expect(Date.now() - statSync(lockFile).mtimeMs).toBeLessThan(2_000);
  });

  it('gives a stale lock to exactly one of several processes that race for it', async () => {
    foreignLock(deadPid());
    const module = new URL('../../src/core/lock.ts', import.meta.url).href;
    const script = `
      const { acquireWriteLock } = await import(${JSON.stringify(module)});
      process.stdin.resume();
      process.stdout.write(acquireWriteLock(${JSON.stringify(stateDir)}) ? 'got\\n' : 'busy\\n');
    `;
    const children = Array.from({ length: 6 }, () =>
      spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['pipe', 'pipe', 'inherit'] }),
    );
    // Every child stays alive until all of them have answered, so no winner can look dead to a late one.
    const answers = await Promise.all(
      children.map(
        (child) =>
          new Promise<string>((resolve, reject) => {
            child.stdout.once('data', (data) => resolve(String(data).trim()));
            child.once('exit', (code) => reject(new Error(`child exited with ${code} before answering`)));
          }),
      ),
    );
    const exited = children.map((child) => new Promise((resolve) => child.once('exit', resolve)));
    for (const child of children) child.stdin.end();
    await Promise.all(exited);
    expect(answers.sort()).toEqual(['busy', 'busy', 'busy', 'busy', 'busy', 'got']);
  });
});
