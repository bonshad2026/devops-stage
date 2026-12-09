/**
 * Runtime entry point for the cafe-mohammad delivery.
 *
 * The site used to run as a standalone Liara app with PostgreSQL. This entry point keeps the
 * compiled API untouched, but gives it a pg-compatible SQLite driver when it runs inside the
 * shared bstage container:
 *
 *   - create the control and tenant SQLite files from the translated pg_dump schemas;
 *   - mark the SQL files shipped with the compiled API as already applied, because their SQLite
 *     equivalents are in the translated schemas;
 *   - seed the one-site control record and the owner account;
 *   - import the exported tenant rows once, then restore uploads and set sequences;
 *   - start the API on a private port and the public site/proxy on the port bstage exposes.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, rememberOwnerPassword } from './lib/config.mjs';
import { createAppServer } from './lib/server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const config = loadConfig(here);
const log = (...values) => console.log(new Date().toISOString(), '[cafe]', ...values);
const read = (path) => readFileSync(path, 'utf8');
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// `SQLITE_DIR` must be set by loadConfig before the pg shim is imported: db.mjs reads it while
// its module body is evaluated and otherwise falls back to /data/sqlite.
const pgModule = await import('pg');
const pg = pgModule.default;
const { splitStatements } = pgModule;
const { hash: argonHash } = await import('@node-rs/argon2');
const { decryptSecret, encryptSecret } = await import('./apps/api/dist/common/crypto.js');

/** The plain value of a stored secret, or null when this container's key cannot decrypt it. */
const decryptSecretValue = (value) => {
  try {
    return decryptSecret(value, process.env.TENANT_SECRETS_KEY);
  } catch {
    return null;
  }
};

const sqliteUrl = (name) => `postgres://sqlite:sqlite@sqlite/${name}`;
const control = new pg.Pool({ connectionString: sqliteUrl(config.controlDb) });
const tenant = new pg.Pool({ connectionString: sqliteUrl(config.tenantDb) });

const latestTenantMigration = () => {
  const dir = join(config.apiDir, 'dist', 'database', 'tenant', 'migrations');
  return readdirSync(dir).filter((name) => name.endsWith('.sql')).sort().at(-1) ?? null;
};

async function applySchema(pool, name) {
  const file = join(config.schemaDir, `${name}.sqlite.sql`);
  if (!existsSync(file)) throw new Error(`Missing translated schema: ${file}`);
  await pool.query(read(file));
  log(`schema ready: ${name}`);
}

/** Record the compiled API's migration files as applied so its PostgreSQL migrations are skipped. */
async function markMigrations(pool, directory) {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (now()))',
  );
  for (const name of readdirSync(directory).filter((entry) => entry.endsWith('.sql')).sort()) {
    const checksum = sha256(read(join(directory, name)));
    await pool.query(
      'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING',
      [name, checksum],
    );
  }
}

async function ensureOwner() {
  const email = String(config.ownerEmail).trim().toLowerCase();
  const existing = await control.query('SELECT id, is_platform_admin FROM users WHERE email = $1', [email]);
  if (existing.rows[0]) {
    // This is a single-site deployment: the owner account is the operator, and the admin panel's
    // Platform section (Messaging, payments) only opens for platform admins.
    if (!existing.rows[0].is_platform_admin) {
      await control.query('UPDATE users SET is_platform_admin = true WHERE id = $1', [existing.rows[0].id]);
      log(`granted platform admin to ${email}`);
    }
    return existing.rows[0].id;
  }

  let password = config.ownerPassword;
  if (!password) {
    password = randomBytes(18).toString('base64url');
    rememberOwnerPassword(config, password);
    log(`generated the initial owner password for ${email}; it is stored in ${config.secretsFile}`);
  }
  const passwordHash = await argonHash(password, { algorithm: 2 });
  const created = await control.query(
    `INSERT INTO users (email, password_hash, display_name, is_platform_admin)
     VALUES ($1, $2, 'Owner', true) RETURNING id`,
    [email, passwordHash],
  );
  return created.rows[0].id;
}

