/**
 * pg-compatible driver backed by SQLite (node:sqlite), shipped in place of `pg` in the
 * single-site delivery. The compiled API keeps the same Pool/Client surface: PostgreSQL SQL
 * is translated on the way in and PostgreSQL value types are restored on the way out.
 */
import { dbFor } from './db.mjs';
export { splitStatements, translateQuery } from './pg-to-sqlite.mjs';

export class Client {
  constructor(options = {}) {
    this.db = dbFor(options);
    this.closed = false;
    this.handlers = new Map();
  }

  emit(event, payload) {
    for (const handler of this.handlers.get(event) ?? []) handler(payload);
  }

  on(event, handler) {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
    if (event === 'notification') {
      this.db.listeners = this.db.listeners ?? new Set();
      this.db.listeners.add(this);
    }
    return this;
  }

  async connect() {
    return this;
  }

  async query(text, values) {
    const trimmed = String(text).trim();
    if (/^\s*(BEGIN|START TRANSACTION)\b/i.test(trimmed)) this.db.currentClient = this;
    try {
      return await this.db.query(text, values);
    } finally {
      if (/^\s*(COMMIT|ROLLBACK|END)\b/i.test(trimmed)) this.db.currentClient = null;
    }
  }

  release() {
    this.closed = true;
    if (this.db.listeners) this.db.listeners.delete(this);
    this.handlers.clear();
  }

  async end() {
    this.release();
  }
}

export class Pool {
  constructor(options = {}) {
    this.options = options;
    this.db = dbFor(options);
    this.closed = false;
  }

  async query(text, values) {
    return this.db.query(text, values);
  }

  async connect() {
    return new Client(this.options);
  }

  on() {
    return this;
  }

  async end() {
    this.closed = true;
  }
}

export const ClientBase = Client;

export default { Pool, Client, types: { setTypeParser() {} }, defaults: {} };
