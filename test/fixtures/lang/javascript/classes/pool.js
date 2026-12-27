import { EventEmitter } from 'node:events';

/**
 * Connection pool with lazy reconnect.
 * Connections are reused in LIFO order.
 */
export default class ConnectionPool extends EventEmitter {
  static #instances = 0;
  static defaults = { size: 4 };
  #idle = [];
  size;
  retryDelay = 250;

  constructor(options = {}) {
    super();
    const merged = { ...ConnectionPool.defaults, ...options };
    this.size = merged.size;
    function register() {
      ConnectionPool.#instances += 1;
    }
    register();
  }

  // Borrow a connection.
  // The caller must release it.
  async acquire() {
    const next = () => this.#idle.pop();
    return next();
  }

  release(connection) {
    this.#idle.push(connection);
  }

  #open() {
    class Handle {
      close() {}
    }
    return new Handle();
  }

  static create(options) {
    return new ConnectionPool(options);
  }

  async *drain() {
    while (this.#idle.length) yield this.#idle.pop();
  }

  get available() {
    return this.#idle.length;
  }

  [Symbol.asyncIterator]() {
    return this.drain();
  }

  static {
    const boot = Date.now();
    this.bootedAt = boot;
  }
}

export class PoolError extends Error {}

export class LoggedPool extends mixin(ConnectionPool, Logging) {
  log = (message) => {
    const line = `[pool] ${message}`;
    console.log(line);
  };
}