async function ensureControlRecords() {
  const ownerId = await ensureOwner();
  const existing = await control.query('SELECT id FROM tenants WHERE slug = $1', [config.slug]);
  const dbPasswordEnc = encryptSecret(randomBytes(24).toString('base64url'), process.env.TENANT_SECRETS_KEY);

  if (!existing.rows[0]) {
    await control.query(
      `INSERT INTO tenants
         (id, slug, name, status, db_name, db_user, db_password_enc, provisioning_step,
          schema_version, created_by, activated_at, updated_at, business_type)
       VALUES ($1, $2, $3, 'active', $4, $5, $6, 'done', $7, $8, now(), now(), '')
       ON CONFLICT (slug) DO NOTHING`,
      [
        config.tenantId,
        config.slug,
        'کافه محمد',
        config.tenantDb,
        config.dbUser,
        dbPasswordEnc,
        latestTenantMigration(),
        ownerId,
      ],
    );
  } else if (existing.rows[0].id !== config.tenantId) {
    throw new Error(`Tenant ${config.slug} exists with a different id; refusing to rewrite it`);
  }

  await control.query(
    `INSERT INTO memberships (user_id, tenant_id, role)
     VALUES ($1, $2, 'owner')
     ON CONFLICT (user_id, tenant_id) DO UPDATE SET role = 'owner'`,
    [ownerId, config.tenantId],
  );
}

