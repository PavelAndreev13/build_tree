import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const garbage = (length: number): Buffer => Buffer.alloc(length, 0xa5);

/** Ways to damage the file of a database, by what is left of it. */
export const DAMAGE: Record<string, (file: string) => void> = {
  'only garbage': (file) => writeFileSync(file, garbage(20_000)),
  'its first half': (file) => writeFileSync(file, readFileSync(file).subarray(0, readFileSync(file).length >> 1)),
  'its first page, with garbage after it': (file) => {
    const bytes = readFileSync(file);
    writeFileSync(file, Buffer.concat([bytes.subarray(0, pageSize(bytes)), garbage(bytes.length - pageSize(bytes))]));
  },
};

/** Change rows with SQL: they are damaged and SQLite does not notice, because its own structures are whole. */
export function alterRows(file: string, sql: string): void {
  const db = new DatabaseSync(file);
  db.exec(sql);
  db.close();
}

/** SQLite keeps the page size in the header of the file. */
const pageSize = (bytes: Buffer): number => bytes.readUInt16BE(16);

/** Names of the tables and indexes that have pages of their own. */
export function trees(file: string): string[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare('SELECT name FROM sqlite_schema WHERE rootpage > 0').all().map((row) => row['name'] as string);
  } finally {
    db.close();
  }
}

/** Overwrite the root page of one table or index with one value. */
export function damageTree(file: string, name: string, value = 0xa5): void {
  const db = new DatabaseSync(file, { readOnly: true });
  const page = db.prepare('SELECT rootpage FROM sqlite_schema WHERE name = ?').get(name)!['rootpage'] as number;
  db.close();
  const bytes = readFileSync(file);
  bytes.fill(value, (page - 1) * pageSize(bytes), page * pageSize(bytes));
  writeFileSync(file, bytes);
}
