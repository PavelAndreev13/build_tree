import { createHash } from 'node:crypto';
import { accessSync, constants, lstatSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { PRODUCT } from '../product.ts';
import { discover, isGone, MAX_FILE_BYTES, type Discovery } from './discover.ts';
import { loadLanguages, type LanguageRegistry } from './lang/registry.ts';
import { linkRepo } from './link/link.ts';
import { acquireWriteLock } from './lock.ts';
import { readModules } from './manifests/index.ts';
import {
  DamagedRowsError, isDamaged, openStore, openStoreReadOnly, type ReadOnlyStore, removeDatabase, SchemaVersionError,
} from './store/store.ts';
import { EngineLoadError, FACTS_VERSION } from './types.ts';
import type {
  ApplyStats, DiscoveredFile, EdgeKind, Extractor, FileFacts, FileRow, GraphDump, GraphSnapshot, NodeKind, RepoView,
} from './types.ts';

export { MAX_FILE_BYTES };

const FACTS_VERSION_KEY = 'facts_version';
/** When the last run that changed the index began. Every file of the index could be read then, or has been read since. */
const CHECKED_KEY = 'checked_ms';

/** Notes of files that the engine failed on. */
const FAILED_NOTES: ReadonlySet<string | undefined> = new Set(['extract-failed', 'parse-failed']);
/** Stored as the version of such a file. No extractor has it, so every run tries the file again. */
const FAILED_VERSION = 'failed';

export class EngineNotConfiguredError extends Error {
  constructor() {
    super('the extraction engine is not configured');
  }
}

export class IndexLockedError extends Error {
  constructor() {
    super('another process is writing the index');
  }
}

export interface IndexOptions {
  /** Extract every file again instead of reusing the facts of unchanged ones. */
  full?: boolean;
  createExtractor?: (registry: LanguageRegistry) => Promise<Extractor>;
}

/** Plain JSON data. */
export interface IndexReport {
  /** Absolute path of the indexed directory. */
  root: string;
  /** Why the run started from an empty index although one was stored. */
  rebuilt?: 'damaged' | 'other-version';
  files: {
    /** Who listed the files; see Discovery. */
    source: Discovery['source'];
    gitError?: string;
    /** extracted + reused + tooLarge. */
    total: number;
    /** By language id; '' counts the files of no language. */
    byLanguage: Record<string, number>;
    /** Languages of `byLanguage` whose files are only nodes, because nothing reads what they declare. Sorted, without ''. */
    treeOnly: string[];
    /** Given to the extractor in this run, whether or not it succeeded. */
    extracted: number;
    /** Unchanged: their facts come from the previous index. */
    reused: number;
    /** Over the size limit and therefore not read. */
    tooLarge: number;
    /** Dropped from the index because they are gone or can no longer be read. */
    removed: number;
  };
  /** Files that were not read or not parsed, as sorted paths. The first two kinds are nodes of the graph, the last is not in it. */
  skipped: { binary: string[]; tooLarge: string[]; unreadable: string[] };
  nodes: Partial<Record<NodeKind, number>>;
  edges: Partial<Record<EdgeKind, number>>;
  /**
   * Import edges. The resolved ones have a target: an external package or a node of the project (`internal`).
   * The share is null when there are no import edges.
   */
  imports: { resolved: number; internal: number; external: number; unresolved: number; resolvedShare: number | null };
  /** Every file of the index with parse errors, not only those extracted in this run. */
  parseErrors: { path: string; errors: number; note?: string }[];
  /** What the run changed in the stored graph. */
  changes: ApplyStats;
  ms: { discover: number; extract: number; link: number; write: number; total: number };
}

/** Facts of a file that nothing was extracted from. */
export function emptyFacts(lang: string, note: string, errors = 0): FileFacts {
  return { v: FACTS_VERSION, lang, loc: 0, errors, note, defs: [], imports: [], exports: [], refs: [] };
}

/** Bring the index of the project at `root` up to date. The result does not depend on what was indexed before. */
export async function indexProject(root: string, opts: IndexOptions = {}): Promise<IndexReport> {
  if (!opts.createExtractor) throw new EngineNotConfiguredError();
  // Asked first: taking the lock creates the state directory, and would create the project along with it.
  const dir = projectDir(root);
  const stateDir = join(dir, PRODUCT.dir);
  const lock = acquireWriteLock(stateDir);
  if (!lock) throw new IndexLockedError();
  try {
    hideFromGit(stateDir);
    const registry = loadLanguages();
    const extractor = await opts.createExtractor(registry);
    const dbPath = join(stateDir, PRODUCT.dbFile);
    try {
      return await rebuildIfDamaged((fromNothing) => update(dir, dbPath, registry, extractor, opts.full ?? false, fromNothing));
    } finally {
      extractor.dispose();
    }
  } finally {
    lock.release();
  }
}

/** Absolute path of the project at `root`. */
function projectDir(root: string): string {
  const dir = resolve(root);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`not a directory: ${dir}`);
  return dir;
}

