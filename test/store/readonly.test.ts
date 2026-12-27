import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../../src/core/store/schema.ts';
import { openStore, openStoreReadOnly, SchemaVersionError } from '../../src/core/store/store.ts';
import type { FileFacts, FileRow, GraphSnapshot, IndexStore, NodeRecord } from '../../src/core/types.ts';

let dir: string;
let dbPath: string;
let opened: { close(): void }[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'readonly-test-'));
  // Characters with a meaning in a URL: SQLite may be given the path as one.
  dbPath = join(dir, 'мой #1 100%41?mode=rwc&x', 'index.db');
  opened = [];
});

afterEach(() => {
  for (const store of opened.reverse()) store.close();
  rmSync(dir, { recursive: true, force: true });
});

function writer(): IndexStore {
  const store = openStore(dbPath);
  opened.push(store);
  return store;
}

function closeWriter(store: IndexStore): void {
  opened.splice(opened.indexOf(store), 1);
  store.close();
}

function reader(): NonNullable<ReturnType<typeof openStoreReadOnly>> {
  const store = openStoreReadOnly(dbPath);
  if (!store) throw new Error('there is no database');
  opened.push(store);
  return store;
}

const files = (): string[] => readdirSync(dirname(dbPath)).sort();

const row: FileRow = { path: 'a.ts', size: 1, mtimeNs: 2n ** 62n + 1n, hash: 'h', lang: 'typescript', ver: 'v' };
const facts: FileFacts = { v: 1, lang: 'typescript', loc: 1, errors: 0, defs: [], imports: [], exports: [], refs: [] };

function graph(...names: string[]): GraphSnapshot {
  const node = (addr: string, parent: string | null): NodeRecord => ({
    addr, parent, kind: parent === null ? 'repo' : 'file', tag: '', name: addr, sig: '', doc: '', docFile: null, docLine: null, l0: null, l1: null, loc: 1,
    parts: [{ l0: 1, l1: 2, sig: addr }],
  });
  return {
    nodes: [node('.', null), ...names.map((name) => node(name, '.'))],
    edges: names.map((name) => ({ src: name, dst: null, kind: 'imports', prov: 'syntax', file: name, line: 1, flags: 0, detail: './gone' })),
    modules: [],
  };
}

function fill(store: IndexStore): void {
  store.putFile(row, facts);
  store.applyGraph(graph('b.ts', 'a.ts'));
  store.setMeta('k', 'v');
}

describe('openStoreReadOnly without a database', () => {
  it('returns null and creates nothing when the file or its directory is missing', () => {
    expect(openStoreReadOnly(dbPath)).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
    mkdirSync(dirname(dbPath));
    expect(openStoreReadOnly(dbPath)).toBeNull();
    expect(files()).toEqual([]);
  });

  it('returns null for a file that nothing was written to', () => {
    mkdirSync(dirname(dbPath));
    writeFileSync(dbPath, '');
    expect(openStoreReadOnly(dbPath)).toBeNull();
    expect(files()).toEqual(['index.db']);
    expect(readFileSync(dbPath)).toHaveLength(0);
  });
});

describe('openStoreReadOnly on a database of another schema version', () => {
  it.each([
    ['another number', `UPDATE meta SET value = '${SCHEMA_VERSION + 1}' WHERE key = 'schema_version'`],
    ['no version', "DELETE FROM meta WHERE key = 'schema_version'"],
    ['no meta table', 'DROP TABLE meta'],
  ])('throws and leaves the file untouched: %s', (_, sql) => {
    const store = writer();
    fill(store);
    closeWriter(store);
    const db = new DatabaseSync(dbPath);
    db.exec(sql);
    db.close();
    const before = { files: files(), bytes: readFileSync(dbPath) };
    expect(() => openStoreReadOnly(dbPath)).toThrow(SchemaVersionError);
    expect(() => openStoreReadOnly(dbPath)).toThrow(/run the index command again/);
    expect({ files: files(), bytes: readFileSync(dbPath) }).toEqual(before);
  });
});

describe('reading', () => {
  it('returns what the writing store returns, and leaves no file behind', () => {
    const store = writer();
    fill(store);
    const expected = { rows: store.fileRows(), facts: store.allFacts(), dump: store.dump() };
    closeWriter(store);
    expect(files()).toEqual(['index.db']);
    const bytes = readFileSync(dbPath);

    const read = openStoreReadOnly(dbPath)!;
    expect(files()).toEqual(['index.db']);
    expect({ rows: read.fileRows(), facts: read.allFacts(), dump: read.dump() }).toEqual(expected);
    expect(expected.dump.nodes).toHaveLength(3);
    expect(read.getMeta('k')).toBe('v');
    expect(read.getMeta('missing')).toBeNull();
    expect(files()).toEqual(['index.db']);
    read.close();
    expect(files()).toEqual(['index.db']);
    expect(readFileSync(dbPath)).toEqual(bytes);
  });

  it('sees the last committed state while a writer holds the database', () => {
    const store = writer();
    fill(store);
    const before = files();
    const read = reader();
    const committed = store.dump();
    store.transaction(() => {
      store.applyGraph(graph('c.ts'));
      expect(read.dump()).toEqual(committed);
      expect(reader().dump()).toEqual(committed);
    });
    expect(read.dump()).toEqual(store.dump());
    expect(read.dump().nodes.map((node) => node.addr)).toEqual(['.', 'c.ts']);
    expect(files()).toEqual(before);
  });

  it('follows a writer that comes and goes after the reader was opened', () => {
    closeWriter(writer());
    const read = reader();
    expect(read.dump().nodes).toEqual([]);
    const store = writer();
    fill(store);
    expect(read.dump()).toEqual(store.dump());
    closeWriter(store);
    expect(files()).toEqual(['index.db']);
    expect(read.getMeta('k')).toBe('v');
    expect(files()).toEqual(['index.db']);
  });

  it('does not keep a writer from removing its log', () => {
    const store = writer();
    fill(store);
    const read = reader();
    read.dump();
    closeWriter(store);
    expect(files()).toEqual(['index.db']);
  });

  it('refuses to read once it is closed or the database is gone', () => {
    closeWriter(writer());
    const read = openStoreReadOnly(dbPath)!;
    const other = reader();
    read.close();
    expect(() => read.dump()).toThrow(/closed/);
    rmSync(dbPath);
    expect(() => other.dump()).toThrow(/gone/);
    expect(files()).toEqual([]);
  });
});
