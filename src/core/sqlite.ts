/**
 * node:sqlite without the warning of Node 24 that it is experimental: the user of the tool can do nothing about it.
 * No other module of the tool may import node:sqlite. Node loads a builtin module that a static import names, and prints
 * what it warns of, before the first line of any module runs. So it is loaded by a call here, and this one warning is
 * held back while the call lasts.
 */
import { createRequire } from 'node:module';

type Sqlite = typeof import('node:sqlite');

function load(): Sqlite {
  const { emitWarning } = process;
  process.emitWarning = (...args: unknown[]): void => {
    if (!String(args[0]).startsWith('SQLite is an experimental feature')) Reflect.apply(emitWarning, process, args);
  };
  try {
    return createRequire(import.meta.url)('node:sqlite') as Sqlite;
  } finally {
    process.emitWarning = emitWarning;
  }
}

export const { DatabaseSync } = load();
export type DatabaseSync = InstanceType<Sqlite['DatabaseSync']>;
