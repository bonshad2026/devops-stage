/**
 * PostgreSQL -> SQLite translation for the single-site SQLite delivery.
 *
 * The compiled API keeps emitting PostgreSQL SQL; this module rewrites each statement into
 * SQLite's dialect on the way in. Two entry points:
 *
 *   translateQuery(sql, params)   runtime DML: placeholders, casts, functions, jsonb operators
 *   translateSchema(pgDumpSql)    `pg_dump --schema-only` text -> SQLite DDL
 *
 * String literals, dollar-quoted bodies and comments are protected: SQL is split into code/text
 * segments and only code is rewritten. Inside `translateQuery` text segments become numbered
 * sentinels so patterns such as `now() - interval '20 minutes'` can still be recognised across
 * the segment boundary, then the literal text is restored afterwards.
 */

const FMT = "strftime('%Y-%m-%dT%H:%M:%fZ','now'";
/** Marker standing in for a bound parameter while the statement is rewritten. */
const PARAM = '\u0001';
const TEXT_OPEN = '\u0002';
const TEXT_CLOSE = '\u0003';

const NOW = `${FMT})`;
const withModifier = (expression) => `${FMT},${expression})`;
export const NOW_LITERAL = NOW;

/**
 * Regex sources for the values that can appear inside code: a protected string literal sentinel,
 * an inline SQL literal, or a bound-parameter marker.
 */
const LIT_SRC = '\u0002\\d+\u0003';
const STR_SRC = "'(?:[^']|'')*'";
const VAL_SRC = `(?:${LIT_SRC}|${STR_SRC}|\\u0001)`;
/** Same, plus a bare `?` so statements translated without the marker still match. */
const ANY_VAL_SRC = `(?:${LIT_SRC}|${STR_SRC}|\\u0001|\\?)`;

/** Splits SQL into [{kind:'code'|'text', value}] segments. */
export function segments(sql) {
  const out = [];
  let code = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end + 1;
      if (code) out.push({ kind: 'code', value: code });
      code = '';
      out.push({ kind: 'text', value: sql.slice(i, stop) });
      i = stop - 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      if (code) out.push({ kind: 'code', value: code });
      code = '';
      out.push({ kind: 'text', value: sql.slice(i, stop) });
      i = stop - 1;
      continue;
    }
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

