import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { moduleAddress, symbolAddress } from '../../src/core/address.ts';
import { SCHEMA_VERSION } from '../../src/core/store/schema.ts';
import { openStore } from '../../src/core/store/store.ts';
import type { EdgeRecord, FileFacts, FileRow, GraphSnapshot, IndexStore, NodeRecord } from '../../src/core/types.ts';

let dir: string;
let dbPath: string;
let store: IndexStore;
let readers: DatabaseSync[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'store-test-'));
  dbPath = join(dir, 'state', 'index.db');
  store = openStore(dbPath);
  readers = [];
});

afterEach(() => {
  for (const db of readers) db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A second connection, as a reader of the index would open it. */
function reader(): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  readers.push(db);
  return db;
}

function node(addr: string, parent: string | null, extra: Partial<NodeRecord> = {}): NodeRecord {
  return {
    addr,
    parent,
    kind: 'member',
    tag: '',
    name: addr,
    sig: '',
    doc: '',
    docFile: null,
    docLine: null,
    l0: null,
    l1: null,
    loc: null,
    parts: null,
    ...extra,
  };
}

function edge(src: string, dst: string | null, extra: Partial<EdgeRecord> = {}): EdgeRecord {
  return { src, dst, kind: 'uses', prov: 'heuristic', file: 'src/a.ts', line: 1, flags: 0, detail: '', ...extra };
}

const A = 'src/a.ts';
const B = 'src/b.ts';
const SESSION = symbolAddress(A, 'Session');
const REFRESH = symbolAddress(A, 'Session.refresh');
const HELPER = symbolAddress(B, 'helper');
const CORE = moduleAddress('core');
const REACT = moduleAddress('react');

function sample(): GraphSnapshot {
  return {
    // Children before parents on purpose: the store has to order the inserts itself.
    nodes: [
      node(REFRESH, SESSION, {
        tag: 'method',
        name: 'refresh',
        sig: 'refresh(): void',
        doc: 'Refresh the session.',
        l0: 3,
        l1: 5,
        parts: [{ l0: 7, l1: 9, sig: 'refresh(force: boolean): void' }],
      }),
      node(SESSION, A, { kind: 'type', tag: 'class', name: 'Session', sig: 'class Session', l0: 1, l1: 10 }),
      node(HELPER, B, { tag: 'function', name: 'helper', l0: 1, l1: 2 }),
      node(A, 'src', { kind: 'file', tag: 'typescript', name: 'a.ts', loc: 10 }),
      node(B, 'src', { kind: 'file', tag: 'typescript', name: 'b.ts', loc: 2 }),
      node('src', '.', { kind: 'dir', name: 'src', doc: 'Sessions and their helpers.', docFile: A, docLine: 2 }),
      node(CORE, '.', { kind: 'module', tag: 'npm', name: 'core' }),
      node(REACT, '.', { kind: 'external', name: 'react' }),
      node('.', null, { kind: 'repo', name: '.' }),
    ],
    edges: [
      edge(A, B, { kind: 'imports', prov: 'resolved', line: 1 }),
      edge(A, REACT, { kind: 'imports', prov: 'syntax', line: 2 }),
      edge(A, null, { kind: 'imports', line: 3, detail: './missing' }),
      edge(SESSION, null, { kind: 'inherits', prov: 'syntax', line: 1, detail: 'Base' }),
      edge(REFRESH, HELPER, { line: 4 }),
    ],
    modules: [{ name: 'core', root: '', eco: 'npm', manifest: 'package.json', deps: ['react'] }],
  };
}

function compare(a: string | number, b: string | number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The order the store promises for a dump, written independently of the store. */
function canonical(graph: GraphSnapshot): { nodes: NodeRecord[]; edges: EdgeRecord[] } {
  return {
    nodes: [...graph.nodes].sort((a, b) => compare(a.addr, b.addr)),
    edges: [...graph.edges].sort(
      (a, b) =>
        compare(a.src, b.src) ||
        compare(a.kind, b.kind) ||
        compare(a.dst ?? '', b.dst ?? '') ||
        compare(a.file, b.file) ||
        compare(a.line, b.line) ||
        compare(a.flags, b.flags) ||
        compare(a.detail, b.detail),
    ),
  };
}

function nids(): Map<string, number> {
  const rows = reader().prepare('SELECT addr, nid FROM nodes').all() as { addr: string; nid: number }[];
  return new Map(rows.map((r) => [r.addr, r.nid]));
}

function moduleRows(): { addr: string; root: string; eco: string; manifest: string; deps: string }[] {
  const rows = reader()
    .prepare('SELECT n.addr, m.root, m.eco, m.manifest, m.deps FROM modules m JOIN nodes n USING (nid) ORDER BY n.addr')
    .all();
  return rows.map((r) => ({ ...r })) as ReturnType<typeof moduleRows>;
}

describe('openStore', () => {
  it('creates the directory and the database in WAL mode and records the schema version', () => {
    expect(existsSync(dbPath)).toBe(true);
    expect({ ...reader().prepare('PRAGMA journal_mode').get() }).toEqual({ journal_mode: 'wal' });
    expect(store.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
  });

  it('keeps the data when an index of the same schema version is opened again', () => {
    store.applyGraph(sample());
    store.setMeta('k', 'v');
    store.close();
    store = openStore(dbPath);
    expect(store.dump()).toEqual(canonical(sample()));
    expect(store.getMeta('k')).toBe('v');
  });

  it('rebuilds from scratch an index written by another schema version', () => {
    store.applyGraph(sample());
    store.putFile(fileRow(A), facts());
    store.setMeta('k', 'v');
    store.setMeta('schema_version', String(SCHEMA_VERSION + 1));
    store.close();
    store = openStore(dbPath);
    expect(store.dump()).toEqual({ nodes: [], edges: [] });
    expect(store.fileRows().size).toBe(0);
    expect(store.getMeta('k')).toBeNull();
    expect(store.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
  });
});

describe('meta', () => {
  it('returns null for a missing key and the last written value otherwise', () => {
    expect(store.getMeta('missing')).toBeNull();
    store.setMeta('k', 'one');
    store.setMeta('k', 'two');
    expect(store.getMeta('k')).toBe('two');
  });
});

function fileRow(path: string, extra: Partial<FileRow> = {}): FileRow {
  return { path, size: 120, mtimeNs: 1_766_000_000_123_456_789n, hash: 'h1', lang: 'typescript', ver: 'v1', ...extra };
}

function facts(extra: Partial<FileFacts> = {}): FileFacts {
  return {
    v: 1,
    lang: 'typescript',
    loc: 10,
    errors: 0,
    defs: [
      {
        kind: 'type',
        tag: 'class',
        name: 'Session',
        sym: 'Session',
        parent: -1,
        l0: 1,
        l1: 10,
        sig: 'class Session extends Base',
        doc: 'A session.',
        bases: [{ name: 'Base', rel: 'inherits', line: 1 }],
        parts: [{ l0: 11, l1: 12, sig: 'x' }],
        flags: 1,
      },
    ],
    imports: [{ line: 1, spec: './b', names: [{ name: 'b', alias: 'c', typeOnly: true }], flags: 0 }],
    exports: [{ name: 'default', local: 'Session', line: 10 }],
    refs: [{ name: 'Client', qual: 'http', line: 4, from: 0 }],
    ...extra,
  };
}

describe('files and facts', () => {
  it('returns rows and facts exactly as they were put', () => {
    const emptyFacts = facts({ lang: '', loc: 0, note: 'binary', defs: [], imports: [], exports: [], refs: [] });
    store.putFile(fileRow(A), facts());
    store.putFile(fileRow('док/файл 🙂.bin', { lang: '', ver: '' }), emptyFacts);
    expect(store.fileRows().get(A)).toEqual(fileRow(A));
    expect(store.fileRows().size).toBe(2);
    expect(store.allFacts()).toEqual(
      new Map([
        [A, facts()],
        ['док/файл 🙂.bin', emptyFacts],
      ]),
    );
  });

  it('stores the error count and the extractor version in the files table', () => {
    store.putFile(fileRow(A, { ver: 'v7' }), facts({ errors: 3 }));
    expect({ ...reader().prepare('SELECT err, grammar_ver FROM files').get() }).toEqual({ err: 3, grammar_ver: 'v7' });
  });

  it('keeps a modification time that does not fit in a JavaScript number', () => {
    const mtimeNs = 2n ** 62n + 1n;
    store.putFile(fileRow(A, { mtimeNs }), facts());
    expect(store.fileRows().get(A)!.mtimeNs).toBe(mtimeNs);
    store.touchFile(A, 121, mtimeNs + 2n);
    expect(store.fileRows().get(A)).toEqual(fileRow(A, { size: 121, mtimeNs: mtimeNs + 2n }));
  });

  it('replaces the row and the facts of a file that is put again', () => {
    store.putFile(fileRow(A), facts());
    store.putFile(fileRow(A, { hash: 'h2' }), facts({ loc: 11 }));
    expect(store.fileRows().get(A)!.hash).toBe('h2');
    expect(store.allFacts()).toEqual(new Map([[A, facts({ loc: 11 })]]));
  });

  it('touchFile keeps the facts', () => {
    store.putFile(fileRow(A), facts());
    store.touchFile(A, 5, 6n);
    expect(store.allFacts().get(A)).toEqual(facts());
  });

  it('removeFile forgets the row and the facts', () => {
    store.putFile(fileRow(A), facts());
    store.putFile(fileRow(B), facts());
    store.removeFile(A);
    expect([...store.fileRows().keys()]).toEqual([B]);
    expect([...store.allFacts().keys()]).toEqual([B]);
  });

  it('writes the row and the facts in one transaction', () => {
    reader().exec("CREATE TRIGGER refuse BEFORE INSERT ON file_facts BEGIN SELECT RAISE(ABORT, 'refused'); END");
    expect(() => store.putFile(fileRow(A), facts())).toThrow('refused');
    expect(store.fileRows().size).toBe(0);
  });
});

describe('transaction', () => {
  it('commits and returns the result of the function', () => {
    expect(
      store.transaction(() => {
        store.setMeta('k', 'v');
        return 7;
      }),
    ).toBe(7);
    expect({ ...reader().prepare("SELECT value FROM meta WHERE key = 'k'").get() }).toEqual({ value: 'v' });
  });

  it('rolls everything back when the function throws, including nested writes', () => {
    expect(() =>
      store.transaction(() => {
        store.putFile(fileRow(A), facts());
        store.applyGraph(sample());
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(store.fileRows().size).toBe(0);
    expect(store.dump()).toEqual({ nodes: [], edges: [] });
  });

  it('undoes only the inner transaction when the outer one catches its error', () => {
    store.transaction(() => {
      store.setMeta('outer', '1');
      expect(() =>
        store.transaction(() => {
          store.setMeta('inner', '1');
          throw new Error('boom');
        }),
      ).toThrow('boom');
    });
    expect(store.getMeta('outer')).toBe('1');
    expect(store.getMeta('inner')).toBeNull();
  });
});

describe('applyGraph and dump', () => {
  it('returns the applied graph sorted, with addresses instead of row ids', () => {
    const stats = store.applyGraph(sample());
    expect(stats).toEqual({ nodesAdded: 9, nodesChanged: 0, nodesRemoved: 0, edgesAdded: 5, edgesRemoved: 0 });
    expect(store.dump()).toEqual(canonical(sample()));
  });

  it('orders addresses by string comparison, not by the byte order of the database', () => {
    const graph: GraphSnapshot = {
      nodes: [node('.', null), node('\u{1F642}', '.'), node('\uFF21', '.'), node('%40x', '.')],
      edges: [],
      modules: [],
    };
    store.applyGraph(graph);
    expect(store.dump().nodes.map((n) => n.addr)).toEqual(['%40x', '.', '\u{1F642}', '\uFF21']);
  });

  it('stores parent, src, dst and file as row ids', () => {
    store.applyGraph(sample());
    const ids = nids();
    const db = reader();
    expect({ ...db.prepare('SELECT parent FROM nodes WHERE addr = ?').get(REFRESH) }).toEqual({
      parent: ids.get(SESSION),
    });
    expect({ ...db.prepare('SELECT src, dst, file FROM leaf_edges WHERE line = 4').get() }).toEqual({
      src: ids.get(REFRESH),
      dst: ids.get(HELPER),
      file: ids.get(A),
    });
  });

  it('stores an unresolved edge with a null dst', () => {
    store.applyGraph(sample());
    const row = reader().prepare("SELECT dst FROM leaf_edges WHERE detail = './missing'").get();
    expect({ ...row }).toEqual({ dst: null });
  });

  it('keeps the row id of every node that stays', () => {
    store.applyGraph(sample());
    const before = nids();
    const graph = sample();
    graph.nodes.find((n) => n.addr === REFRESH)!.sig = 'refresh(): boolean';
    graph.nodes.push(node(symbolAddress(B, 'other'), B));
    const stats = store.applyGraph(graph);
    expect(stats).toEqual({ nodesAdded: 1, nodesChanged: 1, nodesRemoved: 0, edgesAdded: 0, edgesRemoved: 0 });
    const after = nids();
    for (const [addr, nid] of before) expect(after.get(addr)).toBe(nid);
    expect(store.dump()).toEqual(canonical(graph));
  });

  it('counts a change of any stored field of a node', () => {
    store.applyGraph(sample());
    const changes: Partial<NodeRecord>[] = [
      { parent: A },
      { kind: 'ext' },
      { tag: 'getter' },
      { name: 'renew' },
      { sig: 's' },
      { doc: 'd' },
      { docFile: B },
      { docLine: 7 },
      { l0: 4 },
      { l1: null },
      { loc: 1 },
      { parts: [] },
      { parts: [{ l0: 7, l1: 9, sig: 'other' }] },
    ];
    const graph = sample();
    for (const change of changes) {
      Object.assign(graph.nodes.find((n) => n.addr === REFRESH)!, change);
      expect(store.applyGraph(graph).nodesChanged).toBe(1);
      expect(store.dump()).toEqual(canonical(graph));
    }
  });

  it('moves a node under a parent that is added by the same call', () => {
    store.applyGraph(sample());
    const graph = sample();
    const box = symbolAddress(A, 'Box');
    graph.nodes.unshift(node(box, A));
    graph.nodes.find((n) => n.addr === REFRESH)!.parent = box;
    store.applyGraph(graph);
    expect(store.dump()).toEqual(canonical(graph));
  });

  it('removes a node together with its edges', () => {
    store.applyGraph(sample());
    const graph = sample();
    graph.nodes = graph.nodes.filter((n) => n.addr !== REFRESH);
    graph.edges = graph.edges.filter((e) => e.src !== REFRESH);
    const stats = store.applyGraph(graph);
    expect(stats).toEqual({ nodesAdded: 0, nodesChanged: 0, nodesRemoved: 1, edgesAdded: 0, edgesRemoved: 1 });
    expect(store.dump()).toEqual(canonical(graph));
    expect({ ...reader().prepare('SELECT count(*) AS c FROM leaf_edges').get() }).toEqual({ c: 4 });
  });

  it('stays correct when a new node takes the row id of a removed one', () => {
    const before: GraphSnapshot = {
      nodes: [node('.', null), node('a', '.'), node('old', '.')],
      edges: [edge('a', 'old', { file: 'a' })],
      modules: [],
    };
    const after: GraphSnapshot = {
      nodes: [node('.', null), node('a', '.'), node('new', '.')],
      edges: [edge('a', 'new', { file: 'a' })],
      modules: [],
    };
    store.applyGraph(before);
    const stats = store.applyGraph(after);
    expect(stats).toEqual({ nodesAdded: 1, nodesChanged: 0, nodesRemoved: 1, edgesAdded: 1, edgesRemoved: 1 });
    expect(store.dump()).toEqual(canonical(after));
  });

  it('compares edges as whole tuples', () => {
    store.applyGraph(sample());
    const changes: Partial<EdgeRecord>[] = [
      { src: B },
      { dst: null },
      { kind: 'calls' },
      { prov: 'resolved' },
      { file: B },
      { line: 99 },
      { flags: 2 },
      { detail: 'd' },
    ];
    const graph = sample();
    for (const change of changes) {
      Object.assign(graph.edges.at(-1)!, change);
      expect(store.applyGraph(graph)).toMatchObject({ edgesAdded: 1, edgesRemoved: 1 });
      expect(store.dump()).toEqual(canonical(graph));
    }
  });

  it('keeps both edges when two differ in one field only', () => {
    const graph = sample();
    graph.edges.push(edge(REFRESH, HELPER, { line: 4, prov: 'resolved' }));
    expect(store.applyGraph(graph).edgesAdded).toBe(6);
    expect(store.dump().edges).toHaveLength(6);
  });

  it('never stores identical tuples twice', () => {
    const graph = sample();
    graph.edges.push(...sample().edges);
    expect(store.applyGraph(graph).edgesAdded).toBe(5);
    expect(store.applyGraph(graph)).toMatchObject({ edgesAdded: 0, edgesRemoved: 0 });
    expect(store.dump()).toEqual(canonical(sample()));
  });

  it('writes nothing when the graph is the same', () => {
    store.applyGraph(sample());
    const db = reader();
    const version = () => (db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version;
    const before = version();

    const again = sample();
    again.nodes.reverse();
    again.edges.reverse();
    again.nodes.find((n) => n.addr === REFRESH)!.parts = [{ sig: 'refresh(force: boolean): void', l1: 9, l0: 7 }];
    const stats = store.applyGraph(again);
    expect(stats).toEqual({ nodesAdded: 0, nodesChanged: 0, nodesRemoved: 0, edgesAdded: 0, edgesRemoved: 0 });
    expect(version()).toBe(before);

    again.nodes[0]!.doc = 'changed';
    store.applyGraph(again);
    expect(version()).not.toBe(before);
  });

  it('stores U+FFFD in place of what may not come back from the database, and so writes nothing for an unchanged graph', () => {
    const graphWith = (text: string): GraphSnapshot => {
      const graph = sample();
      Object.assign(graph.nodes[0]!, { tag: text, name: text, sig: text, doc: text });
      graph.edges[2]!.detail = text;
      return graph;
    };
    const graph = graphWith('half a character \ud83d, a NUL \u0000, the end');
    store.applyGraph(graph);
    expect(store.dump()).toEqual(canonical(graphWith('half a character \ufffd, a NUL \ufffd, the end')));
    expect(store.applyGraph(graph)).toEqual({
      nodesAdded: 0,
      nodesChanged: 0,
      nodesRemoved: 0,
      edgesAdded: 0,
      edgesRemoved: 0,
    });
  });

  it('gives back the signatures of the parts, which it stores as JSON, exactly as they were', () => {
    const text = 'half a character \ud83d, a NUL \u0000, the end';
    const graph = sample();
    graph.nodes[0]!.parts = [{ l0: 7, l1: 9, sig: text }];
    store.applyGraph(graph);
    expect(store.dump()).toEqual(canonical(graph));
    expect(store.applyGraph(graph)).toMatchObject({ nodesChanged: 0 });
  });
});

describe('applyGraph rejects a graph that refers to a node it does not have', () => {
  const MISSING = 'src/gone.ts::Ghost';
  const cases: [string, (graph: GraphSnapshot) => void][] = [
    ['edge src', (g) => g.edges.push(edge(MISSING, B))],
    ['edge dst', (g) => g.edges.push(edge(A, MISSING))],
    ['edge file', (g) => g.edges.push(edge(A, B, { file: MISSING }))],
    ['node parent', (g) => g.nodes.push(node('src/c.ts', MISSING))],
    ['file of a description', (g) => g.nodes.push(node('src/c.ts', '.', { doc: 'd', docFile: MISSING, docLine: 1 }))],
  ];

  it.each(cases)('%s', (_, spoil) => {
    store.applyGraph(sample());
    const graph = sample();
    graph.nodes[0]!.sig = 'must not be written';
    spoil(graph);
    expect(() => store.applyGraph(graph)).toThrow(MISSING);
    expect(store.dump()).toEqual(canonical(sample()));
  });

  it('a module without its node', () => {
    const graph = sample();
    graph.modules.push({ name: 'ghost', root: 'g', eco: 'npm', manifest: 'g/package.json', deps: [] });
    expect(() => store.applyGraph(graph)).toThrow(moduleAddress('ghost'));
    expect(store.dump()).toEqual({ nodes: [], edges: [] });
  });

  it('two nodes with one address', () => {
    const graph = sample();
    graph.nodes.push(node(A, 'src'));
    expect(() => store.applyGraph(graph)).toThrow(A);
  });

  it('parents that form a cycle', () => {
    const graph: GraphSnapshot = { nodes: [node('a', 'b'), node('b', 'a')], edges: [], modules: [] };
    expect(() => store.applyGraph(graph)).toThrow(/cycle/);
  });
});

describe('modules table', () => {
  it('holds one row per module, keyed by the row id of its node', () => {
    store.applyGraph(sample());
    expect(moduleRows()).toEqual([
      { addr: CORE, root: '', eco: 'npm', manifest: 'package.json', deps: '["react"]' },
    ]);
  });

  it('follows changes of the manifest', () => {
    store.applyGraph(sample());
    const graph = sample();
    graph.modules[0]!.deps = ['react', 'zod'];
    store.applyGraph(graph);
    expect(moduleRows()[0]!.deps).toBe('["react","zod"]');

    graph.modules = [];
    graph.nodes = graph.nodes.filter((n) => n.addr !== CORE);
    store.applyGraph(graph);
    expect({ ...reader().prepare('SELECT count(*) AS c FROM modules').get() }).toEqual({ c: 0 });
  });

  it('does not hand a removed module row to a node that reuses its row id', () => {
    const root = node('.', null);
    const one = moduleAddress('one');
    const two = moduleAddress('two');
    store.applyGraph({
      nodes: [root, node(one, '.')],
      edges: [],
      modules: [{ name: 'one', root: 'one', eco: 'npm', manifest: 'one/package.json', deps: [] }],
    });
    store.applyGraph({
      nodes: [root, node(two, '.')],
      edges: [],
      modules: [{ name: 'two', root: 'two', eco: 'go', manifest: 'two/go.mod', deps: [] }],
    });
    expect(moduleRows()).toEqual([{ addr: two, root: 'two', eco: 'go', manifest: 'two/go.mod', deps: '[]' }]);
  });

  it('keeps one deterministic row when two manifests declare the same name', () => {
    const graph = sample();
    graph.modules.unshift({ name: 'core', root: 'z', eco: 'python', manifest: 'z/pyproject.toml', deps: [] });
    store.applyGraph(graph);
    expect(moduleRows()).toEqual([
      { addr: CORE, root: '', eco: 'npm', manifest: 'package.json', deps: '["react"]' },
    ]);
    graph.modules.reverse();
    store.applyGraph(graph);
    expect(moduleRows()[0]!.root).toBe('');
  });
});

describe('names search', () => {
  /** Addresses of the nodes whose name contains `text`, after checking that the index matches the table. */
  function search(text: string): string[] {
    const db = reader();
    db.exec("INSERT INTO names(names) VALUES('integrity-check')");
    // Only rank 1 compares an external-content index with the content table.
    db.exec("INSERT INTO names(names, rank) VALUES('integrity-check', 1)");
    const rows = db
      .prepare('SELECT n.addr FROM names JOIN nodes n ON n.nid = names.rowid WHERE names MATCH ? ORDER BY n.addr')
      .all(`"${text}"`) as { addr: string }[];
    return rows.map((r) => r.addr);
  }

  it('finds added nodes by any substring of the name', () => {
    store.applyGraph(sample());
    expect(search('fres')).toEqual([REFRESH]);
    expect(search('essi')).toEqual([SESSION]);
    expect(search('elpe')).toEqual([HELPER]);
  });

  it('follows a rename', () => {
    store.applyGraph(sample());
    const graph = sample();
    graph.nodes.find((n) => n.addr === REFRESH)!.name = 'revalidate';
    store.applyGraph(graph);
    expect(search('fres')).toEqual([]);
    expect(search('valid')).toEqual([REFRESH]);
  });

  it('forgets removed nodes, also when their row id is taken again', () => {
    store.applyGraph({ nodes: [node('.', null), node('alphabet', '.')], edges: [], modules: [] });
    store.applyGraph({ nodes: [node('.', null), node('zeppelin', '.')], edges: [], modules: [] });
    expect(search('phab')).toEqual([]);
    expect(search('ppel')).toEqual(['zeppelin']);
    store.applyGraph({ nodes: [], edges: [], modules: [] });
    expect(search('ppel')).toEqual([]);
  });
});
