import { chmodSync, statSync } from 'node:fs';
import { afterEach, beforeAll, type TestContext } from 'vitest';

/** No permission binds root, so under root these tests would prove nothing. */
const isRoot = process.getuid?.() === 0;

beforeAll(() => {
  // The default reporter does not say why a test was skipped.
  if (isRoot) process.stderr.write('tests that take permissions away NOT RUN: no permission binds root\n');
});

const taken: { path: string; mode: number }[] = [];

/** Give back every permission that deny() took away. A directory that may not be listed cannot be removed either. */
export function restorePermissions(): void {
  const errors: unknown[] = [];
  for (const { path, mode } of taken.splice(0).reverse()) {
    try {
      chmodSync(path, mode);
    } catch (error) {
      errors.push(error); // The others are given back all the same.
    }
  }
  if (errors.length) throw new AggregateError(errors, 'permissions that could not be given back');
}
afterEach(restorePermissions);

/** To be called first by a test that takes permissions away. */
export function needsPermissions({ skip }: Pick<TestContext, 'skip'>): void {
  skip(isRoot, 'no permission binds root');
}

/** Leave `path` only the permissions `mode` until the test ends. */
export function deny(path: string, mode = 0o000): void {
  taken.push({ path, mode: statSync(path).mode });
  chmodSync(path, mode);
}
