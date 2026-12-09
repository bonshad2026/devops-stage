import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bindValue, translateQuery } from './pg-to-sqlite.mjs';

export const DIR = process.env.SQLITE_DIR || '/data/sqlite';
mkdirSync(DIR, { recursive: true });
const caches = new Map();

export function parseJson(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

/** PostgreSQL array literal (`{a,"b,c"}`, `{}`) used by `text[]` columns as a fallback. */
export function parsePgArray(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value;
  const text = String(value);
  if (text === '{}') return [];
  if (!text.startsWith('{') || !text.endsWith('}')) return text;
  const body = text.slice(1, -1);
  const out = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') { quoted = !quoted; current += ch; continue; }
    if (ch === '\\' && quoted) { current += body[++i] ?? ''; continue; }
    if (ch === ',' && !quoted) { out.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  out.push(current.trim());
  return out.map((item) => {
    if (item === 'NULL') return null;
    if (item.startsWith('"') && item.endsWith('"')) {
      return item.slice(1, -1).replace(/""/g, '"').replace(/\\"/g, '"');
    }
    return item;
  });
}

const asArray = (value) => {
  const parsed = parseJson(value);
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed === 'object' && parsed !== null) return parsed;
  return parsePgArray(value);
};

export const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

const TRUE_VALUES = new Set(['true', 't', '1', 'yes', 'y', 'on']);

/** PostgreSQL `...::boolean` semantics over text values such as `data->>'available'`. */
export function toBool(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value === 0 ? 0 : 1;
  const text = String(value).trim().toLowerCase();
  if (text === '' || text === 'false' || text === 'f' || text === '0' || text === 'no' || text === 'off') return 0;
  return 1;
}

/**
 * PostgreSQL `...::timestamp` semantics: text timestamps of mixed precision become a single
 * sortable ISO form so `>= localtimestamp` and `>= current_date` compare correctly.
 */
export function toTime(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value).trim();
  if (!text) return null;
  const iso = normalizeTime(text);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso)) return iso;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const parsed = dateOnly ? new Date(`${text}T00:00:00.000Z`) : new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed.toISOString();
}

export function normalizeTime(value) {
  if (typeof value !== 'string') return value;
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,3})\d*)?(?:Z|\+00:?00|\+00)$/.exec(value);
  if (!match) return value;
  return `${match[1]}T${match[2]}.${(match[3] ?? '0').padEnd(3, '0')}Z`;
}

function hash32(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return hash;
}

const seqKey = (name) => String(name).replace(/^public\./i, '');

function bumpSeq(db, name) {
  const key = seqKey(name);
  db.prepare('INSERT INTO _seq (name, value) VALUES (?, 1) ON CONFLICT (name) DO UPDATE SET value = _seq.value + 1').run(key);
  return db.prepare('SELECT value FROM _seq WHERE name = ?').get(key).value;
}

function setSeq(db, name, value) {
  const key = seqKey(name);
  db.prepare('INSERT INTO _seq (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value').run(key, value);
  return value;
}

