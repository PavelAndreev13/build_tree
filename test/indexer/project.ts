import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import { readDump } from '../../src/core/indexer.ts';
import { openStore } from '../../src/core/store/store.ts';
import type { EdgeRecord, FileFacts, FileRow, GraphDump } from '../../src/core/types.ts';
import { PRODUCT } from '../../src/product.ts';
import { restorePermissions } from '../core/permissions.ts';

export type Files = Record<string, string>;

const created: string[] = [];
afterEach(() => {
  restorePermissions();
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A temporary project outside git; removed after the test. */
export class Project {
  readonly root: string;

  constructor(files: Files = {}, name = 'project') {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'indexer-')));
    created.push(parent);
    this.root = join(parent, name);
    mkdirSync(this.root);
    for (const [path, text] of Object.entries(files)) this.write(path, text);
  }

  get stateDir(): string {
    return join(this.root, PRODUCT.dir);
  }

  get dbPath(): string {
    return join(this.stateDir, PRODUCT.dbFile);
  }

  path(path: string): string {
    return join(this.root, path);
  }

  write(path: string, text: string): void {
    mkdirSync(dirname(this.path(path)), { recursive: true });
    writeFileSync(this.path(path), text);
  }

  /** Replace a file; its time moves on even on a file system with coarse timestamps. */
  edit(path: string, text: string): void {
    const before = statSync(this.path(path)).mtimeMs;
    this.write(path, text);
    this.setTime(path, before + 5_000);
  }

  setTime(path: string, ms: number): void {
    utimesSync(this.path(path), new Date(ms), new Date(ms));
  }

  touch(path: string): void {
    this.setTime(path, statSync(this.path(path)).mtimeMs + 5_000);
  }

  remove(path: string): void {
    rmSync(this.path(path), { recursive: true });
  }

  move(from: string, to: string): void {
    renameSync(this.path(from), this.path(to));
  }

  dump(): GraphDump {
    const dump = readDump(this.root);
    if (dump === null) throw new Error('the project has no index');
    return dump;
  }
}

/** What the index holds besides the graph. */
export function stored(project: Project): { rows: Map<string, FileRow>; facts: Map<string, FileFacts> } {
  const store = openStore(project.dbPath);
  try {
    return { rows: store.fileRows(), facts: store.allFacts() };
  } finally {
    store.close();
  }
}

export const addresses = (dump: GraphDump): string[] => dump.nodes.map((node) => node.addr);

/** Edges of one kind as "src -> dst"; an unresolved one as "src -> ? detail". */
export const arrows = (dump: GraphDump, kind: EdgeRecord['kind'] = 'imports'): string[] =>
  dump.edges.filter((e) => e.kind === kind).map((e) => `${e.src} -> ${e.dst ?? `? ${e.detail}`}`);
