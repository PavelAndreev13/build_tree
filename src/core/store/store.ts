import { accessSync, constants, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { moduleAddress } from '../address.ts';
import { DatabaseSync } from '../sqlite.ts';
import type {
  ApplyStats,
  EdgeKind,
  EdgeRecord,
  FileFacts,
  FileRow,
  GraphSnapshot,
  IndexStore,
  ModuleFact,
  NodeKind,
  NodeRecord,
  Part,
  Provenance,
} from '../types.ts';
import { SCHEMA, SCHEMA_VERSION } from './schema.ts';

const VERSION_KEY = 'schema_version';

/** SQLITE_CORRUPT and SQLITE_NOTADB. */
const DAMAGE_CODES: ReadonlySet<number> = new Set([11, 26]);

/** The index cannot be read, only rebuilt. */
export class SchemaVersionError extends Error {
  constructor() {
    super('the index was written by another version; run the index command again');
  }
}

/** SQLite vouches for its own structures only. This is about what its rows hold: nothing here can have written it. */
export class DamagedRowsError extends Error {
  constructor(options?: ErrorOptions) {
    super('the rows of the index are damaged', options);
  }
}

/** Whether the index is malformed or no database at all: it can only be built again. */
export function isDamaged(error: unknown): boolean {
  if (error instanceof DamagedRowsError) return true;
  const code = (error as { errcode?: unknown } | null)?.errcode;
  // The lowest byte of an extended result code is the primary one.
  return typeof code === 'number' && DAMAGE_CODES.has(code & 0xff);
}

export function removeDatabase(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(dbPath + suffix, { force: true });
}

export type ReadOnlyStore = Pick<IndexStore, 'fileRows' | 'allFacts' | 'dump' | 'getMeta' | 'close'>;

export interface WritableStore extends IndexStore {
  /** Whether opening replaced an index of another schema version with an empty one. */
  readonly recreated: boolean;
}

/** An FTS5 table with external content does not follow its content table by itself. */
const NAMES_SYNC = `
CREATE TRIGGER names_insert AFTER INSERT ON nodes BEGIN
  INSERT INTO names(rowid, name) VALUES (new.nid, new.name);
END;
CREATE TRIGGER names_delete AFTER DELETE ON nodes BEGIN
  INSERT INTO names(names, rowid, name) VALUES ('delete', old.nid, old.name);
END;
CREATE TRIGGER names_update AFTER UPDATE OF name ON nodes WHEN old.name IS NOT new.name BEGIN
  INSERT INTO names(names, rowid, name) VALUES ('delete', old.nid, old.name);
  INSERT INTO names(rowid, name) VALUES (new.nid, new.name);
END;
`;

/** A node as its row holds it, except that the parent is still an address. */
interface NodeValues {
  addr: string;
  parent: string | null;
  kind: NodeKind;
  tag: string;
  name: string;
  sig: string;
  doc: string;
  doc_file: string | null;
  doc_line: number | null;
  l0: number | null;
  l1: number | null;
  loc: number | null;
  parts: string | null;
}

interface NodeRow extends Omit<NodeValues, 'parent'> {
  nid: number;
  parent: number | null;
}

interface EdgeRow {
  id: number;
  src: number;
  dst: number | null;
  kind: EdgeKind;
  prov: Provenance;
  file: number;
  line: number;
  flags: number;
  detail: string;
}

interface ModuleRow {
  nid: number;
  root: string;
  eco: string;
  manifest: string;
  deps: string;
}

const COMPARED = ['parent', 'kind', 'tag', 'name', 'sig', 'doc', 'doc_file', 'doc_line', 'l0', 'l1', 'loc', 'parts'] as const;

/**
 * What comes back from the database as it went in. UTF-8, in which SQLite stores a text, has no unpaired surrogates, and
 * Node 24 reads a text only up to its first NUL. Such a row would look changed and be written again in every run.
 */
function storable(text: string): string {
  return text.replace(/[\0\p{Cs}]/gu, '\uFFFD');
}

/** Plain code unit order: it must not depend on a locale or on the byte order of the database. */
function compare(a: string | number, b: string | number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareEdges(a: EdgeRecord, b: EdgeRecord): number {
  return (
    compare(a.src, b.src) ||
    compare(a.kind, b.kind) ||
    compare(a.dst ?? '', b.dst ?? '') ||
    compare(a.file, b.file) ||
    compare(a.line, b.line) ||
    compare(a.flags, b.flags) ||
    compare(a.detail, b.detail) ||
    compare(a.prov, b.prov)
  );
}

/** Identity of an edge: the whole tuple. */
function edgeKey(e: EdgeRecord): string {
  return JSON.stringify([e.src, e.dst, e.kind, e.prov, e.file, e.line, e.flags, e.detail]);
}

function nodeValues(node: NodeRecord): NodeValues {
  return {
    addr: node.addr,
    parent: node.parent,
    kind: node.kind,
    tag: storable(node.tag),
    name: storable(node.name),
    sig: storable(node.sig),
    doc: storable(node.doc),
    doc_file: node.docFile,
    doc_line: node.docLine,
    l0: node.l0,
    l1: node.l1,
    loc: node.loc,
    parts: node.parts && JSON.stringify(node.parts.map(({ l0, l1, sig }) => ({ l0, l1, sig }))),
  };
}

/** Check that the graph refers only to its own nodes, and order the nodes so that a parent precedes its children. */
function checkGraph(graph: GraphSnapshot): {
  nodes: NodeValues[];
  edges: Map<string, EdgeRecord>;
  modules: Map<string, ModuleFact>;
} {
  const byAddr = new Map<string, NodeRecord>();
  for (const node of graph.nodes) {
    if (byAddr.has(node.addr)) throw new Error(`two nodes have the address ${node.addr}`);
    byAddr.set(node.addr, node);
  }

  for (const { addr, docFile } of graph.nodes) {
    if (docFile !== null && !byAddr.has(docFile)) throw new Error(`file ${docFile} with the description of ${addr} is not among the nodes`);
  }

  const placed = new Set<string>();
  const nodes: NodeValues[] = [];
  for (const node of graph.nodes) {
    const chain: NodeRecord[] = [];
    const seen = new Set<string>();
    let current = node;
    while (!placed.has(current.addr)) {
      if (seen.has(current.addr)) throw new Error(`parent cycle at node ${current.addr}`);
      seen.add(current.addr);
      chain.push(current);
      if (current.parent === null) break;
      const parent = byAddr.get(current.parent);
      if (!parent) throw new Error(`parent ${current.parent} of node ${current.addr} is not among the nodes`);
      current = parent;
    }
    for (const next of chain.reverse()) {
      placed.add(next.addr);
      nodes.push(nodeValues(next));
    }
  }

  const edges = new Map<string, EdgeRecord>();
  for (const raw of graph.edges) {
    for (const [role, addr] of [['src', raw.src], ['dst', raw.dst], ['file', raw.file]] as const) {
      if (addr !== null && !byAddr.has(addr)) throw new Error(`edge ${role} ${addr} is not among the nodes`);
    }
    const edge = { ...raw, detail: storable(raw.detail) };
    edges.set(edgeKey(edge), edge);
  }

  // Two manifests may declare one name, but the table has one row per node: the first in this order wins.
  const modules = new Map<string, ModuleFact>();
  const ordered = [...graph.modules].sort(
    (a, b) => compare(a.root, b.root) || compare(a.eco, b.eco) || compare(a.manifest, b.manifest),
  );
  for (const module of ordered) {
    const addr = moduleAddress(module.name);
    if (!byAddr.has(addr)) throw new Error(`module ${addr} is not among the nodes`);
    if (!modules.has(addr)) modules.set(addr, module);
  }

  return { nodes, edges, modules };
}

/** 'other' is anything that is neither a fresh database nor one written by this schema version. */
function schemaState(db: DatabaseSync): 'empty' | 'current' | 'other' {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
  if (tables.length === 0) return 'empty';
  if (!tables.some((table) => table['name'] === 'meta')) return 'other';
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(VERSION_KEY);
  return row?.['value'] === String(SCHEMA_VERSION) ? 'current' : 'other';
}

/** SQLite would give its log the permissions of a read-only database, and no later run could write to that log or remove it. */
function refuseReadOnly(dbPath: string): void {
  const may = (mode: number): boolean => {
    try {
      accessSync(dbPath, mode);
      return true;
    } catch {
      return false;
    }
  };
  if (may(constants.R_OK) && !may(constants.W_OK)) throw new Error(`attempt to write a readonly database: ${dbPath}`);
}

function openDatabase(dbPath: string): { db: DatabaseSync; recreated: boolean } {
  mkdirSync(dirname(dbPath), { recursive: true });
  refuseReadOnly(dbPath);
  let db = new DatabaseSync(dbPath, { timeout: 5_000 });
  try {
    let state = schemaState(db);
    const recreated = state === 'other';
    if (recreated) {
      db.close();
      removeDatabase(dbPath);
      db = new DatabaseSync(dbPath, { timeout: 5_000 });
      state = 'empty';
    }
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
    if (state === 'empty') {
      // One transaction: a database either has the whole schema with its version or nothing.
      db.exec('BEGIN IMMEDIATE');
      db.exec(SCHEMA);
      db.exec(NAMES_SYNC);
      db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run(VERSION_KEY, String(SCHEMA_VERSION));
      db.exec('COMMIT');
    }
    return { db, recreated };
  } catch (error) {
    // The caller may want to delete the files.
    if (db.isOpen) db.close();
    throw error;
  }
}

function selectNodes(db: DatabaseSync): NodeRow[] {
  return db
    .prepare(`SELECT nid, addr, ${COMPARED.join(', ')} FROM nodes`)
    .all() as unknown as NodeRow[];
}

function selectEdges(db: DatabaseSync): EdgeRow[] {
  return db
    .prepare('SELECT rowid AS id, src, dst, kind, prov, file, line, flags, detail FROM leaf_edges')
    .all() as unknown as EdgeRow[];
}

function edgeRecord(row: EdgeRow, addrOf: Map<number, string>): EdgeRecord {
  return {
    src: addrOf.get(row.src)!,
    dst: row.dst === null ? null : addrOf.get(row.dst)!,
    kind: row.kind,
    prov: row.prov,
    file: addrOf.get(row.file)!,
    line: row.line,
    flags: row.flags,
    detail: row.detail,
  };
}

function storedJson(text: unknown): unknown {
  try {
    return JSON.parse(text as string);
  } catch (error) {
    throw new DamagedRowsError({ cause: error });
  }
}

function storedFacts(text: unknown): FileFacts {
  const facts = storedJson(text) as FileFacts | null;
  if (![facts?.defs, facts?.imports, facts?.exports, facts?.refs].every(Array.isArray)) throw new DamagedRowsError();
  return facts!;
}

/** The reading methods, shared by both kinds of store. */
function reading(db: DatabaseSync): Omit<ReadOnlyStore, 'close'> {
  return {
    fileRows() {
      const select = db.prepare('SELECT path, size, mtime_ns, hash, lang, grammar_ver FROM files');
      select.setReadBigInts(true);
      return new Map(
        select.all().map((row) => {
          const file: FileRow = {
            path: row['path'] as string,
            size: Number(row['size']),
            mtimeNs: row['mtime_ns'] as bigint,
            hash: row['hash'] as string,
            lang: row['lang'] as string,
            ver: row['grammar_ver'] as string,
          };
          return [file.path, file];
        }),
      );
    },

    allFacts() {
      const rows = db.prepare('SELECT path, facts FROM file_facts ORDER BY path').all();
      return new Map(rows.map((row) => [row['path'] as string, storedFacts(row['facts'])]));
    },

    dump() {
      const rows = selectNodes(db);
      const addrOf = new Map(rows.map((row) => [row.nid, row.addr]));
      const nodes = rows.map(({ nid: _, parent, parts, doc_file: docFile, doc_line: docLine, ...row }): NodeRecord => ({
        ...row,
        docFile,
        docLine,
        parent: parent === null ? null : addrOf.get(parent)!,
        parts: parts === null ? null : (storedJson(parts) as Part[]),
      }));
      return {
        nodes: nodes.sort((a, b) => compare(a.addr, b.addr)),
        edges: selectEdges(db)
          .map((row) => edgeRecord(row, addrOf))
          .sort(compareEdges),
      };
    },

    getMeta(key) {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
      return row ? (row['value'] as string) : null;
    },
  };
}

/** Open the index for writing, creating it, or rebuilding it from nothing when another schema version wrote it. */
export function openStore(dbPath: string): WritableStore {
  const { db, recreated } = openDatabase(dbPath);

  function transaction<T>(fn: () => T): T {
    const nested = db.isTransaction;
    db.exec(nested ? 'SAVEPOINT nested' : 'BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec(nested ? 'RELEASE nested' : 'COMMIT');
      return result;
    } catch (error) {
      try {
        // SQLite ends the transaction on its own after some errors, such as a full disk.
        if (db.isTransaction) db.exec(nested ? 'ROLLBACK TO nested; RELEASE nested' : 'ROLLBACK');
      } catch {
        // A savepoint that could not be released is gone all the same. The first error tells what is wrong.
      }
      throw error;
    }
  }

  function applyGraph(graph: GraphSnapshot): ApplyStats {
    const wanted = checkGraph(graph);
    return transaction(() => {
      const stats: ApplyStats = { nodesAdded: 0, nodesChanged: 0, nodesRemoved: 0, edgesAdded: 0, edgesRemoved: 0 };
      const oldRows = selectNodes(db);
      const addrOf = new Map(oldRows.map((row) => [row.nid, row.addr]));
      const oldByAddr = new Map(oldRows.map((row) => [row.addr, row]));

      // Edges go first: they are matched by address, and a new node may take over the row id of a removed one.
      const missing = new Map(wanted.edges);
      const deleteEdge = db.prepare('DELETE FROM leaf_edges WHERE rowid = ?');
      for (const row of selectEdges(db)) {
        if (missing.delete(edgeKey(edgeRecord(row, addrOf)))) continue;
        deleteEdge.run(row.id);
        stats.edgesRemoved++;
      }

      const nidOf = new Map<string, number>();
      for (const node of wanted.nodes) {
        const old = oldByAddr.get(node.addr);
        if (old) nidOf.set(node.addr, old.nid);
      }

      const deleteModule = db.prepare('DELETE FROM modules WHERE nid = ?');
      const deleteNode = db.prepare('DELETE FROM nodes WHERE nid = ?');
      for (const row of oldRows) {
        if (nidOf.has(row.addr)) continue;
        deleteModule.run(row.nid);
        deleteNode.run(row.nid);
        stats.nodesRemoved++;
      }

      const insertNode = db.prepare(`INSERT INTO nodes(addr, ${COMPARED.join(', ')}) VALUES (?${', ?'.repeat(COMPARED.length)})`);
      const updateNode = db.prepare(
        `UPDATE nodes SET ${COMPARED.map((column) => `${column} = ?`).join(', ')} WHERE nid = ?`,
      );
      for (const node of wanted.nodes) {
        const parent = node.parent === null ? null : nidOf.get(node.parent)!;
        const values = COMPARED.map((column) => (column === 'parent' ? parent : node[column]));
        const old = oldByAddr.get(node.addr);
        if (!old) {
          nidOf.set(node.addr, Number(insertNode.run(node.addr, ...values).lastInsertRowid));
          stats.nodesAdded++;
          continue;
        }
        const oldParent = old.parent === null ? null : addrOf.get(old.parent)!;
        if (COMPARED.every((column) => node[column] === (column === 'parent' ? oldParent : old[column]))) continue;
        updateNode.run(...values, old.nid);
        stats.nodesChanged++;
      }

      const insertEdge = db.prepare(
        'INSERT INTO leaf_edges(src, dst, kind, prov, file, line, flags, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const e of missing.values()) {
        const dst = e.dst === null ? null : nidOf.get(e.dst)!;
        insertEdge.run(nidOf.get(e.src)!, dst, e.kind, e.prov, nidOf.get(e.file)!, e.line, e.flags, e.detail);
        stats.edgesAdded++;
      }

      const oldModules = new Map(
        (db.prepare('SELECT nid, root, eco, manifest, deps FROM modules').all() as unknown as ModuleRow[]).map(
          (row) => [row.nid, row],
        ),
      );
      const putModule = db.prepare('INSERT OR REPLACE INTO modules(nid, root, eco, manifest, deps) VALUES (?, ?, ?, ?, ?)');
      for (const [addr, { root, eco, manifest, deps }] of wanted.modules) {
        const nid = nidOf.get(addr)!;
        const old = oldModules.get(nid);
        oldModules.delete(nid);
        const json = JSON.stringify(deps);
        if (old && old.root === root && old.eco === eco && old.manifest === manifest && old.deps === json) continue;
        putModule.run(nid, root, eco, manifest, json);
      }
      for (const nid of oldModules.keys()) deleteModule.run(nid);

      return stats;
    });
  }

  return {
    ...reading(db),
    recreated,

    putFile(row: FileRow, facts: FileFacts) {
      transaction(() => {
        db.prepare(
          'INSERT OR REPLACE INTO files(path, size, mtime_ns, hash, lang, grammar_ver, err) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(row.path, row.size, row.mtimeNs, row.hash, row.lang, row.ver, facts.errors);
        db.prepare('INSERT OR REPLACE INTO file_facts(path, facts) VALUES (?, ?)').run(row.path, JSON.stringify(facts));
      });
    },

    touchFile(path, size, mtimeNs) {
      db.prepare('UPDATE files SET size = ?, mtime_ns = ? WHERE path = ?').run(size, mtimeNs, path);
    },

    removeFile(path) {
      transaction(() => {
        db.prepare('DELETE FROM files WHERE path = ?').run(path);
        db.prepare('DELETE FROM file_facts WHERE path = ?').run(path);
      });
    },

    applyGraph,

    setMeta(key, value) {
      db.prepare(
        'INSERT INTO meta(key, value) VALUES (?, ?) ' +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value IS NOT excluded.value',
      ).run(key, value);
    },

    transaction,

    close() {
      db.close();
    },
  };
}

/** Changes whenever a writer has touched the database file itself; null when there is none. */
function fingerprint(dbPath: string): string | null {
  const stat = statSync(dbPath, { bigint: true, throwIfNoEntry: false });
  return stat?.isFile() ? `${stat.ino}:${stat.size}:${stat.mtimeNs}` : null;
}

/**
 * Run `fn` on one committed state of the index. Null when there is no database, or a blank one.
 *
 * An ordinary read-only connection creates the -wal and -shm files of a WAL database when they are missing, and
 * cannot remove them. An immutable one creates nothing, but it does not see the log and takes no lock. So the
 * ordinary one is used while the log exists. Without a log the database file holds everything that was committed,
 * and a writer that starts during an immutable read gives itself away by changing that file.
 * What this does not cover: SQLite still adds a file when a log lies there without its -shm, or when the last writer
 * removes the log right after the check. The next writer cleans that up.
 */
function readCommitted<T>(dbPath: string, fn: (db: DatabaseSync) => T): { value: T } | null {
  for (;;) {
    const before = fingerprint(dbPath);
    if (before === null) return null;
    const url = pathToFileURL(dbPath);
    const hasLog = existsSync(`${dbPath}-wal`);
    if (!hasLog) url.searchParams.set('immutable', '1');
    const isStable = (): boolean => hasLog || fingerprint(dbPath) === before;
    try {
      const result = readOnce(url, fn);
      if (isStable()) return result;
    } catch (error) {
      if (isStable()) throw error;
    }
  }
}

function readOnce<T>(url: URL, fn: (db: DatabaseSync) => T): { value: T } | null {
  const db = new DatabaseSync(url, { readOnly: true, timeout: 5_000 });
  try {
    // One transaction: the statements of `fn` must all see the same commit.
    db.exec('BEGIN');
    const state = schemaState(db);
    if (state === 'empty') return null;
    if (state === 'other') throw new SchemaVersionError();
    return { value: fn(db) };
  } finally {
    db.close();
  }
}

/**
 * Open the index for reading, or return null when there is no database or nothing was ever written to it.
 * Creates, migrates and deletes nothing. Each call of a method reads the state committed last at that time, over
 * a connection of its own: one kept open would stop a writer from removing its log.
 */
export function openStoreReadOnly(dbPath: string): ReadOnlyStore | null {
  if (!readCommitted(dbPath, () => null)) return null;

  let closed = false;
  function read<T>(fn: (from: Omit<ReadOnlyStore, 'close'>) => T): T {
    if (closed) throw new Error('the index is closed');
    const result = readCommitted(dbPath, (db) => fn(reading(db)));
    if (!result) throw new Error('the index is gone');
    return result.value;
  }

  return {
    fileRows: () => read((from) => from.fileRows()),
    allFacts: () => read((from) => from.allFacts()),
    dump: () => read((from) => from.dump()),
    getMeta: (key) => read((from) => from.getMeta(key)),
    close() {
      closed = true;
    },
  };
}