/** PostgreSQL semantics kept as-is: a jsonb merge keeps explicit nulls, regex is POSIX-ish. */
export function register(db) {
  db.function('gen_random_uuid', () => randomUUID());
  db.function('uuid_generate_v4', () => randomUUID());
  db.function('sb_bool', (value) => toBool(value));
  db.function('sb_time', (value) => toTime(value));
  db.function('translate', (text, from, to) => {
    if (text === null || text === undefined) return null;
    const source = [...String(from)];
    const target = [...String(to)];
    return [...String(text)].map((ch) => {
      const at = source.indexOf(ch);
      return at === -1 ? ch : (target[at] ?? ch);
    }).join('');
  });
  db.function('regexp_replace', { varargs: true }, (...args) => {
    const [text, pattern, replacement, flags] = args;
    if (text === null || text === undefined) return null;
    try {
      return String(text).replace(new RegExp(String(pattern), typeof flags === 'string' ? flags : ''), String(replacement ?? ''));
    } catch {
      return text;
    }
  });
  db.function('regexp', (pattern, value) => {
    if (value === null || value === undefined) return null;
    try { return new RegExp(String(pattern)).test(String(value)) ? 1 : 0; } catch { return 0; }
  });
  db.function('jsonb_build_object', { varargs: true }, (...args) => {
    const object = {};
    for (let i = 0; i < args.length; i += 2) object[String(args[i])] = parseJson(args[i + 1]);
    return JSON.stringify(object);
  });
  db.function('jsonb_build_array', { varargs: true }, (...args) => JSON.stringify(args.map(parseJson)));
  db.function('jsonb_typeof', (value) => {
    if (value === null || value === undefined) return null;
    const parsed = parseJson(value);
    if (parsed === null) return 'null';
    if (Array.isArray(parsed)) return 'array';
    if (typeof parsed === 'object') return 'object';
    if (typeof parsed === 'boolean') return 'boolean';
    if (typeof parsed === 'number') return 'number';
    return 'string';
  });
  db.function('sb_jsonb_set', { varargs: true }, (target, path, value, createMissing) => {
    const parsed = parseJson(target);
    const keys = String(path).replace(/^\{|\}$/g, '').split(',').filter(Boolean);
    const replacement = parseJson(value);
    if (parsed === null || typeof parsed !== 'object') return JSON.stringify(replacement);
    let cursor = parsed;
    for (let i = 0; i < keys.length - 1; i++) {
      const key = keys[i];
      if (typeof cursor[key] !== 'object' || cursor[key] === null) {
        if (createMissing === false) return JSON.stringify(parsed);
        cursor[key] = {};
      }
      cursor = cursor[key];
    }
    if (keys.length) cursor[keys[keys.length - 1]] = replacement;
    return JSON.stringify(parsed);
  });
  db.function('jsonb_concat', { varargs: true }, (...args) => {
    const merged = parseJson(args[0]);
    if (Array.isArray(merged)) {
      const list = [...merged];
      for (const extra of args.slice(1)) {
        const parsed = parseJson(extra);
        list.push(...(Array.isArray(parsed) ? parsed : [parsed]));
      }
      return JSON.stringify(list);
    }
    const object = typeof merged === 'object' && merged !== null ? { ...merged } : {};
    for (const extra of args.slice(1)) {
      const parsed = parseJson(extra);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) Object.assign(object, parsed);
    }
    return JSON.stringify(object);
  });
  db.function('hashtext', (value) => hash32(String(value ?? '')));
  db.function('hashtextextended', { varargs: true }, (value) => hash32(String(value ?? '')));
  // Postgres jsonb operators, rewritten into calls by the translator.
  db.function('jsonb_exists', (target, key) => {
    const parsed = parseJson(target);
    if (parsed === null || parsed === undefined) return null;
    if (Array.isArray(parsed)) return parsed.some((item) => String(item) === String(key ?? '')) ? 1 : 0;
    if (typeof parsed === 'object') return Object.prototype.hasOwnProperty.call(parsed, String(key ?? '')) ? 1 : 0;
    return 0;
  });
  db.function('jsonb_exists_any', { varargs: true }, (target, keys) => {
    const parsed = parseJson(target);
    if (parsed === null || parsed === undefined) return null;
    const list = Array.isArray(keys) ? keys : (() => { try { return JSON.parse(String(keys)); } catch { return []; } })();
    const candidates = Array.isArray(list) ? list.map(String) : [String(keys ?? '')];
    if (Array.isArray(parsed)) {
      const values = parsed.map(String);
      return candidates.some((key) => values.includes(key)) ? 1 : 0;
    }
    if (typeof parsed === 'object') return candidates.some((key) => Object.prototype.hasOwnProperty.call(parsed, key)) ? 1 : 0;
    return 0;
  });
  /** Postgres array_position(array, value) -> 1-based index; used only for deterministic ordering. */
  db.function('array_position', { varargs: true }, (array, value) => {
    const list = Array.isArray(array) ? array : (() => { try { return JSON.parse(String(array)); } catch { return null; } })();
    if (!Array.isArray(list)) return null;
    const at = list.findIndex((item) => String(item) === String(value ?? ''));
    return at === -1 ? null : at + 1;
  });
  db.function('pg_advisory_lock', { varargs: true }, () => null);
  db.function('pg_advisory_unlock', { varargs: true }, () => 1);
  db.function('pg_advisory_xact_lock', { varargs: true }, () => null);
  db.function('pg_notify', { varargs: true }, () => null);
  db.function('nextval', (name) => bumpSeq(db, name));
  db.function('currval', (name) => db.prepare('SELECT value FROM _seq WHERE name = ?').get(seqKey(name))?.value ?? null);
  // setval(seq, n, false) means "the next value is n"; the stored value tracks the last handed out.
  db.function('setval', { varargs: true }, (name, value, isCalled = 1) => setSeq(db, name, Number(value) - (toBool(isCalled) === 0 ? 1 : 0)));
  db.function('seq_restart', (name, value) => setSeq(db, name, Number(value) - 1));
  db.function('version', () => 'PostgreSQL 16.0 (SQLite delivery)');
  db.function('current_database', () => 'sqlite');
}