/** Everything in the index comes from the sources, so a damaged one is built again from nothing, once. */
async function rebuildIfDamaged(run: (fromNothing: boolean) => Promise<IndexReport>): Promise<IndexReport> {
  try {
    return await run(false);
  } catch (error) {
    if (!isDamaged(error)) throw error;
  }
  return run(true);
}

/** The directory lies inside the indexed project, whose own .gitignore is not ours to edit. */
function hideFromGit(stateDir: string): void {
  try {
    writeFileSync(join(stateDir, '.gitignore'), '*\n', { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

async function update(
  root: string, dbPath: string, registry: LanguageRegistry, extractor: Extractor, full: boolean, fromNothing: boolean,
): Promise<IndexReport> {
  const lap = stopwatch();
  // The lock has just been written there, so this is the present time by the clock that the files have theirs from.
  const startMs = statSync(dirname(dbPath)).ctimeMs;
  // Until every file is extracted the index is only read: a language that cannot be loaded must leave even an index
  // that is going to be replaced as it was.
  const { rows, factsVersion, checkedMs } = fromNothing ? NOTHING_STORED : readStored(dbPath);
  const versionOf = versions(extractor);
  const isReusable = !full && factsVersion === String(FACTS_VERSION);
  /** By path, the rows that the present engine would give again, as long as the file does not change. */
  const reusable = new Map(isReusable ? [...rows].filter(([, row]) => row.ver === versionOf(row.lang)) : []);
  const storedMs = lap();

  const { files: discovered, unreadable: unexamined, ...listing } = discover(root, registry, (file) => {
    const row = reusable.get(file.path);
    return row && isUnchanged(file, row) ? row.lang : undefined;
  });
  const discoverMs = lap();

  const { put, touched, present, unreadable, extracted, tooLarge } = await readFiles(
    root, discovered, reusable, checkedMs, extractor, versionOf,
  );
  const gone = [...rows.keys()].filter((path) => !present.has(path));
  const extractMs = storedMs + lap();

  if (fromNothing) removeDatabase(dbPath);
  const store = openStore(dbPath);
  try {
    // One transaction: a run that dies here leaves the previous index as it was.
    const { facts, graph, changes, linkMs } = store.transaction(() => {
      for (const { row, facts } of put) store.putFile(row, facts);
      for (const row of touched) store.touchFile(row.path, row.size, row.mtimeNs);
      for (const path of gone) store.removeFile(path);
      store.setMeta(FACTS_VERSION_KEY, String(FACTS_VERSION));
      if (put.length || touched.length || gone.length) store.setMeta(CHECKED_KEY, String(startMs));
      const facts = store.allFacts();
      // Every file that is present has facts now, and no other path has any.
      if (facts.size !== present.size || [...present].some((path) => !facts.has(path))) throw new DamagedRowsError();

      const link = stopwatch();
      const graph = linkRepo(repoView(root, facts, registry), registry);
      const linkMs = link();
      return { facts, graph, changes: store.applyGraph(graph), linkMs };
    });
    const writeMs = lap() - linkMs;

    const byLanguage = countBy([...facts.values()], (f) => f.lang);
    const noted = (note: string): string[] => [...facts].filter(([, f]) => f.note === note).map(([path]) => path).sort();
    return {
      root,
      ...(fromNothing ? { rebuilt: 'damaged' as const } : store.recreated ? { rebuilt: 'other-version' as const } : {}),
      files: {
        ...listing,
        total: present.size,
        byLanguage,
        treeOnly: Object.keys(byLanguage).filter((lang) => lang !== '' && !registry.isParsed(lang)),
        extracted,
        reused: present.size - extracted - tooLarge,
        tooLarge,
        removed: gone.length,
      },
      skipped: { binary: noted('binary'), tooLarge: noted('too-large'), unreadable: [...unexamined, ...unreadable].sort() },
      ...countGraph(graph),
      parseErrors: [...facts]
        .filter(([, f]) => f.errors > 0)
        .map(([path, { errors, note }]) => ({ path, errors, ...(note === undefined ? {} : { note }) })),
      changes,
      ms: { discover: discoverMs, extract: extractMs, link: linkMs, write: writeMs, total: discoverMs + extractMs + linkMs + writeMs },
    };
  } finally {
    store.close();
  }
}

/** What the index knows of the files. */
interface Stored {
  rows: ReadonlyMap<string, FileRow>;
  factsVersion: string | null;
  checkedMs: number;
}

const NOTHING_STORED: Stored = { rows: new Map(), factsVersion: null, checkedMs: 0 };

function readStored(dbPath: string): Stored {
  try {
    return readIndex(dbPath, (store) => ({
      rows: store.fileRows(),
      factsVersion: store.getMeta(FACTS_VERSION_KEY),
      checkedMs: Number(store.getMeta(CHECKED_KEY)),
    })) ?? NOTHING_STORED;
  } catch (error) {
    if (error instanceof SchemaVersionError) return NOTHING_STORED;
    throw error;
  }
}

/** Whole milliseconds since the previous call. */
function stopwatch(): () => number {
  let last = performance.now();
  return () => {
    const now = performance.now();
    const ms = Math.round(now - last);
    last = now;
    return ms;
  };
}

interface FileChanges {
  put: { row: FileRow; facts: FileFacts }[];
  /** Files whose size or time changed, but not their content. */
  touched: FileRow[];
  /** Every file that belongs to the project. */
  present: Set<string>;
  unreadable: string[];
  extracted: number;
  tooLarge: number;
}

/** The version that the extractor gives for a language, asked for once. A file of no language has none. */
function versions(extractor: Extractor): (lang: string) => string {
  const known = new Map([['', '']]);
  return (lang) => {
    let version = known.get(lang);
    if (version === undefined) known.set(lang, (version = extractor.version(lang)));
    return version;
  };
}

function isUnchanged(file: Pick<DiscoveredFile, 'size' | 'mtimeNs'>, row: FileRow): boolean {
  return row.size === file.size && row.mtimeNs === file.mtimeNs;
}

/** Compare the files with the rows whose facts may be reused, and extract the others. */
async function readFiles(
  root: string, files: readonly DiscoveredFile[], reusable: ReadonlyMap<string, FileRow>, checkedMs: number,
  extractor: Extractor, versionOf: (lang: string) => string,
): Promise<FileChanges> {
  const changes: FileChanges = { put: [], touched: [], present: new Set(), unreadable: [], extracted: 0, tooLarge: 0 };

  for (const found of files) {
    const { path, size, mtimeNs, lang } = found;
    const old = reusable.get(path);
    const known = old?.lang === lang ? old : undefined;
    const isKnown = known !== undefined && isUnchanged(found, known);
    const isTooLarge = size > MAX_FILE_BYTES;

    let bytes: Buffer | null = null;
    if (!isTooLarge) {
      const file = join(root, path);
      try {
        // A known file is not opened, but what may no longer be read must not stay in the index.
        if (!isKnown || !isStillOpen(file, checkedMs)) accessSync(file, constants.R_OK);
        if (!isKnown) bytes = readFileSync(file);
      } catch (error) {
        if (!isGone(error)) changes.unreadable.push(path);
        continue;
      }
    }
    changes.present.add(path);
    if (isTooLarge) changes.tooLarge++;
    if (isKnown) continue;

    const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : '';
    const row: FileRow = { path, size, mtimeNs, hash, lang, ver: versionOf(lang) };
    if (known?.hash === row.hash) {
      changes.touched.push(row);
    } else if (bytes) {
      const facts = await extractSafely(extractor, lang, bytes.toString('utf8'));
      changes.put.push({ row: FAILED_NOTES.has(facts.note) ? { ...row, ver: FAILED_VERSION } : row, facts });
      changes.extracted++;
    } else {
      changes.put.push({ row, facts: emptyFacts(lang, 'too-large') });
    }
  }
  return changes;
}

/**
 * Whether a file that could be read at `checkedMs` can certainly still be read. This takes the system a fifth of the
 * time of the real question, which would otherwise be put for every file in every run. Whatever changes who may read a
 * file moves its change time. A file system that keeps no such time still has the mode, and to the owner only his own
 * part of it applies.
 */
function isStillOpen(file: string, checkedMs: number): boolean {
  const { ctimeMs, mode, uid } = lstatSync(file);
  const needed = uid === process.getuid?.() ? 0o400 : 0o444;
  return ctimeMs < checkedMs && (mode & needed) === needed;
}

async function extractSafely(extractor: Extractor, lang: string, source: string): Promise<FileFacts> {
  try {
    return await extractor.extract(lang, source);
  } catch (error) {
    if (error instanceof EngineLoadError) throw error;
    return emptyFacts(lang, 'extract-failed', 1);
  }
}

function repoView(root: string, files: ReadonlyMap<string, FileFacts>, registry: LanguageRegistry): RepoView {
  const dirs = new Set(['']);
  for (const path of files.keys()) {
    for (let slash = path.lastIndexOf('/'); slash > 0; slash = path.lastIndexOf('/', slash - 1)) dirs.add(path.slice(0, slash));
  }
  const readText = (path: string): string | null => {
    const facts = files.get(path);
    if (!facts || facts.note === 'too-large') return null;
    try {
      return readFileSync(join(root, path), 'utf8');
    } catch {
      return null; // As a rule it has vanished since it was listed.
    }
  };
  return { files, dirs, modules: readModules(files, readText, registry), readText };
}

/** Number of items per key, keys in order. */
function countBy<T, K extends string>(items: readonly T[], keyOf: (item: T) => K): Partial<Record<K, number>> & Record<string, number> {
  const counts = new Map<K, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1))) as Partial<Record<K, number>> & Record<string, number>;
}

function countGraph(graph: GraphSnapshot): Pick<IndexReport, 'nodes' | 'edges' | 'imports'> {
  const externals = new Set(graph.nodes.filter((node) => node.kind === 'external').map((node) => node.addr));
  const imports = graph.edges.filter((edge) => edge.kind === 'imports');
  const resolved = imports.filter((edge) => edge.dst !== null).length;
  const external = imports.filter((edge) => edge.dst !== null && externals.has(edge.dst)).length;
  return {
    nodes: countBy(graph.nodes, (node) => node.kind),
    edges: countBy(graph.edges, (edge) => edge.kind),
    imports: {
      resolved,
      internal: resolved - external,
      external,
      unresolved: imports.length - resolved,
      resolvedShare: imports.length ? resolved / imports.length : null,
    },
  };
}

/** Canonical dump of the index of the project at `root`, or null when it has none. Creates and changes nothing. */
export function readDump(root: string): GraphDump | null {
  const stateDir = join(projectDir(root), PRODUCT.dir);
  try {
    return storedGraph(join(stateDir, PRODUCT.dbFile));
  } catch (error) {
    if (!isDamaged(error)) throw error;
    throw new Error(`the index in ${stateDir} is damaged; build it again with "${PRODUCT.name} index"`, { cause: error });
  }
}

function storedGraph(dbPath: string): GraphDump | null {
  const dump = readIndex(dbPath, (store) => store.dump());
  // A completed run always stores the root node.
  return dump?.nodes.length ? dump : null;
}

/** Null when there is no index. */
function readIndex<T>(dbPath: string, read: (store: ReadOnlyStore) => T): T | null {
  const store = openStoreReadOnly(dbPath);
  if (!store) return null;
  try {
    return read(store);
  } finally {
    store.close();
  }
}
