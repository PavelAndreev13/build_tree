/** Bump when the tables change: an index written by another schema version is rebuilt from scratch. */
export const SCHEMA_VERSION = 2;

/**
 * Row ids (nid) are integers because an address as a text primary key makes the database 2.7 times larger.
 * A subtree is a range scan over the unique index on addr.
 * `lifted` is not filled yet; the table exists so that the schema does not change when it is.
 */
export const SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

CREATE TABLE files(
  path TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mtime_ns INTEGER NOT NULL,
  hash TEXT NOT NULL,
  lang TEXT NOT NULL,
  grammar_ver TEXT NOT NULL,
  err INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE file_facts(path TEXT PRIMARY KEY, facts TEXT NOT NULL) WITHOUT ROWID;

CREATE TABLE nodes(
  nid INTEGER PRIMARY KEY,
  addr TEXT NOT NULL UNIQUE,
  parent INTEGER,
  kind TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  sig TEXT NOT NULL DEFAULT '',
  doc TEXT NOT NULL DEFAULT '',
  doc_file TEXT,
  doc_line INTEGER,
  l0 INTEGER,
  l1 INTEGER,
  loc INTEGER,
  parts TEXT
);
CREATE INDEX nodes_parent ON nodes(parent);
CREATE INDEX nodes_name ON nodes(name COLLATE NOCASE);

CREATE TABLE leaf_edges(
  src INTEGER NOT NULL,
  dst INTEGER,
  kind TEXT NOT NULL,
  prov TEXT NOT NULL,
  file INTEGER NOT NULL,
  line INTEGER NOT NULL,
  flags INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX leaf_edges_src ON leaf_edges(src);
CREATE INDEX leaf_edges_dst ON leaf_edges(dst);
CREATE INDEX leaf_edges_file ON leaf_edges(file);

CREATE TABLE lifted(
  container INTEGER NOT NULL,
  a INTEGER NOT NULL,
  b INTEGER NOT NULL,
  kind TEXT NOT NULL,
  n_exact INTEGER NOT NULL,
  n_res INTEGER NOT NULL,
  n_heur INTEGER NOT NULL,
  PRIMARY KEY(container, a, b, kind)
) WITHOUT ROWID;

CREATE TABLE modules(
  nid INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  eco TEXT NOT NULL,
  manifest TEXT NOT NULL,
  deps TEXT NOT NULL
);

CREATE VIRTUAL TABLE names USING fts5(name, content='nodes', content_rowid='nid', tokenize='trigram');
`;