export class SqliteDb {
  constructor(filename) {
    this.filename = filename;
    mkdirSync(dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA busy_timeout = 10000');
    this.db.exec('PRAGMA foreign_keys = OFF');
    this.db.exec('CREATE TABLE IF NOT EXISTS _seq (name TEXT PRIMARY KEY, value INTEGER NOT NULL)');
    this.types = null;
    this.txLock = null;
    this.txLockRelease = null;
    this.txClient = null;
    this.currentClient = null;
    register(this.db);
  }

  /** Declared column types per table; they restore pg value types (bool/json/date/bigint). */
  columnTypes() {
    if (this.types) return this.types;
    const types = new Map();
    try {
      for (const row of this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
        const name = String(row.name);
        const map = new Map();
        for (const column of this.db.prepare(`PRAGMA table_info(${quoteIdent(name)})`).all()) {
          map.set(String(column.name), String(column.type || '').toUpperCase());
        }
        types.set(name, map);
      }
    } catch {
      // A brand new database has no schema yet.
    }
    this.types = types;
    return types;
  }

  resetTypes() {
    this.types = null;
  }

  tablesIn(sql) {
    const names = new Set();
    for (const match of sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+("?[A-Za-z_][A-Za-z0-9_]*"?)/gi)) {
      names.add(match[1].replace(/"/g, ''));
    }
    return names;
  }

  restoreTypes(sql, rows) {
    const tables = this.tablesIn(sql);
    if (!tables.size) return rows;
    const schema = this.columnTypes();
    return rows.map((row) => {
      const converted = {};
      for (const column of Object.keys(row)) {
        const value = row[column];
        if (value === null || value === undefined) {
          converted[column] = null;
          continue;
        }
        let type = null;
        for (const table of tables) {
          const columnType = schema.get(table)?.get(column);
          if (columnType) { type = columnType; break; }
        }
        // A selected expression can take its type from an alias that is not a column in the
        // base table, for example `settings->'modules' AS modules` or `max(created_at) AS last`.
        if (!type) type = inferAliasType(sql, column, tables, schema);
        if (type === 'BOOL_INT') converted[column] = value === 1 || value === '1' || value === true;
        else if (type === 'JSON_TEXT') converted[column] = parseJson(value);
        else if (type === 'ARRAY_TEXT' || type === 'TEXT []' || type === 'TEXT[]') converted[column] = asArray(value);
        else if (type === 'TIME_TEXT') converted[column] = new Date(normalizeTime(value));
        else if (type === 'BIGINT') converted[column] = String(value);
        else converted[column] = value;
      }
      return converted;
    });
  }

  async acquire() {
    while (this.txLock) await this.txLock;
    this.txLock = new Promise((resolve) => { this.txLockRelease = resolve; });
  }

  releaseLock() {
    const release = this.txLockRelease;
    this.txLock = null;
    this.txLockRelease = null;
    if (release) release();
  }

  run(sql, params) {
    try {
      const statement = this.db.prepare(sql);
      const returnsRows = /returning/i.test(sql) || /^\s*(select|with|pragma|values|explain)/i.test(sql);
      if (returnsRows) {
        const rows = statement.all(...params);
        return { rows: this.restoreTypes(sql, rows), rowCount: rows.length };
      }
      const info = statement.run(...params);
      return { rows: [], rowCount: Number(info.changes ?? 0) };
    } catch (error) {
      throw pgError(error, sql);
    }
  }

  execScript(sql) {
    this.db.exec(translateQuery(sql, []).sql);
    this.resetTypes();
    return { rows: [], rowCount: 0 };
  }

  async query(text, values) {
    const sql = String(text);
    const params = values ?? [];
    const trimmed = sql.trim();

    // PostgreSQL-only statements used by the provisioning service. This delivery keeps one
    // SQLite file per site, so these are answered locally instead of failing.
    if (/^\s*SELECT\s+1\s+FROM\s+pg_roles\b/i.test(trimmed)) return { rows: [{ ok: 1 }], rowCount: 1 };
    if (/^\s*SELECT\s+1\s+FROM\s+pg_database\b/i.test(trimmed)) return { rows: [{ ok: 1 }], rowCount: 1 };
    if (/^\s*SELECT\s+current_user\s+AS\s+u\s*$/i.test(trimmed)) return { rows: [{ u: 'sqlite' }], rowCount: 1 };
    if (/^\s*SELECT\s+to_regclass\b/i.test(trimmed)) {
      const literal = /to_regclass\s*\(\s*'([^']*)'\s*\)/i.exec(trimmed)?.[1];
      const name = String(params[0] ?? literal ?? '').replace(/^public\./i, '');
      const found = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(name);
      return { rows: [{ name: found ? name : null }], rowCount: 1 };
    }
    if (/^\s*(CREATE|ALTER)\s+ROLE\b/i.test(trimmed) || /^\s*(GRANT|REVOKE)\b/i.test(trimmed) || /^\s*CREATE\s+DATABASE\b/i.test(trimmed)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*DROP\s+DATABASE\b/i.test(trimmed)) {
      const name = /DROP\s+DATABASE\s+(?:IF\s+EXISTS\s+)?("?[A-Za-z_][A-Za-z0-9_]*"?)/i.exec(trimmed)?.[1];
      if (name) removeDatabase(name.replace(/"/g, ''));
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*DROP\s+ROLE\b/i.test(trimmed)) return { rows: [], rowCount: 0 };
    if (/^\s*SET\b/i.test(trimmed)) return { rows: [], rowCount: 0 };
    if (/^\s*LISTEN\b/i.test(trimmed)) {
      this.startListening();
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*(BEGIN|START TRANSACTION)\b/i.test(trimmed)) {
      if (this.txClient !== this.currentClient) await this.acquire();
      this.db.exec('BEGIN');
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*(COMMIT|END)\b/i.test(trimmed)) {
      try { this.db.exec('COMMIT'); } finally { this.releaseLock(); }
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*ROLLBACK\b/i.test(trimmed)) {
      try { this.db.exec('ROLLBACK'); } catch { /* no open transaction */ } finally { this.releaseLock(); }
      return { rows: [], rowCount: 0 };
    }
    if (!params.length) {
      if (sql.split(';').map((part) => part.trim()).filter(Boolean).length > 1) return this.execScript(sql);
    }
    const { sql: translated, params: bound } = translateQuery(sql, params);
    return this.run(translated, bound);
  }

  /** LISTEN/NOTIFY is not part of SQLite; order changes are polled instead. */
  startListening() {
    if (this.listener) return;
    const signature = () => {
      try {
        return this.db.prepare(
          "SELECT (SELECT count(*) FROM orders) || '/' || (SELECT coalesce(max(updated_at),'') FROM orders) || '/' || (SELECT count(*) FROM case_events) || '/' || (SELECT count(*) FROM payments)",
        ).get().value ?? '';
      } catch {
        return '';
      }
    };
    let previous = signature();
    this.listener = setInterval(() => {
      const next = signature();
      if (next === previous) return;
      previous = next;
      for (const client of this.listeners ?? []) {
        if (!client.closed) client.emit('notification', { channel: 'sb_orders_changed', payload: 'changed' });
      }
    }, 2000);
    this.listener.unref?.();
  }
}

/**
 * Best-effort type for a SELECT alias whose expression is not a plain column. This covers the
 * PostgreSQL JSON operators and simple aggregates the compiled API relies on.
 */
function inferAliasType(sql, column, tables, schema) {
  const alias = String(column).replace(/"/g, '');
  const marker = new RegExp(`\\bAS\\s+("?${alias.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}"?)`, 'i').exec(sql);
  if (!marker) return null;
  const before = sql.slice(0, marker.index);
  const start = Math.max(before.lastIndexOf(','), before.lastIndexOf('('), before.lastIndexOf('SELECT'), before.lastIndexOf('select')) + 1;
  const expression = before.slice(start).trim();
  if (expression.includes('->>')) return 'TEXT';
  if (expression.includes('->') || expression.includes('jsonb_')) return 'JSON_TEXT';
  if (/\b(count|sum|avg)\s*\(/i.test(expression)) return 'INTEGER';
  // Boolean expressions must not inherit the type of the column they test: `verified_at IS NOT
  // NULL AS verified` is a boolean, and `x = $1 AS matches` is a boolean too.
  if (/\bIS\s+(?:NOT\s+)?(?:NULL|TRUE|FALSE|DISTINCT\s+FROM)\b/i.test(expression)) return 'BOOL_INT';
  if (/(?:<>|!=|<=|>=|=|<|>)/.test(expression)) return 'BOOL_INT';
  for (const table of tables) {
    for (const [field, fieldType] of schema.get(table) ?? []) {
      if (new RegExp(`\\b${String(field).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\b`, 'i').test(expression)) return fieldType;
    }
  }
  return null;
}

function removeDatabase(name) {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = join(DIR, `${name}.db${suffix}`);
    if (existsSync(file)) rmSync(file, { force: true });
  }
  caches.delete(join(DIR, `${name}.db`));
}

/**
 * SQLite constraint failures become the PostgreSQL error codes the compiled API branches on,
 * such as `err.code === '23505'` for a duplicate sign-in name.
 */
function pgError(error, sql) {
  const message = String(error?.message ?? '');
  const mapped = new Error(message);
  mapped.cause = error;
  if (/UNIQUE constraint failed/i.test(message)) { mapped.code = '23505'; mapped.detail = message; }
  else if (/FOREIGN KEY constraint failed/i.test(message)) { mapped.code = '23503'; mapped.detail = message; }
  else if (/NOT NULL constraint failed/i.test(message)) { mapped.code = '23502'; mapped.detail = message; }
  else if (/CHECK constraint failed/i.test(message)) { mapped.code = '23514'; mapped.detail = message; }
  else if (/no such table/i.test(message)) { mapped.code = '42P01'; mapped.detail = message; }
  else if (/no such column/i.test(message)) { mapped.code = '42703'; mapped.detail = message; }
  else { mapped.code = error?.code ?? 'XX000'; mapped.detail = message; }
  mapped.sql = String(sql);
  return mapped;
}

export function dbFor(options = {}) {
  let file = options.filename;
  if (!file) {
    let name = options.database;
    if (!name && options.connectionString) {
      try { name = new URL(options.connectionString).pathname.replace(/^\//, '') || 'control'; } catch { name = 'control'; }
    }
    if (!name) name = 'control';
    file = join(DIR, `${name}.db`);
  }
  let db = caches.get(file);
  if (!db) {
    db = new SqliteDb(file);
    caches.set(file, db);
  }
  return db;
}

/** Used by tests and the build script: closes every open SQLite file. */
export function closeAll() {
  const open = [...caches.values()];
  caches.clear();
  for (const db of open) {
    try { db.db.close(); } catch { /* already closed */ }
  }
}
