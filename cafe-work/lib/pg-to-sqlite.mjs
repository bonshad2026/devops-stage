/**
 * PostgreSQL -> SQLite translation used by the single-site SQLite delivery.
 *
 * Two entry points:
 *   translateQuery(sql, params)  runtime DML: placeholders, casts, functions, json concat
 *   translateSchema(pgDumpSql)   pg_dump --schema-only text -> SQLite DDL statements
 *
 * The translators never touch string literals or comments: SQL is first split into
 * code/text segments, and only code segments are rewritten.
 */

const TIMESTAMP_EXPR = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

/** Splits SQL into [{code|text, value}] segments; text = '...', $tag$...$tag$, --, comments. */
export function segments(sql) {
  const out = [];
  let code = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    // line comment
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end + 1;
      if (code) out.push({ kind: 'code', value: code });
      code = '';
      out.push({ kind: 'text', value: sql.slice(i, stop) });
      i = stop - 1;
      continue;
    }
    // block comment
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      if (code) out.push({ kind: 'code', value: code });
      code = '';
      out.push({ kind: 'text', value: sql.slice(i, stop) });
      i = stop - 1;
      continue;
    }
    // E'...' escape or '...'
    if (ch === "'" || (ch === 'E' && sql[i + 1] === "'")) {
      const ePrefix = ch === 'E' ? 1 : 0;
      let j = i + ePrefix + 1;
      while (j < sql.length) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") { j += 2; continue; }
          break;
        }
        if (sql[j] === '\\' && ePrefix) { j += 2; continue; }
        j++;
      }
      if (code) out.push({ kind: 'code', value: code });
      code = '';
      out.push({ kind: 'text', value: sql.slice(i, Math.min(j + 1, sql.length)) });
      i = j;
      continue;
    }
    // dollar quoted
    if (ch === '$') {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 40));
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length);
        const stop = close === -1 ? sql.length : close + tag[0].length;
        if (code) out.push({ kind: 'code', value: code });
        code = '';
        out.push({ kind: 'text', value: sql.slice(i, stop) });
        i = stop - 1;
        continue;
      }
    }
    code += ch;
  }
  if (code) out.push({ kind: 'code', value: code });
  return out;
}

/** Reassembles segments after mapping (text segments pass through unchanged). */
const join = (parts, mapCode) => parts.map((p) => (p.kind === 'code' ? mapCode(p.value) : p.value)).join('');

/** Splits a SQL script into statements, honouring quotes, dollar quotes and comments. */
export function splitStatements(sql) {
  const statements = [];
  const parts = segments(sql);
  let current = '';
  for (const part of parts) {
    if (part.kind === 'text') {
      current += part.value;
      continue;
    }
    let rest = part.value;
    while (rest.includes(';')) {
      const at = rest.indexOf(';');
      current += rest.slice(0, at);
      const trimmed = current.trim();
      if (trimmed && !isNoise(trimmed)) statements.push(trimmed);
      current = '';
      rest = rest.slice(at + 1);
    }
    current += rest;
  }
  const trimmed = current.trim();
  if (trimmed && !isNoise(trimmed)) statements.push(trimmed);
  return statements;
}

/** pg_dump preamble statements that mean nothing to SQLite. */
function isNoise(statement) {
  return /^(SET\b|SELECT pg_catalog\.set_config|CREATE EXTENSION|COMMENT ON|GRANT |REVOKE |ALTER DEFAULT PRIVILEGES)/i.test(statement);
}

