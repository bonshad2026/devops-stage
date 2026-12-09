/**
 * Runtime configuration for the single-site cafe delivery.
 *
 * SQLite files and uploads live on the persistent disk; the compiled API keeps the usual
 * PostgreSQL-shaped environment variables, with `pg` replaced by the SQLite driver.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SLUG = 'cafe-mohammad';
/** The tenant id recorded in the exported data (storage keys live under public/tenants/<id>). */
export const TENANT_ID = '49936c58-9bd7-412a-9d1e-d719ec87e0fb';
/** bstage serves this site under /cafe/, and the web build is compiled with that base path. */
export const BASE_PATH = '/cafe';
/** Origins baked into the exported web build; rewritten to the live origin when served. */
export const PLACEHOLDER_ORIGINS = [
  'http://sb-site-url.invalid',
  'https://sb-site-url.invalid',
  'http://admin.localhost',
  `http://${SLUG}.preview.localhost`,
];

const id = SLUG.replaceAll('-', '_');
export const CONTROL_DB = `sb_control_${id}`;
export const TENANT_DB = `sb_t_${id}`;
export const DB_USER = `sb_api_${id}`;

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Secrets are generated once and kept on the persistent disk, never in the image. */
function loadSecrets(path, env) {
  if (existsSync(path)) {
    const stored = readJson(path);
    return { ...stored, ...(env.TENANT_SECRETS_KEY ? { tenantSecretsKey: env.TENANT_SECRETS_KEY } : {}), ...(env.STORAGE_SIGNING_KEY ? { storageSigningKey: env.STORAGE_SIGNING_KEY } : {}) };
  }
  const secrets = {
    tenantSecretsKey: env.TENANT_SECRETS_KEY || randomBytes(32).toString('base64'),
    storageSigningKey: env.STORAGE_SIGNING_KEY || randomBytes(32).toString('base64'),
  };
  writeFileSync(path, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  return secrets;
}

export function loadConfig(appRoot) {
  const env = process.env;
  const dataDir = env.DATA_DIR || env.CAFE_DATA_DIR || '/data/cafe';
  const sqliteDir = join(dataDir, 'sqlite');
  const uploadsDir = join(dataDir, 'uploads');
  const siteDir = join(appRoot, 'site');
  const schemaDir = join(appRoot, 'schema');
  const restoreDir = join(appRoot, 'restore');
  const apiDir = join(appRoot, 'apps', 'api');
  mkdirSync(sqliteDir, { recursive: true });
  mkdirSync(uploadsDir, { recursive: true });

  const secrets = loadSecrets(join(dataDir, 'secrets.json'), env);
  const port = Number(env.PORT || 3003);
  const apiPort = Number(env.CAFE_API_PORT || port + 1000);
  const publicUrl = (env.PUBLIC_URL || '').replace(/\/+$/, '');
  const publicOrigin = publicUrl ? new URL(publicUrl).origin : null;

  // The exported panel messaging settings carry a Kavenegar key encrypted with the standalone app's
  // key. When a plain key is provided we send through the provider directly; otherwise the panel
  // settings decide, and start.mjs repairs the undecryptable exported value at boot.
  const messagingPath = join(restoreDir, 'messaging.json');
  const exportedMessaging = existsSync(messagingPath) ? JSON.parse(readFileSync(messagingPath, 'utf8')) : null;

  // The compiled API reads these; the SQLite driver translates the PostgreSQL SQL it emits.
  Object.assign(env, {
    NODE_ENV: env.NODE_ENV || 'production',
    SQLITE_DIR: sqliteDir,
    CONTROL_DATABASE_URL: `postgres://${DB_USER}:sqlite@sqlite/${CONTROL_DB}`,
    PG_ADMIN_URL: 'postgres://sqlite:sqlite@sqlite/postgres',
    TENANT_DB_HOST: 'sqlite',
    TENANT_DB_PORT: '5432',
    TENANT_DB_PREFIX: 'sb_t_',
    TENANT_SECRETS_KEY: secrets.tenantSecretsKey,
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: uploadsDir,
    STORAGE_SIGNING_KEY: secrets.storageSigningKey,
    PUBLIC_API_URL: publicOrigin || `${PLACEHOLDER_ORIGINS[0]}`,
    WEB_APP_URL: publicUrl || `${PLACEHOLDER_ORIGINS[0]}${BASE_PATH}`,
    CORS_ORIGINS: publicOrigin || `${PLACEHOLDER_ORIGINS[0]}`,
    COOKIE_SECURE: env.COOKIE_SECURE || ((publicUrl || '').startsWith('http://') ? 'false' : 'true'),
    TRUST_PROXY: 'loopback',
    EMAIL_PROVIDER: 'panel',
    SMS_PROVIDER: env.KAVENEGAR_API_KEY ? 'kavenegar' : 'panel',
    // The exported template name ("verifycode") differs from the compiled default ("verify"), so
    // fall back to whatever the export used before sending an OTP through the provider.
    KAVENEGAR_OTP_TEMPLATE: env.KAVENEGAR_OTP_TEMPLATE || exportedMessaging?.sms?.otpTemplate || undefined,
    KAVENEGAR_SENDER: env.KAVENEGAR_SENDER || exportedMessaging?.sms?.sender || undefined,
    CELL_SLUG: SLUG,
    LOG_LEVEL: env.LOG_LEVEL || 'info',
    PORT: String(apiPort),
  });

  return {
    appRoot,
    dataDir,
    sqliteDir,
    uploadsDir,
    siteDir,
    schemaDir,
    restoreDir,
    apiDir,
    port,
    apiPort,
    controlDb: CONTROL_DB,
    tenantDb: TENANT_DB,
    dbUser: DB_USER,
    publicUrl: publicUrl || null,
    publicOrigin,
    ownerEmail: env.OWNER_EMAIL || 'owner@bstage.local',
    ownerPassword: env.OWNER_PASSWORD || secrets.ownerPassword || null,
    smsApiKey: env.KAVENEGAR_API_KEY || '',
    secretsFile: join(dataDir, 'secrets.json'),
    slug: SLUG,
    tenantId: TENANT_ID,
  };
}

/** Remembers a generated owner password so restarts reuse it instead of creating a new account. */
export function rememberOwnerPassword(config, password) {
  const stored = existsSync(config.secretsFile) ? readJson(config.secretsFile) : {};
  writeFileSync(config.secretsFile, JSON.stringify({ ...stored, ownerPassword: password }, null, 2), { mode: 0o600 });
}
