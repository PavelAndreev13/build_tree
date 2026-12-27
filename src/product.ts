/**
 * The only place in the source tree that knows the product's name.
 * A rename touches this file, "name" and "bin" in package.json, package-lock.json and .gitignore.
 */
export const PRODUCT = {
  /** CLI command and package name. */
  name: 'build_tree',
  /** Per-project state directory, created in the indexed project's root. */
  dir: '.build_tree',
  /** SQLite index inside the state directory. */
  dbFile: 'index.db',
  /** Single-writer lock inside the state directory. */
  lockFile: 'write.lock',
} as const;
