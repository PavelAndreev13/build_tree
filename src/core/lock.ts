import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { PRODUCT } from '../product.ts';
import { DatabaseSync } from './sqlite.ts';

export interface WriteLock {
  /** Give the lock up. Safe to call twice. */
  release(): void;
}

const STALE_MS = 10_000;
const BEAT_MS = 1_000;

/**
 * Signals that the owner is alive by moving the modification time of the lock file.
 * It runs in a worker, not on a timer: linking and writing a graph are synchronous and may take longer than STALE_MS.
 * utimes never creates a file, so a late beat cannot bring back a released lock.
 */
const HEARTBEAT = `
const { readFileSync, utimesSync } = require('node:fs');
const { file, content, every } = require('node:worker_threads').workerData;
setInterval(() => {
  try {
    if (readFileSync(file, 'utf8') !== content) return;
    const now = new Date();
    utimesSync(file, now, now);
  } catch {}
}, every);
`;

/**
 * Run `fn` while no other process examines or replaces the lock file. Without this two processes could both
 * find the same stale lock and both take it. The guard is an OS file lock, so it cannot outlive its owner.
 */
function guarded<T>(file: string, fn: () => T): T {
  const guard = new DatabaseSync(`${file}.guard`, { timeout: 5_000 });
  try {
    guard.exec('BEGIN EXCLUSIVE');
    return fn();
  } finally {
    guard.close();
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function isHeld(file: string): boolean {
  if (!existsSync(file)) return false;
  if (Date.now() - statSync(file).mtimeMs > STALE_MS) return false;
  let pid: unknown;
  try {
    pid = (JSON.parse(readFileSync(file, 'utf8')) as { pid?: unknown } | null)?.pid;
  } catch {
    return false;
  }
  // Zero and negative numbers name process groups, not a process.
  return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && isAlive(pid);
}

/** Take the single-writer lock of a state directory, or return null when a live process holds it. */
export function acquireWriteLock(stateDir: string): WriteLock | null {
  mkdirSync(stateDir, { recursive: true });
  const file = join(stateDir, PRODUCT.lockFile);
  const content = JSON.stringify({ pid: process.pid, token: randomUUID() });
  const taken = guarded(file, () => {
    if (isHeld(file)) return false;
    writeFileSync(file, content);
    return true;
  });
  if (!taken) return null;

  const heartbeat = new Worker(HEARTBEAT, { eval: true, execArgv: [], workerData: { file, content, every: BEAT_MS } });
  // Losing the heartbeat only lets the lock look stale; it must not end the run that holds it.
  heartbeat.on('error', () => {});
  heartbeat.unref();

  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      void heartbeat.terminate();
      if (!existsSync(file)) return;
      guarded(file, () => {
        if (existsSync(file) && readFileSync(file, 'utf8') === content) rmSync(file);
      });
    },
  };
}
