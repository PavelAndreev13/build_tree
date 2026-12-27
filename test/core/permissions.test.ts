import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { deny, restorePermissions } from './permissions.ts';

const dir = mkdtempSync(join(tmpdir(), 'permissions-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('gives back every permission that it can and fails for the others', () => {
  const [first, removed, last] = ['first', 'removed', 'last'].map((name) => join(dir, name)) as [string, string, string];
  for (const path of [first, removed, last]) {
    writeFileSync(path, '', { mode: 0o600 });
    deny(path);
  }
  rmSync(removed);
  expect(restorePermissions).toThrow(AggregateError);
  expect([first, last].map((path) => statSync(path).mode & 0o777)).toEqual([0o600, 0o600]);
  expect(restorePermissions).not.toThrow();
});
