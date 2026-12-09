PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS _seq (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT NOT NULL,
  value JSON_TEXT NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (key)
);
CREATE TABLE IF NOT EXISTS audit_events (
  id BIGINT NOT NULL DEFAULT (nextval('audit_events_id_seq')),
  actor_user_id TEXT,
  tenant_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  metadata JSON_TEXT DEFAULT '{}' NOT NULL,
  ip TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS auth_tokens (
  id TEXT default (gen_random_uuid()) NOT NULL,
  user_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TIME_TEXT NOT NULL,
  used_at TIME_TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((purpose IN ('email_verify', 'password_reset'))),
  PRIMARY KEY (id),
  UNIQUE (token_hash),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS bank_entries (
  id TEXT default (gen_random_uuid()) NOT NULL,
  type_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  data JSON_TEXT DEFAULT '{}' NOT NULL,
  photos JSON_TEXT DEFAULT '[]' NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS bank_hidden (
  type_key TEXT NOT NULL,
  kind TEXT DEFAULT '' NOT NULL,
  ref TEXT NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (type_key, kind, ref)
);
CREATE TABLE IF NOT EXISTS bank_photos (
  id TEXT default (gen_random_uuid()) NOT NULL,
  type_key TEXT NOT NULL,
  kind TEXT DEFAULT '' NOT NULL,
  storage_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  original_name TEXT DEFAULT '' NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (storage_key)
);
CREATE TABLE IF NOT EXISTS bank_types (
  key TEXT NOT NULL,
  label JSON_TEXT NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (key)
);
CREATE TABLE IF NOT EXISTS kit_tables (
  id TEXT default (gen_random_uuid()) NOT NULL,
  type_key TEXT NOT NULL,
  name TEXT DEFAULT '' NOT NULL,
  pack JSON_TEXT NOT NULL,
  "position" INTEGER DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS memberships (
  id TEXT default (gen_random_uuid()) NOT NULL,
  user_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL,
  permissions ARRAY_TEXT DEFAULT '{}' NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((role IN ('owner', 'staff'))),
  PRIMARY KEY (id),
  UNIQUE (user_id, tenant_id),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT default (gen_random_uuid()) NOT NULL,
  phone TEXT NOT NULL,
  purpose TEXT NOT NULL,
  user_id TEXT,
  code_hash TEXT NOT NULL,
  attempts INTEGER DEFAULT 0 NOT NULL,
  max_attempts INTEGER DEFAULT 5 NOT NULL,
  expires_at TIME_TEXT NOT NULL,
  consumed_at TIME_TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((purpose IN ('login', 'verify_phone'))),
  PRIMARY KEY (id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT default (gen_random_uuid()) NOT NULL,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  csrf_hash TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  last_seen_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  expires_at TIME_TEXT NOT NULL,
  revoked_at TIME_TEXT,
  PRIMARY KEY (id),
  UNIQUE (token_hash),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS starters (
  id TEXT default (gen_random_uuid()) NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '' NOT NULL,
  data JSON_TEXT NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  group_name TEXT DEFAULT '' NOT NULL,
  sample_key TEXT,
  CHECK ((kind IN ('page', 'table', 'header', 'footer'))),
  PRIMARY KEY (id),
  UNIQUE (sample_key)
);
CREATE TABLE IF NOT EXISTS tenant_domains (
  domain TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  is_primary BOOL_INT DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((domain = lower(domain))),
  PRIMARY KEY (domain),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT default (gen_random_uuid()) NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT DEFAULT 'provisioning' NOT NULL,
  db_name TEXT NOT NULL,
  db_user TEXT NOT NULL,
  db_password_enc TEXT,
  provisioning_step TEXT,
  last_error TEXT,
  schema_version TEXT,
  created_by TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  activated_at TIME_TEXT,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  business_type TEXT DEFAULT '' NOT NULL,
  CHECK ((slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$')),
  CHECK ((status IN ('provisioning', 'active', 'suspended', 'failed'))),
  UNIQUE (db_name),
  UNIQUE (db_user),
  PRIMARY KEY (id),
  UNIQUE (slug),
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT default (gen_random_uuid()) NOT NULL,
  email TEXT,
  phone TEXT,
  password_hash TEXT,
  display_name TEXT DEFAULT '' NOT NULL,
  email_verified_at TIME_TEXT,
  phone_verified_at TIME_TEXT,
  is_platform_admin BOOL_INT DEFAULT 0 NOT NULL,
  status TEXT DEFAULT 'active' NOT NULL,
  failed_login_count INTEGER DEFAULT 0 NOT NULL,
  locked_until TIME_TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK (((email IS NOT NULL) OR (phone IS NOT NULL))),
  CHECK ((email = lower(email))),
  CHECK ((status IN ('active', 'disabled'))),
  UNIQUE (email),
  UNIQUE (phone),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS audit_events_tenant_idx ON audit_events (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS auth_tokens_user_idx ON auth_tokens (user_id, purpose);
CREATE INDEX IF NOT EXISTS bank_entries_type_idx ON bank_entries (type_key, kind, created_at);
CREATE INDEX IF NOT EXISTS bank_photos_type_idx ON bank_photos (type_key, kind);
CREATE INDEX IF NOT EXISTS kit_tables_type_idx ON kit_tables (type_key, "position");
CREATE INDEX IF NOT EXISTS memberships_tenant_idx ON memberships (tenant_id);
CREATE INDEX IF NOT EXISTS otp_codes_lookup_idx ON otp_codes (phone, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS starters_kind_idx ON starters (kind, group_name, name);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_domains_one_primary ON tenant_domains (tenant_id) WHERE is_primary;