async function seedControlSettings() {
  await seedMessagingSettings();
  await control.query(
    `INSERT INTO app_settings (key, value)
     VALUES ('delivery_initial_import', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [{ state: 'complete', slug: config.slug }],
  );
}

/**
 * Seeds the messaging settings and repairs the exported Kavenegar secret.
 *
 * The export carries a Kavenegar API key encrypted with the standalone app's key. This container
 * generates its own key, so that value can no longer be decrypted: the OTP sender fails with "SMS
 * is not set up yet" and the Platform → Messaging page answers 500. Re-encrypt the value with this
 * container's key when CAFE__KAVENEGAR_API_KEY provides the plain key, and otherwise clear the
 * stale value so the panel loads and the key can be saved there.
 */
async function seedMessagingSettings() {
  const messagingPath = join(config.restoreDir, 'messaging.json');
  if (!existsSync(messagingPath)) return;

  const exported = JSON.parse(read(messagingPath));
  const stored = await control.query("SELECT value FROM app_settings WHERE key = 'messaging'");
  let current = stored.rows[0]?.value ?? exported;
  if (!stored.rows[0]) {
    await control.query(
      `INSERT INTO app_settings (key, value) VALUES ('messaging', $1)
       ON CONFLICT (key) DO NOTHING`,
      [exported],
    );
    // A boot that just seeded the export still needs the repair below: the exported secret belongs
    // to the standalone app's key, never to this container's key.
  }

  const storedKey = current?.sms?.apiKey ?? '';
  const plain = decryptSecretValue(storedKey);
  const key = config.smsApiKey;
  // Nothing to do when the stored value already matches the configured key, and when there is no
  // configured key but the stored value decrypts.
  if (key ? plain === key : storedKey === '' || plain !== null) return;

  const sms = { ...current.sms, apiKey: key ? encryptSecret(key, process.env.TENANT_SECRETS_KEY) : '', enabled: Boolean(key) };
  await control.query(
    `INSERT INTO app_settings (key, value) VALUES ('messaging', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [{ ...current, sms }],
  );
  log(key
    ? 'stored the configured Kavenegar key in the messaging settings'
    : 'cleared the exported messaging secret this container cannot decrypt; save the Kavenegar key in the admin panel');
}

async function clearTenantTables() {
  const names = await tenant.query(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('schema_migrations', '_seq') ORDER BY name",
  );
  for (const { name } of names.rows) {
    await tenant.query(`DELETE FROM "${String(name).replaceAll('"', '""')}"`);
  }
}

async function importTenantRows() {
  const marker = join(config.uploadsDir, '.site-data-loaded');
  if (existsSync(marker)) {
    log('tenant rows already imported; keeping the current SQLite data');
    return;
  }

  const dump = join(config.restoreDir, 'site.sql');
  if (!existsSync(dump)) throw new Error(`Missing tenant dump: ${dump}`);
  log('importing exported tenant rows into SQLite');
  await clearTenantTables();

  const sql = read(dump)
    .replace(/^\\(un)?restrict(?:\s+\S+)?\s*$/gm, '')
    // pg_dump banners are comments, but they make the statement splitter treat the following
    // `SET` as part of one oversized comment-prefixed statement.
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  const statements = splitStatements(sql);
  await tenant.query('BEGIN');
  try {
    for (const [index, statement] of statements.entries()) {
      await tenant.query(statement);
      if ((index + 1) % 500 === 0) log(`imported ${index + 1}/${statements.length} statements`);
    }
    await tenant.query('COMMIT');
  } catch (error) {
    await tenant.query('ROLLBACK');
    throw error;
  }

  await restoreSequences('tenant');
  extractUploads();
  writeFileSync(marker, new Date().toISOString());
  log(`tenant import complete: ${statements.length} statements`);
}

async function restoreSequences(name) {
  const file = join(config.schemaDir, `${name}.sequences.json`);
  if (!existsSync(file)) return;
  const sequences = JSON.parse(read(file));
  const pool = name === 'control' ? control : tenant;
  for (const { sequence, table, column } of sequences) {
    const result = await pool.query(
      `SELECT max("${String(column).replaceAll('"', '""')}") AS value FROM "${String(table).replaceAll('"', '""')}"`,
    );
    const value = result.rows[0]?.value;
    if (value !== null && value !== undefined) {
      await pool.query('SELECT setval($1, $2)', [sequence, Number(value)]);
    }
  }
}

function extractUploads() {
  const archive = join(config.restoreDir, 'uploads.tar.gz');
  if (!existsSync(archive)) return;
  mkdirSync(config.uploadsDir, { recursive: true });
  const args = ['-xzf', archive, '-C', config.uploadsDir];
  if (process.platform === 'win32') args.unshift('--force-local');
  execFileSync('tar', args, { stdio: 'inherit' });
  log('uploads restored');
}

async function initialize() {
  await applySchema(control, 'control');
  await applySchema(tenant, 'tenant');
  await markMigrations(control, join(config.apiDir, 'dist', 'database', 'control-plane', 'migrations'));
  await markMigrations(tenant, join(config.apiDir, 'dist', 'database', 'tenant', 'migrations'));
  await ensureControlRecords();
  await seedControlSettings();
  await importTenantRows();
  await restoreSequences('control');
  await restoreSequences('tenant');
}

let shuttingDown = false;
let api;
let site;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = code;
  site?.close();
  if (api && !api.killed) api.kill('SIGTERM');
  setTimeout(() => process.exit(code), 3000).unref();
}

try {
  await initialize();
  log(`starting API on 127.0.0.1:${config.apiPort}`);
  api = spawn(process.execPath, ['dist/server.js'], {
    cwd: config.apiDir,
    env: process.env,
    stdio: 'inherit',
  });
  api.on('error', (error) => {
    console.error('[cafe] API failed to start:', error);
    shutdown(1);
  });
  api.on('exit', (code, signal) => {
    log(`API exited (${signal ?? code ?? 1})`);
    shutdown(code ?? 1);
  });

  site = createAppServer(config, (message) => console.error('[cafe]', message));
  // Nginx runs in this container; Docker's published port reaches the container interface, so
  // bind all interfaces. Liara exposes only Nginx's port 80.
  site.listen(config.port, '0.0.0.0', () => log(`site listening on 0.0.0.0:${config.port}`));
  site.on('error', (error) => {
    console.error('[cafe] site server failed:', error);
    shutdown(1);
  });
} catch (error) {
  console.error('[cafe] startup failed:', error);
  shutdown(1);
}

process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));
