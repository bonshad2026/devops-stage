/**
 * Verifies the pg -> SQLite delivery end to end: the generated schemas are created through the
 * pg-compatible driver, then a battery of statements taken from the compiled API runs against it.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { translateSchema } from './pg-sqlite/pg-to-sqlite.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sb-translate-'));
process.env.SQLITE_DIR = dir;

const { Pool } = await import('./pg-sqlite/index.mjs');
const { toBool, toTime, closeAll } = await import('./pg-sqlite/db.mjs');

let failures = 0;
const fail = (label, error) => { failures++; console.error(`FAIL ${label}\n  ${error.message}`); };
const pass = (label) => console.log(`ok   ${label}`);

async function build(name, schemaPath) {
  const pool = new Pool({ database: name });
  const { statements, tables } = translateSchema(readFileSync(schemaPath, 'utf8'));
  for (const statement of statements) {
    try { await pool.query(statement); } catch (error) { fail(`${name}: ${statement.split('\n')[0].slice(0, 80)}`, error); }
    }
    await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT now())');
    return { pool, tables };
}

const tenant = await build('sb_t_cafe_mohammad', 'cafe-work/schema.tenant.pg.sql');
const control = await build('sb_control_cafe_mohammad', 'cafe-work/schema.control.pg.sql');
console.log(`tenant tables: ${tenant.tables.size}, control tables: ${control.tables.size}`);

async function run(pool, label, sql, params = []) {
  try {
    const result = await pool.query(sql, params);
    pass(label);
    return result.rows;
  } catch (error) {
    fail(label, error);
    return [];
  }
}

const uuid = '11111111-2222-3333-4444-555555555555';

// --- control plane ---------------------------------------------------------
await run(control.pool, 'tenants lookup', 'SELECT id, slug, name, status, db_name, db_user, db_password_enc FROM tenants WHERE slug = $1', ['cafe-mohammad']);
await run(control.pool, 'schema_migrations', 'SELECT name, checksum FROM schema_migrations');
await run(control.pool, 'pg_roles probe', 'SELECT 1 FROM pg_roles WHERE rolname = $1', ['sb_api_x']);
await run(control.pool, 'to_regclass literal', "SELECT to_regclass('public.tenants') AS name");
await run(control.pool, 'app_settings upsert', 'INSERT INTO app_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', ['messaging', '{"a":1}']);
await run(control.pool, 'app_settings read', 'SELECT value FROM app_settings WHERE key = $1', ['messaging']);
await run(control.pool, 'advisory xact lock', 'SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['walk-in:1:2']);
await run(control.pool, 'advisory lock', 'SELECT pg_advisory_lock(hashtext($1))', ['site_builder_migrations']);
await run(control.pool, 'advisory unlock', 'SELECT pg_advisory_unlock(hashtext($1))', ['site_builder_migrations']);
await run(control.pool, 'kit_tables any + array_position', 'SELECT id, type_key, name, pack, position FROM kit_tables WHERE type_key = ANY($1) ORDER BY array_position($1, type_key), position, created_at', [['products', 'services']]);
await run(control.pool, 'count int + make_interval', 'SELECT count(*)::int AS n FROM otp_codes WHERE phone = $1 AND created_at > now() - make_interval(mins => $2)', ['0912', 10]);
await run(control.pool, 'insert otp row', 'INSERT INTO otp_codes (phone, purpose, code_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))', ['0912', 'login', 'hash', 10]);
const lastOtp = await run(control.pool, 'aggregate alias type', 'SELECT max(created_at) AS last FROM otp_codes WHERE phone = $1', ['0912']);
if (lastOtp[0]?.last instanceof Date) pass('aggregate alias -> Date');
else fail('aggregate alias -> Date', new Error(`got ${typeof lastOtp[0]?.last}`));
await run(control.pool, 'string concat', "SELECT (SELECT count(*) FROM users) || '/' || coalesce(max(updated_at),'') AS value FROM users");
await run(control.pool, 'update returning timestamp', 'UPDATE app_settings SET value = $2, updated_at = now() WHERE key = $1 RETURNING updated_at', ['messaging', '{"b":2}']);
await run(control.pool, 'insert do nothing', 'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['messaging', '{"c":3}']);
await run(control.pool, 'localtimestamp', 'SELECT localtimestamp AS local');
await run(control.pool, 'interval arithmetic', "SELECT now() - interval '20 minutes' AS past, now() + interval '1 day' AS future");
await run(control.pool, 'insert returning id', "INSERT INTO tenants (id, slug, name, status, db_name, db_user, db_password_enc) VALUES ($1,$2,$3,'active',$4,$5,$6) RETURNING id", [uuid, 't', 'n', 'sb_t_x', 'sb_api_x', 'enc']);
await run(control.pool, 'select into transaction', 'BEGIN');
await run(control.pool, 'rollback', 'ROLLBACK');
try {
  await control.pool.query("INSERT INTO tenants (id, slug, name, status, db_name, db_user, db_password_enc) VALUES ($1,$2,$3,'active',$4,$5,$6)", [uuid, 't', 'n', 'sb_t_x', 'sb_api_x', 'enc']);
  fail('duplicate insert -> 23505', new Error('no error'));
} catch (error) {
  if (error.code === '23505') pass('duplicate insert -> 23505');
  else fail('duplicate insert -> 23505', new Error(`code ${error.code}`));
}
await run(control.pool, 'any param no cast', 'SELECT id FROM kit_tables WHERE type_key = ANY($1) AND position > $2', [['a'], 1]);

// --- tenant ---------------------------------------------------------------
await run(tenant.pool, 'seed site settings', "INSERT INTO site_settings (id, settings) VALUES (1, '{\"modules\":{\"products\":true}}'::jsonb) ON CONFLICT (id) DO NOTHING");
const modules = await run(tenant.pool, "settings->'modules'", "SELECT settings->'modules' AS modules FROM site_settings WHERE id = 1");
if (modules[0]?.modules && modules[0].modules.products === true) pass('modules alias -> object');
else fail('modules alias -> object', new Error(`got ${JSON.stringify(modules[0]?.modules)}`));
await run(tenant.pool, 'jsonb_set', "UPDATE site_settings SET settings = jsonb_set(settings, '{modules}', $1::jsonb) WHERE id = 1", ['{"products":true}']);
await run(tenant.pool, 'nested ->>', "SELECT coalesce(settings->'modules'->>'products', 'false') AS x FROM site_settings WHERE id = 1");
await run(tenant.pool, 'noIndex boolean', "SELECT slug, is_home, published_at FROM pages WHERE published IS NOT NULL AND NOT coalesce((published_seo->>'noIndex')::boolean, false)");
await run(tenant.pool, 'assets insert returning uuid', "INSERT INTO assets (id, storage_key, original_name, content_type, size_bytes, visibility, kind) VALUES ($1,'public/x.jpg','x.jpg','image/jpeg',10,'public','image') RETURNING id", [uuid]);
await run(tenant.pool, 'uuid[] membership', "SELECT id, storage_key FROM assets WHERE id = ANY($1::uuid[]) AND visibility = 'public' AND deleted_at IS NULL", [[uuid]]);
await run(tenant.pool, 'interval day', "SELECT id, original_name FROM request_files WHERE id = ANY($1::uuid[]) AND lead_id IS NULL AND request_type = $2 AND field = $3 AND created_at > now() - interval '1 day'", [[uuid], 'contact', 'file']);
await run(tenant.pool, 'delete returning', "DELETE FROM request_files WHERE lead_id IS NULL AND created_at < now() - interval '1 day' RETURNING storage_key");
await run(tenant.pool, 'leads insert do nothing returning', "INSERT INTO leads (id, type, name, phone, number, details) VALUES ($1,'contact','n','0912',7,'{}') ON CONFLICT DO NOTHING RETURNING id", [uuid]);
await run(tenant.pool, 'jsonb_build_object', "INSERT INTO case_events (lead_id, kind, data, actor_user_id) VALUES ($1, 'assigned', jsonb_build_object('to', $2::text), NULL)", [uuid, 'someone']);
await run(tenant.pool, 'jsonb merge', "UPDATE case_events SET data = data || jsonb_build_object('delivery', $2::jsonb) WHERE lead_id = $1", [uuid, '{"ok":true}']);
await run(tenant.pool, 'numeric aggregate', "SELECT min((data->>$2)::numeric)::text AS min, max((data->>$2)::numeric)::text AS max FROM collection_items", ['price']);
await run(tenant.pool, 'boolean cast compare', "SELECT coalesce((data->>'available')::boolean, false) = $1 AS ok FROM collection_items", [true]);
await run(tenant.pool, 'date compare', "SELECT (coalesce(data->>'deadline', '') = '' OR (data->>'deadline')::date >= current_date) AS future FROM collection_items");
await run(tenant.pool, 'timestamp compare', "SELECT (data->>'starts')::timestamp >= localtimestamp AS upcoming FROM collection_items");
await run(tenant.pool, 'jsonb ?| operator', "SELECT coalesce(data->'tags' ?| $1::text[], false) AS hit FROM collection_items", [['a', 'b']]);
await run(tenant.pool, 'jsonb ? operator', "SELECT coalesce(data->'tags' ? $1, false) AS hit FROM collection_items", ['a']);
await run(tenant.pool, 'jsonb_typeof', "SELECT id FROM collection_items WHERE data IS NOT NULL AND jsonb_typeof(data) <> 'null' AND data <> '[]'::jsonb");
await run(tenant.pool, 'products list', "SELECT slug, updated_at FROM products WHERE status = 'published' ORDER BY position, created_at LIMIT 20");
await run(tenant.pool, 'select for update', 'SELECT id FROM orders WHERE id = $1 FOR UPDATE', [uuid]);
await run(tenant.pool, 'orders count', "SELECT count(*)::int AS n FROM orders WHERE created_at > now() - interval '1 day'");
await run(tenant.pool, 'phone normalisation', "SELECT regexp_replace(regexp_replace(translate($1, '\u06F0\u06F1', '01'), '[^0-9+]', '', 'g'), '^(\\+98|0098)', '0') AS phone", ['۰۹۱۲']);
await run(tenant.pool, 'array_position order', 'SELECT id, data FROM collection_items ORDER BY array_position($1, slug), position', [['a', 'b']]);
await run(tenant.pool, 'distinct', 'SELECT DISTINCT slug FROM pages WHERE slug IS NOT NULL');
await run(tenant.pool, 'case when update', 'UPDATE customers SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END WHERE id = $1', [uuid, 5, 15]);
await run(tenant.pool, 'customers insert as alias', "INSERT INTO customers AS c (phone, name, kind, verified_at, last_login_at) VALUES ($1, '', $2, now(), now()) RETURNING id", ['0912', 'walkin']);
// The compiled signup path returns a qualified list: `... RETURNING c.id, ..., c.x IS NOT NULL AS y`.
await run(tenant.pool, 'customers signup returning alias columns', "INSERT INTO customers AS c (phone, name, password_hash, kind, organization, verified_at) VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() ELSE NULL END) RETURNING c.id, c.name, c.phone, c.email, c.password_hash IS NOT NULL AS has_password, c.kind, c.organization, c.addresses, c.verified_at IS NOT NULL AS verified", ['0913', 'Ali', null, 'shop', '', true]);
// Statement-level guard: qualifiers may appear in nested calls too.
await run(tenant.pool, 'update returning qualified column', "UPDATE customers SET name = $2 RETURNING c.id, c.name", [uuid, 'Ali']);

// --- helper semantics -----------------------------------------------------
const checks = [
  ['toBool true', toBool('true') === 1],
  ['toBool false', toBool('false') === 0],
  ['toBool null', toBool(null) === null],
  ['toTime date', toTime('2026-01-02') === '2026-01-02T00:00:00.000Z'],
  ['toTime passthrough', toTime('2026-01-02T03:04:05.000Z') === '2026-01-02T03:04:05.000Z'],
];
for (const [label, ok] of checks) { if (ok) pass(label); else fail(label, new Error('unexpected value')); }

await closeAll();
try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows keeps the WAL handle open briefly. */ }
console.log(failures ? `\n${failures} failure(s)` : '\nall statements executed');
process.exit(failures ? 1 : 0);

