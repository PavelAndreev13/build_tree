import { Column, Injectable, Log } from './decorators';
import type { Entity } from './entity';

/** Shared plumbing for repositories. */
export abstract class BaseRepo<T extends Entity>
  extends EventSource<T>
  implements Closeable, Iterable<T>
{
  static #instances = 0;
  protected readonly items: Map<string, T>;
  #cache?: T[];
  private retries: number = 3;

  constructor(private readonly db: Database, public name: string) {
    super();
    const local = new Map<string, T>();
    this.items = local;
  }

  // Cached number of rows.
  // Recomputed lazily.
  get size(): number {
    return this.#cache?.length ?? 0;
  }

  set size(value: number) {
    this.#cache = new Array(value);
  }

  abstract load(id: string): Promise<T>;

  find(id: string): T | undefined;
  find(ids: string[]): T[];
  find(query: string | string[]): T | T[] | undefined {
    const pick = (key: string) => this.items.get(key);
    function missing(): never {
      throw new Error('missing');
    }
    return Array.isArray(query) ? query.map((k) => pick(k) ?? missing()) : pick(query);
  }

  [Symbol.iterator](): Iterator<T> {
    return this.items.values();
  }

  #evict(): void {}

  /**
   * Flushes pending writes.
   * Safe to call twice.
   */
  @Log('flush')
  public async close(): Promise<void> {
    const writer = await import('./writer');
    await writer.flush(this.db);
  }
}

@Injectable({
  scope: 'request',
})
export class UserRepo extends BaseRepo<User> {
  @Column() email!: string;

  load(id: string): Promise<User> {
    class Loader {
      run(): Promise<User> {
        return fetchUser(id);
      }
    }
    return new Loader().run();
  }

  static create(db: Database): UserRepo {
    return new UserRepo(db, 'users');
  }
}

export default class AuditRepo extends UserRepo {}