/** Splits a parenthesised list on top-level commas. */
export function splitTopLevel(body, delimiter = ',') {
  const out = [];
  let depth = 0;
  let current = '';
  for (const part of segments(body)) {
    if (part.kind === 'text') { current += part.value; continue; }
    for (const ch of part.value) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (ch === delimiter && depth === 0) {
        out.push(current.trim());
        current = '';
        continue;
      }
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Removes a trailing ::type cast (including array casts) from a code fragment. */
const stripCasts = (value) => value.replace(/::\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*(?:\s+(?:with|without)\s+time\s+zone)?)(\s*\[\s*\])?/g, '');

/** Rewrites a constant expression (DEFAULT / CHECK bodies) to SQLite. */
export function translateExpression(value) {
  let out = stripCasts(value);
  out = out.replace(/\bnow\s*\(\s*\)/gi, TIMESTAMP_EXPR);
  out = out.replace(/=\s*ANY\s*\(\s*ARRAY\s*\[([^\]]*)\]\s*\)/gi, (_, list) => `IN (${list.replace(/\s+/g, ' ').trim()})`);
  out = out.replace(/<>\s*ALL\s*\(\s*ARRAY\s*\[([^\]]*)\]\s*\)/gi, (_, list) => `NOT IN (${list.replace(/\s+/g, ' ').trim()})`);
  out = out.replace(/ARRAY\s*\[([^\]]*)\]/gi, '($1)');
  out = out.replace(/\bILIKE\b/gi, 'LIKE');
  out = out.replace(/([A-Za-z_][A-Za-z0-9_."]*)\s*~\s*/g, '$1 REGEXP ');
  out = out.replace(/\b(true|false)\b/gi, (m) => (m.toLowerCase() === 'true' ? '1' : '0'));
  out = out.replace(/\bLEAST\s*\(/gi, 'min(');
  out = out.replace(/\bGREATEST\s*\(/gi, 'max(');
  return out;
}

const TYPE_MAP = [
  [/^timestamp\s+with\s+time\s+zone/i, 'TIME_TEXT'],
  [/^timestamp\s+without\s+time\s+zone/i, 'TIME_TEXT'],
  [/^timestamp/i, 'TIME_TEXT'],
  [/^date\b/i, 'TIME_TEXT'],
  [/^jsonb/i, 'JSON_TEXT'],
  [/^json\b/i, 'JSON_TEXT'],
  [/^uuid/i, 'TEXT'],
  [/^boolean/i, 'BOOL_INT'],
  [/^bigint/i, 'BIGINT'],
  [/^bigserial/i, 'INTEGER'],
  [/^smallserial|^serial/i, 'INTEGER'],
  [/^smallint|^integer|^int\b/i, 'INTEGER'],
  [/^numeric|^double\s+precision|^real\b/i, 'REAL'],
  [/^character\s+varying/i, 'TEXT'],
  [/^character|^char\b/i, 'TEXT'],
  [/^bytea/i, 'BLOB'],
  [/^text/i, 'TEXT'],
];

const TYPE_PATTERN = new RegExp(
  '^(' +
    [
      'timestamp\\s+with\\s+time\\s+zone',
      'timestamp\\s+without\\s+time\\s+zone',
      'double\\s+precision',
      'character\\s+varying',
      'timestamp',
      'date',
      'jsonb',
      'json',
      'uuid',
      'boolean',
      'bigserial',
      'bigint',
      'serial',
      'smallserial',
      'smallint',
      'integer',
      'numeric',
      'real',
      'character',
      'char',
      'bytea',
      'text',
      'int',
    ].join('|') +
    ')(\\s*\\([^)]*\\))?',
  'i',
);

export function mapType(type) {
  for (const [pattern, mapped] of TYPE_MAP) if (pattern.test(type)) return mapped;
  return 'TEXT';
}

/** Translates one pg_dump column definition into a SQLite column definition. */
function translateColumn(definition) {
  const match = /^("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)\s+([\s\S]+)$/.exec(definition.trim());
  if (!match) return null;
  const [, name, rest] = match;
  const typeMatch = TYPE_PATTERN.exec(rest.trim());
  if (!typeMatch) return null;
  const sqliteType = mapType(typeMatch[0]);
  let modifiers = rest.trim().slice(typeMatch[0].length);
  modifiers = modifiers.replace(/\bCOLLATE\s+"?[A-Za-z_][A-Za-z0-9_]*"?/gi, '');
  modifiers = translateExpression(modifiers);
  // SQLite needs function defaults parenthesised; they already are in the dump except for
  // bare calls such as DEFAULT gen_random_uuid().
  modifiers = modifiers.replace(/DEFAULT\s+(?!\()([A-Za-z_][A-Za-z0-9_]*\s*\([^()]*\))/gi, 'DEFAULT ($1)');
  modifiers = modifiers.replace(/\s+/g, ' ').trim();
  return `${name} ${sqliteType}${modifiers ? ' ' + modifiers : ''}`;
}

/**
 * Translates the dump of one schema (pg_dump --schema-only) into SQLite DDL statements.
 * Returns { statements, tables } where tables maps table name -> { column -> sqlite type }.
 */
export function translateSchema(dump) {
  const raw = splitStatements(dump);
  const tables = new Map();
  const constraints = new Map();
  const defaults = new Map();
  const indexes = [];

  for (const statement of raw) {
    if (/^CREATE FUNCTION|^CREATE TRIGGER|^CREATE SEQUENCE|^ALTER SEQUENCE/i.test(statement)) continue;
    if (/^CREATE TABLE/i.test(statement)) {
      const match = /^CREATE TABLE\s+([A-Za-z_][A-Za-z0-9_.]*)\s*\(([\s\S]*)\)$/i.exec(statement.trim().replace(/;$/, ''));
      if (!match) continue;
      const name = bare(match[1]);
      const parts = splitTopLevel(match[2]);
      const columns = [];
      const tableConstraints = [];
      const types = new Map();
      for (const part of parts) {
        if (/^(CONSTRAINT\s+\S+\s+)?(PRIMARY KEY|UNIQUE|CHECK|FOREIGN KEY|EXCLUDE)\b/i.test(part)) {
          tableConstraints.push(translateTableConstraint(part));
          continue;
        }
        const column = translateColumn(part);
        if (!column) continue;
        columns.push(column);
        types.set(bare(column.split(/\s+/)[0]), column.split(/\s+/)[1]);
      }
      tables.set(name, { columns, constraints: tableConstraints, types, defaults: new Map() });
      continue;
    }
    if (/^ALTER TABLE[^]*?ADD CONSTRAINT/i.test(statement)) {
      const table = bare(/^ALTER TABLE\s+(?:ONLY\s+)?([A-Za-z_][A-Za-z0-9_.]*)/i.exec(statement)[1]);
      const constraint = /ADD CONSTRAINT\s+(?:[A-Za-z_][A-Za-z0-9_]*\s+)?([\s\S]+)$/i.exec(statement)[1];
      const list = constraints.get(table) ?? [];
      list.push(translateTableConstraint(constraint));
      constraints.set(table, list);
      continue;
    }
    if (/^ALTER TABLE[^]*?ALTER COLUMN[^]*?SET DEFAULT\s+nextval/i.test(statement)) {
      const table = bare(/^ALTER TABLE\s+(?:ONLY\s+)?([A-Za-z_][A-Za-z0-9_.]*)/i.exec(statement)[1]);
      const column = /ALTER COLUMN\s+("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)/i.exec(statement)[1];
      const seq = /nextval\s*\(\s*'([^']+)'/i.exec(statement)[1];
      const entry = defaults.get(table) ?? new Map();
      entry.set(bare(column), `DEFAULT (nextval('${bare(seq)}'))`);
      defaults.set(table, entry);
      continue;
    }
    if (/^CREATE\s+(UNIQUE\s+)?INDEX/i.test(statement)) {
      if (/USING\s+gin/i.test(statement)) continue;
      const translated = translateIndex(statement);
      if (translated) indexes.push(translated);
      continue;
    }
  }

  const statements = [];
  statements.push('PRAGMA journal_mode = WAL');
  statements.push('CREATE TABLE IF NOT EXISTS _seq (name TEXT PRIMARY KEY, value INTEGER NOT NULL)');
  for (const [name, table] of tables) {
    const columnDefs = table.columns.map((column) => {
      const columnName = bare(column.split(/\s+/)[0]);
      const extra = (defaults.get(name) ?? new Map()).get(columnName);
      return extra ? `${column} ${extra}` : column;
    });
    const tableConstraints = [...table.constraints, ...(constraints.get(name) ?? [])];
    statements.push(`CREATE TABLE IF NOT EXISTS ${name} (\n  ${[...columnDefs, ...tableConstraints].join(',\n  ')}\n)`);
  }
  statements.push(...indexes);
  return { statements, tables };
}

function bare(name) {
  return name.replace(/^public\./i, '').replace(/^"|"$/g, '');
}

/** Translates a table constraint clause (CHECK/UNIQUE/PRIMARY KEY/FOREIGN KEY/EXCLUDE). */
function translateTableConstraint(clause) {
  const named = /^CONSTRAINT\s+("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)\s+([\s\S]+)$/i.exec(clause.trim());
  const body = named ? named[2] : clause.trim();
  const expanded = body.replace(/^PRIMARY KEY\s*\(([^)]*)\)/i, 'PRIMARY KEY ($1)').replace(/^UNIQUE\s*\(([^)]*)\)/i, 'UNIQUE ($1)');
  return translateExpression(expanded.replace(/REFERENCES\s+public\./gi, 'REFERENCES ')).replace(/\s+/g, ' ').trim();
}

function translateIndex(statement) {
  const unique = /^CREATE\s+UNIQUE\s+INDEX/i.test(statement) ? 'UNIQUE ' : '';
  const match = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+([A-Za-z_][A-Za-z0-9_]*)\s+ON\s+([A-Za-z_][A-Za-z0-9_.]*)\s+USING\s+\w+\s*\(([\s\S]*?)\)\s*(WHERE\s+[\s\S]*)?$/i.exec(statement.trim());
  if (!match) return null;
  const [, name, table, columns, where] = match;
  const cols = translateExpression(columns).replace(/\s*DESC\s*/gi, ' DESC ').replace(/\s+/g, ' ').trim();
  const predicate = where ? ` WHERE ${translateExpression(where.replace(/^WHERE\s+/i, '')).replace(/\s+/g, ' ').trim()}` : '';
  return `CREATE ${unique}INDEX IF NOT EXISTS ${name} ON ${bare(table)} (${cols})${predicate}`;
}

/**
 * Runtime translation of a parameterised statement. Returns { sql, params } with `?`
 * placeholders in first-appearance order (repeated $n values are duplicated).
 */
export function translateQuery(sql, params = []) {
  const trimmed = sql.trim();
  const sequenceRestart = /^ALTER\s+SEQUENCE\s+("?[A-Za-z_][A-Za-z0-9_.]*"?)\s+RESTART\s+WITH\s+(\d+)$/i.exec(trimmed);
  if (sequenceRestart) return { sql: 'SELECT seq_restart(?, ?)', params: [bare(sequenceRestart[1]), Number(sequenceRestart[2])] };

  // Collect placeholder order first (in code segments only).
  const order = [];
  const parts = segments(sql).map((part) => {
    if (part.kind === 'text') return part;
    let value = part.value;
    value = value.replace(/\$(\d+)/g, (_, index) => {
      if (!order.includes(index)) order.push(index);
      return '?';
    });
    return { kind: 'code', value };
  });

  const value = (index) => {
    const raw = params[Number(index) - 1];
    if (raw === undefined) return null;
    if (raw instanceof Date) return raw.toISOString();
    if (typeof raw === 'boolean') return raw ? 1 : 0;
    if (Array.isArray(raw)) return JSON.stringify(raw);
    if (raw !== null && typeof raw === 'object') {
      if (Buffer.isBuffer(raw)) return raw;
      return JSON.stringify(raw);
    }
    return raw;
  };
  const bound = order.map(value);

  // Re-assemble with the interval rewrite: `now() - interval 'N unit'`.
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.kind === 'text') { out += part.value; continue; }
    let code = part.value;
    const next = parts[i + 1];
    const intervalMatch = /interval\s*$/i.exec(code);
    if (intervalMatch && next && next.kind === 'text' && /^'[^']*'$/.test(next.value)) {
      const amount = translateInterval(next.value.slice(1, -1));
      code = code.slice(0, intervalMatch.index) + `${TIMESTAMP_EXPR},'${amount}'`;
      out += code + ')';
      i++; // consume the interval literal
      continue;
    }
    out += code;
  }
  out = translateCode(out);
  return { sql: out, params: bound };
}

function translateInterval(text) {
  const match = /^\s*([+-]?\d+)\s+(second|minute|hour|day|month|year)s?\s*$/i.exec(text);
  if (!match) return text;
  const sign = match[1].startsWith('-') ? '-' : '+';
  const amount = Math.abs(Number(match[1]));
  const unit = match[2].toLowerCase();
  return `${sign}${amount} ${unit}${amount === 1 ? '' : 's'}`;
}

/** Code-only rewrites shared by DML translation. */
function translateCode(sql) {
  let out = sql;
  out = out.replace(/::\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*(?:\s+(?:with|without)\s+time\s+zone)?)(\s*\[\s*\])?/g, '');
  out = out.replace(/\bnow\s*\(\s*\)/gi, TIMESTAMP_EXPR);
  out = out.replace(/\bILIKE\b/gi, 'LIKE');
  out = out.replace(/\bfor\s+update\s+of\s+[A-Za-z_][A-Za-z0-9_]*(\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*/gi, '');
  out = out.replace(/\bfor\s+update\b/gi, '');
  out = out.replace(/\btrue\b/gi, '1').replace(/\bfalse\b/gi, '0');
  out = out.replace(/\bLEAST\s*\(/gi, 'min(').replace(/\bGREATEST\s*\(/gi, 'max(');
  // `x = ANY($1)` (arrays are bound as JSON text) -> membership over json_each.
  out = out.replace(/=\s*ANY\s*\(\s*\?\s*\)/gi, 'IN (SELECT value FROM json_each(?))');
  // jsonb object merge: pg's || on jsonb becomes a JS merge that keeps null values.
  out = out.replace(/([A-Za-z_][A-Za-z0-9_.]*)\s*\|\|\s*(jsonb_build_object\s*\()/gi, 'jsonb_concat($1, $2)');
  out = out.replace(/([A-Za-z_][A-Za-z0-9_.]*)\s*\|\|\s*(\?)/g, 'jsonb_concat($1, $2)');
  return out;
}