/** Splits a SQL script into statements, honouring quotes, dollar quotes and comments. */
export function splitStatements(sql) {
  const statements = [];
  let current = '';
  for (const part of segments(sql)) {
    if (part.kind === 'text') { current += part.value; continue; }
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

/** pg_dump / psql preamble statements that mean nothing to SQLite. */
function isNoise(statement) {
  return /^(SET\b|SELECT pg_catalog\.set_config|SELECT pg_catalog\.|CREATE EXTENSION|COMMENT ON|GRANT |REVOKE |ALTER DEFAULT PRIVILEGES|\\restrict|\\unrestrict)/i.test(statement);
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

const UNIT_NAMES = {
  ms: 'milliseconds', milli: 'milliseconds', millis: 'milliseconds',
  s: 'seconds', sec: 'seconds', secs: 'seconds', second: 'seconds', seconds: 'seconds',
  min: 'minutes', mins: 'minutes', minute: 'minutes', minutes: 'minutes',
  h: 'hours', hr: 'hours', hrs: 'hours', hour: 'hours', hours: 'hours',
  d: 'days', day: 'days', days: 'days', w: 'days', week: 'days', weeks: 'days',
  month: 'months', months: 'months', y: 'years', year: 'years', years: 'years',
};

const unitName = (unit) => UNIT_NAMES[String(unit).toLowerCase()] ?? String(unit).toLowerCase();

/** `interval '20 minutes'` -> `-20 minutes` / `+1 day`, or null when it is not a literal interval. */
function intervalModifier(text, sign) {
  const literal = String(text).trim().replace(/^'|'$/g, '');
  const match = /^\s*([+-]?\d+(?:\.\d+)?)\s+([A-Za-z]+)s?\s*$/.exec(literal);
  if (match) {
    const n = Number(match[1]);
    return `${n < 0 ? '-' : sign}${Math.abs(n)} ${unitName(match[2])}`;
  }
  const clock = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(literal);
  if (clock) {
    const seconds = Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0);
    return `${sign}${seconds} seconds`;
  }
  return null;
}

/** Rewrites the PostgreSQL scalar functions the API relies on into SQLite equivalents. */
function rewriteTimeFunctions(code, literalAt) {
  let out = code;

  // now() +/- interval '20 minutes' — the literal may be sentinel-wrapped in runtime SQL.
  out = out.replace(
    /now\s*\(\s*\)\s*([+-])\s*interval\s*(\u0002\d+\u0003|'[^']*')/gi,
    (whole, sign, operand) => {
      const modifier = intervalModifier(literalAt(operand), sign);
      return modifier ? withModifier(`'${modifier}'`) : whole;
    },
  );

  // now() +/- make_interval(mins => $2) — the bound number becomes a strftime modifier.
  out = out.replace(
    /now\s*\(\s*\)\s*([+-])\s*make_interval\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*=>\s*([^()]*?)\s*\)/gi,
    (_, sign, unit, expression) => withModifier(`'${sign}' || (${expression.trim()}) || ' ${unitName(unit)}'`),
  );

  out = out.replace(/\bnow\s*\(\s*\)/gi, NOW);
  out = out.replace(/\blocaltimestamp\b/gi, NOW);
  out = out.replace(/\bcurrent_timestamp\b/gi, NOW);
  out = out.replace(/\bcurrent_date\b/gi, "strftime('%Y-%m-%d','now')");
  return out;
}

const NUMERIC_CASTS = 'int|integer|int2|int4|int8|bigint|smallint|numeric|decimal|float|float4|float8|real|double\\s+precision';
const TIME_CASTS = 'date|timestamp|timestamptz|timestamp\\s+with\\s+time\\s+zone|timestamp\\s+without\\s+time\\s+zone';

/** Maps PostgreSQL casts onto SQLite behaviour instead of dropping their meaning. */
function rewriteCasts(code) {
  let out = code;
  // boolean: `(x)::boolean` and `x::boolean` both become the sb_bool() helper.
  out = out.replace(/\(\s*([^()]*)\s*\)\s*::\s*(?:boolean|bool)\b/gi, 'sb_bool($1)');
  out = out.replace(new RegExp(`(\\u0001|[A-Za-z_][A-Za-z0-9_.]*|${VAL_SRC})\\s*::\\s*(?:boolean|bool)\\b`, 'gi'), 'sb_bool($1)');
  // time: normalise text timestamps so mixed precision still compares correctly.
  out = out.replace(new RegExp(`\\(\\s*([^()]*)\\s*\\)\\s*::\\s*(?:${TIME_CASTS})\\b`, 'gi'), 'sb_time($1)');
  out = out.replace(new RegExp(`(\\u0001|[A-Za-z_][A-Za-z0-9_.]*|${VAL_SRC})\\s*::\\s*(?:${TIME_CASTS})\\b`, 'gi'), 'sb_time($1)');
  // numeric: `count(*)::int` etc. get a numeric coercion so text never wins a comparison.
  out = out.replace(new RegExp(`\\(\\s*([^()]*)\\s*\\)\\s*::\\s*(?:${NUMERIC_CASTS})\\b`, 'gi'), '($1)+0');
  out = out.replace(new RegExp(`(\\u0001|[A-Za-z_][A-Za-z0-9_.]*|${VAL_SRC})\\s*::\\s*(?:${NUMERIC_CASTS})\\b`, 'gi'), '($1)+0');
  // Array types only mark a parameter as an array; the value travels as JSON text.
  out = out.replace(/::\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(\s*\[\s*\])+/g, '');
  // Everything else (text, uuid, jsonb, ...) needs no equivalent in SQLite.
  out = out.replace(/::\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(\s+(?:with|without)\s+time\s+zone)?/g, '');
  return out;
}

/** jsonb operators and array membership, expressed with helpers registered on the connection. */
function rewriteOperators(code) {
  let out = code;
  out = out.replace(/=\s*ANY\s*\(\s*ARRAY\s*\[([^\]]*)\]\s*\)/gi, (_, list) => `IN (${list.trim()})`);
  out = out.replace(/<>\s*ALL\s*\(\s*ARRAY\s*\[([^\]]*)\]\s*\)/gi, (_, list) => `NOT IN (${list.trim()})`);
  out = out.replace(/=\s*ANY\s*\(\s*(\u0001|\?)\s*\)/gi, 'IN (SELECT value FROM json_each($1))');
  out = out.replace(/<>\s*ALL\s*\(\s*(\u0001|\?)\s*\)/gi, 'NOT IN (SELECT value FROM json_each($1))');
  out = out.replace(/ARRAY\s*\[([^\]]*)\]/gi, '($1)');
  // jsonb key existence: `x ? 'key'` and any-of `x ?| $1::text[]`.
  out = out.replace(new RegExp(`([A-Za-z_][A-Za-z0-9_.]*(?:->>?\\s*${ANY_VAL_SRC})?)\\s*\\?\\|(?!=)\\s*(${ANY_VAL_SRC})`, 'g'), 'jsonb_exists_any($1, $2)');
  out = out.replace(new RegExp(`([A-Za-z_][A-Za-z0-9_.]*(?:->>?\\s*${ANY_VAL_SRC})?)\\s*\\?(?!=)\\s*(${ANY_VAL_SRC})`, 'g'), 'jsonb_exists($1, $2)');
  // jsonb object merge keeps explicit nulls.
  out = rewriteJsonbMerge(out);
  out = out.replace(/(\u0001)\s*\|\|\s*jsonb_build_object/gi, 'jsonb_concat($1, jsonb_build_object)');
  out = out.replace(/\bILIKE\b/gi, 'LIKE');
  out = out.replace(/([A-Za-z_][A-Za-z0-9_."]*)\s*~\s*/g, '$1 REGEXP ');
  // SQLite has a newer built-in jsonb_set that expects its own `$` path syntax; use our
  // PostgreSQL-compatible helper instead.
  out = out.replace(/\bjsonb_set\s*\(/gi, 'sb_jsonb_set(');
  out = out.replace(/\bfor\s+update\s+of\s+[A-Za-z_][A-Za-z0-9_]*(\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*/gi, '');
  out = out.replace(/\bfor\s+update\b/gi, '');
  out = out.replace(/\bLEAST\s*\(/gi, 'min(');
  out = out.replace(/\bGREATEST\s*\(/gi, 'max(');
  out = out.replace(/\btrue\b/gi, '1');
  out = out.replace(/\bfalse\b/gi, '0');
  // `INSERT INTO t AS alias (...)`: SQLite has no target alias, so drop it. The statement's own
  // RETURNING list may still qualify its columns through that alias (`RETURNING c.id`), which
  // SQLite rejects because RETURNING accepts bare column names only.
  out = out.replace(/\bINSERT\s+INTO\s+([A-Za-z_][A-Za-z0-9_.]*)\s+AS\s+[A-Za-z_][A-Za-z0-9_]*\b/gi, 'INSERT INTO $1');
  const returning = /\bRETURNING\b/i.exec(out);
  if (returning) {
    const head = out.slice(0, returning.index + returning[0].length);
    out = head + unqualifyColumnReferences(out.slice(returning.index + returning[0].length));
  }
  return out;
}

/** `c.id, c.name` -> `id, name` for a RETURNING list; string sentinels and EXCLUDED.x survive. */
function unqualifyColumnReferences(list) {
  return list.replace(/(^|[^A-Za-z0-9_."'])([A-Za-z_][A-Za-z0-9_]*)\.(?=[A-Za-z_"])/g, '$1');
}

/** Rewrites `A || jsonb_build_object(...)` into `jsonb_concat(A, jsonb_build_object(...))`. */
function rewriteJsonbMerge(code) {
  let out = code;
  const pattern = new RegExp(`([A-Za-z_][A-Za-z0-9_.]*(?:->>?\\s*${ANY_VAL_SRC})?)\\s*\\|\\|\\s*jsonb_build_object\\s*\\(`, 'gi');
  for (let guard = 0; guard < 100; guard++) {
    const match = pattern.exec(out);
    if (!match) break;
    const open = out.indexOf('(', match.index + match[0].length - 'jsonb_build_object'.length);
    let depth = 0;
    let close = -1;
    for (let i = open; i < out.length; i++) {
      const ch = out[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) { close = i; break; }
      } else if (ch === "'") {
        const end = out.indexOf("'", i + 1);
        if (end === -1) break;
        i = end;
      }
    }
    if (close === -1) break;
    const arguments_ = out.slice(open + 1, close);
    out = `${out.slice(0, match.index)}jsonb_concat(${match[1]}, jsonb_build_object(${arguments_}))${out.slice(close + 1)}`;
  }
  return out;
}

/** All code-only rewrites, shared by runtime DML and schema DDL. */
export function rewriteCode(sql, literalAt = () => '') {
  let out = sql;
  // SQLite wants a parenthesised DEFAULT expression; the migrator creates its bookkeeping table
  // with `applied_at timestamptz NOT NULL DEFAULT now()`.
  out = out.replace(/\bdefault\s+now\s*\(\s*\)/gi, `default (${NOW})`);
  out = out.replace(/\bdefault\s+current_timestamp\b/gi, `default (${NOW})`);
  out = rewriteTimeFunctions(out, literalAt);
  out = rewriteCasts(out);
  out = rewriteOperators(out);
  out = out.replace(/\bpublic\./gi, '');
  out = out.replace(/\bdefault\s+(?!\()([A-Za-z_][A-Za-z0-9_]*\s*\([^()]*\))/gi, 'default ($1)');
  return out.replace(/\s+/g, ' ').trim();
}

const stripCasts = (value) => value.replace(/::\s*(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*(?:\s+(?:with|without)\s+time\s+zone)?)(\s*\[\s*\])?/g, '');

/** Rewrites a constant expression (DEFAULT / CHECK bodies) to SQLite. */
export function translateExpression(value) {
  const parts = segments(value);
  const texts = [];
  const code = parts
    .map((part) => (part.kind === 'text' ? `${TEXT_OPEN}${texts.push(part.value) - 1}${TEXT_CLOSE}` : part.value))
    .join('');
  const rewritten = rewriteCode(code, (operand) => {
    const match = new RegExp(`${TEXT_OPEN}(\\d+)${TEXT_CLOSE}`).exec(operand);
    return match ? texts[Number(match[1])] : operand;
  });
  return rewritten.replace(new RegExp(`${TEXT_OPEN}(\\d+)${TEXT_CLOSE}`, 'g'), (_, index) => texts[Number(index)] ?? '');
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
  let sqliteType = mapType(typeMatch[0]);
  let modifiers = rest.trim().slice(typeMatch[0].length);
  // `text[]` style arrays travel as JSON text; the driver restores them to JS arrays.
  if (/^\[\s*\]/.test(modifiers.trim())) {
    sqliteType = 'ARRAY_TEXT';
    modifiers = modifiers.trim().slice(2);
  }
  modifiers = modifiers.replace(/\bCOLLATE\s+"?[A-Za-z_][A-Za-z0-9_]*"?/gi, '');
  modifiers = translateExpression(modifiers);
  modifiers = modifiers.replace(/DEFAULT\s+(?!\()([A-Za-z_][A-Za-z0-9_]*\s*\([^()]*\))/gi, 'DEFAULT ($1)');
  return `${name} ${sqliteType}${modifiers ? ' ' + modifiers : ''}`;
}

function bare(name) {
  return name.replace(/^public\./i, '').replace(/^"|"$/g, '');
}

/** Translates a table constraint clause (CHECK/UNIQUE/PRIMARY KEY/FOREIGN KEY/EXCLUDE). */
function translateTableConstraint(clause) {
  const named = /^CONSTRAINT\s+("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*)\s+([\s\S]+)$/i.exec(clause.trim());
  const body = named ? named[2] : clause.trim();
  const expanded = body
    .replace(/^PRIMARY KEY\s*\(([^)]*)\)/i, 'PRIMARY KEY ($1)')
    .replace(/^UNIQUE\s*\(([^)]*)\)/i, 'UNIQUE ($1)');
  return translateExpression(expanded.replace(/REFERENCES\s+public\./gi, 'REFERENCES '));
}

function translateIndex(statement) {
  const unique = /^CREATE\s+UNIQUE\s+INDEX/i.test(statement) ? 'UNIQUE ' : '';
  const match = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+([A-Za-z_][A-Za-z0-9_]*)\s+ON\s+([A-Za-z_][A-Za-z0-9_.]*)\s+USING\s+\w+\s*\(([\s\S]*?)\)\s*(WHERE\s+[\s\S]*)?$/i.exec(statement.trim());
  if (!match) return null;
  const [, name, table, columns, where] = match;
  const cols = translateExpression(columns);
  const predicate = where ? ` WHERE ${translateExpression(where.replace(/^WHERE\s+/i, ''))}` : '';
  return `CREATE ${unique}INDEX IF NOT EXISTS ${name} ON ${bare(table)} (${cols})${predicate}`;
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

  for (const rawStatement of raw) {
    // pg_dump prefixes each object with `--` banner comments; parse only the SQL itself.
    const statement = rawStatement.replace(/^(?:\s*(?:--[^\n]*\n|(?:\/\*[\s\S]*?\*\/)))*\s*/, '').trim();
    if (/^CREATE FUNCTION|^CREATE TRIGGER|^CREATE SEQUENCE|^ALTER SEQUENCE|^CREATE POLICY|^ALTER POLICY/i.test(statement)) continue;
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
          if (/EXCLUDE/i.test(part)) continue;
          tableConstraints.push(translateTableConstraint(part));
          continue;
        }
        const column = translateColumn(part);
        if (!column) continue;
        columns.push(column);
        const field = column.split(/\s+/);
        types.set(bare(field[0]), field[1]);
      }
      tables.set(name, { columns, constraints: tableConstraints, types, defaults: new Map() });
      continue;
    }
    if (/^ALTER TABLE[\s\S]*ADD CONSTRAINT/i.test(statement)) {
      const table = bare(/^ALTER TABLE\s+(?:ONLY\s+)?([A-Za-z_][A-Za-z0-9_.]*)/i.exec(statement)[1]);
      const constraint = /ADD CONSTRAINT\s+(?:[A-Za-z_][A-Za-z0-9_]*\s+)?([\s\S]+)$/i.exec(statement)[1];
      if (/^EXCLUDE/i.test(constraint)) continue;
      const list = constraints.get(table) ?? [];
      list.push(translateTableConstraint(constraint));
      constraints.set(table, list);
      continue;
    }
    if (/^ALTER TABLE[\s\S]*ALTER COLUMN[\s\S]*SET DEFAULT\s+nextval/i.test(statement)) {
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

/** Runtime translation of a parameterised statement. */
export function translateQuery(sql, params = []) {
  const trimmed = sql.trim();
  const sequenceRestart = /^ALTER\s+SEQUENCE\s+("?[A-Za-z_][A-Za-z0-9_.]*"?)\s+RESTART\s+WITH\s+(\d+)$/i.exec(trimmed);
  if (sequenceRestart) return { sql: 'SELECT seq_restart(?, ?)', params: [bare(sequenceRestart[1]), Number(sequenceRestart[2])] };

  const texts = [];
  const order = [];
  let code = '';
  for (const part of segments(sql)) {
    if (part.kind === 'text') {
      code += `${TEXT_OPEN}${texts.push(part.value) - 1}${TEXT_CLOSE}`;
      continue;
    }
    code += part.value.replace(/\$(\d+)/g, (_, index) => {
      // SQLite's `?` has no parameter number: every PostgreSQL placeholder occurrence needs
      // its own positional parameter, even when the same `$n` is repeated in the statement.
      order.push(Number(index));
      return PARAM;
    });
  }

  const literalAt = (operand) => {
    const match = new RegExp(`${TEXT_OPEN}(\\d+)${TEXT_CLOSE}`).exec(operand);
    return match ? texts[Number(match[1])] : operand;
  };
  const rewritten = rewriteCode(code, literalAt);
  const restored = rewritten.replace(new RegExp(`${TEXT_OPEN}(\\d+)${TEXT_CLOSE}`, 'g'), (_, index) => texts[Number(index)] ?? '');
  return { sql: restored.split(PARAM).join('?'), params: order.map((index) => bindValue(params[Number(index) - 1])) };
}

/** Converts a JavaScript value into something node:sqlite accepts as a bind parameter. */
export function bindValue(raw) {
  if (raw === undefined || raw === null) return null;
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return JSON.stringify(raw);
  if (typeof raw === 'object') return JSON.stringify(raw);
  return raw;
}
