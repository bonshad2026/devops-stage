PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS _seq (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT default (gen_random_uuid()) NOT NULL,
  storage_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  visibility TEXT NOT NULL,
  kind TEXT NOT NULL,
  alt JSON_TEXT DEFAULT '{}' NOT NULL,
  created_by TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  deleted_at TIME_TEXT,
  customer_id TEXT,
  CHECK ((kind IN ('image', 'document'))),
  CHECK ((size_bytes > 0)),
  CHECK ((visibility IN ('public', 'private'))),
  PRIMARY KEY (id),
  UNIQUE (storage_key),
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  id BIGINT NOT NULL DEFAULT (nextval('audit_events_id_seq')),
  actor_user_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  metadata JSON_TEXT DEFAULT '{}' NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS case_events (
  id BIGINT NOT NULL DEFAULT (nextval('case_events_id_seq')),
  lead_id TEXT,
  order_id TEXT,
  kind TEXT NOT NULL,
  public BOOL_INT DEFAULT 0 NOT NULL,
  body TEXT DEFAULT '' NOT NULL,
  data JSON_TEXT DEFAULT '{}' NOT NULL,
  actor_user_id TEXT,
  by_customer BOOL_INT DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK (((lead_id IS NULL) <> (order_id IS NULL))),
  PRIMARY KEY (id),
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS collection_items (
  id TEXT default (gen_random_uuid()) NOT NULL,
  collection_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  title JSON_TEXT NOT NULL,
  data JSON_TEXT DEFAULT '{}' NOT NULL,
  status TEXT DEFAULT 'draft' NOT NULL,
  "position" INTEGER DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  owner_customer_id TEXT,
  CHECK ((status IN ('draft', 'published'))),
  UNIQUE (collection_id, slug),
  PRIMARY KEY (id),
  FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_customer_id) REFERENCES customers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS collections (
  id TEXT default (gen_random_uuid()) NOT NULL,
  slug TEXT NOT NULL,
  name JSON_TEXT NOT NULL,
  item_name JSON_TEXT NOT NULL,
  fields JSON_TEXT DEFAULT '[]' NOT NULL,
  detail_page TEXT DEFAULT '' NOT NULL,
  image_field TEXT DEFAULT '' NOT NULL,
  commerce JSON_TEXT DEFAULT '{}' NOT NULL,
  request_type TEXT DEFAULT '' NOT NULL,
  "position" INTEGER DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  self_service JSON_TEXT DEFAULT '{}' NOT NULL,
  reviews JSON_TEXT DEFAULT '{}' NOT NULL,
  CHECK ((slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$')),
  PRIMARY KEY (id),
  UNIQUE (slug)
);
CREATE TABLE IF NOT EXISTS coupons (
  id TEXT default (gen_random_uuid()) NOT NULL,
  code TEXT NOT NULL,
  kind TEXT NOT NULL,
  value BIGINT NOT NULL,
  min_order_minor BIGINT DEFAULT 0 NOT NULL,
  max_uses INTEGER,
  used_count INTEGER DEFAULT 0 NOT NULL,
  starts_at TIME_TEXT,
  ends_at TIME_TEXT,
  active BOOL_INT DEFAULT 1 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((kind IN ('percent', 'amount'))),
  CHECK ((value > 0)),
  UNIQUE (code),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS customer_codes (
  id TEXT default (gen_random_uuid()) NOT NULL,
  identifier TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER DEFAULT 0 NOT NULL,
  expires_at TIME_TEXT NOT NULL,
  consumed_at TIME_TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((purpose IN ('signup', 'login', 'reset'))),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS customer_sessions (
  id TEXT default (gen_random_uuid()) NOT NULL,
  customer_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  csrf_hash TEXT NOT NULL,
  expires_at TIME_TEXT NOT NULL,
  revoked_at TIME_TEXT,
  last_seen_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (token_hash),
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT default (gen_random_uuid()) NOT NULL,
  phone TEXT,
  email TEXT,
  name TEXT NOT NULL,
  password_hash TEXT,
  verified_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  status TEXT DEFAULT 'active' NOT NULL,
  failed_logins INTEGER DEFAULT 0 NOT NULL,
  locked_until TIME_TEXT,
  last_login_at TIME_TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  addresses JSON_TEXT DEFAULT '[]' NOT NULL,
  kind TEXT DEFAULT '' NOT NULL,
  organization TEXT DEFAULT '' NOT NULL,
  CHECK (((phone IS NOT NULL) OR (email IS NOT NULL))),
  CHECK ((status IN ('active', 'blocked'))),
  UNIQUE (email),
  UNIQUE (phone),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS instagram_connection (
  id INTEGER NOT NULL,
  username TEXT DEFAULT '' NOT NULL,
  password_enc TEXT,
  session_enc TEXT,
  code_enc TEXT,
  action TEXT DEFAULT 'none' NOT NULL,
  status TEXT DEFAULT 'disconnected' NOT NULL,
  error_code TEXT,
  version INTEGER DEFAULT 1 NOT NULL,
  heartbeat_at TIME_TEXT,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((id = 1)),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS instagram_outbox (
  id TEXT default (gen_random_uuid()) NOT NULL,
  order_id TEXT NOT NULL,
  recipient TEXT NOT NULL,
  message TEXT NOT NULL,
  state TEXT DEFAULT 'pending' NOT NULL,
  error_code TEXT,
  message_id TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((state IN ('pending', 'sending', 'sent', 'failed', 'unknown'))),
  UNIQUE (order_id),
  PRIMARY KEY (id),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS item_reviews (
  id TEXT default (gen_random_uuid()) NOT NULL,
  item_id TEXT NOT NULL,
  customer_id TEXT,
  lead_id TEXT,
  author_name TEXT NOT NULL,
  rating INTEGER NOT NULL,
  body TEXT DEFAULT '' NOT NULL,
  status TEXT DEFAULT 'published' NOT NULL,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK (((rating >= 1) AND (rating <= 5))),
  CHECK ((status IN ('published', 'hidden'))),
  UNIQUE (lead_id),
  PRIMARY KEY (id),
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  FOREIGN KEY (item_id) REFERENCES collection_items(id) ON DELETE CASCADE,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS leads (
  id TEXT default (gen_random_uuid()) NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT DEFAULT '' NOT NULL,
  phone TEXT DEFAULT '' NOT NULL,
  project_type TEXT,
  budget TEXT,
  message TEXT DEFAULT '' NOT NULL,
  source_path TEXT,
  status TEXT DEFAULT 'new' NOT NULL,
  notes JSON_TEXT DEFAULT '[]' NOT NULL,
  ip_hash TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  details JSON_TEXT DEFAULT '{}' NOT NULL,
  item_ref JSON_TEXT,
  number BIGINT NOT NULL DEFAULT (nextval('lead_number_seq')),
  public_token_hash TEXT,
  customer_id TEXT,
  stage_kind TEXT DEFAULT 'open' NOT NULL,
  answers JSON_TEXT DEFAULT '{}' NOT NULL,
  assignee_user_id TEXT,
  unread BOOL_INT DEFAULT 1 NOT NULL,
  amount_due_minor BIGINT DEFAULT 0 NOT NULL,
  amount_title TEXT DEFAULT '' NOT NULL,
  paid_minor BIGINT DEFAULT 0 NOT NULL,
  currency TEXT DEFAULT 'IRR' NOT NULL,
  payment_status TEXT DEFAULT 'none' NOT NULL,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  assigned_item_id TEXT,
  CHECK ((amount_due_minor >= 0)),
  CHECK ((paid_minor >= 0)),
  CHECK ((payment_status IN ('none', 'due', 'pending', 'paid', 'test_paid', 'failed'))),
  CHECK ((stage_kind IN ('open', 'done', 'cancelled'))),
  CHECK ((status REGEXP '^[a-z0-9][a-z0-9_-]{1,39}$')),
  CHECK ((type REGEXP '^[a-z0-9][a-z0-9_-]{1,39}$')),
  UNIQUE (number),
  PRIMARY KEY (id),
  FOREIGN KEY (assigned_item_id) REFERENCES collection_items(id) ON DELETE SET NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS mobile_apps (
  slot TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  version TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((size_bytes > 0)),
  CHECK ((slot IN ('customer', 'management'))),
  PRIMARY KEY (slot)
);
CREATE TABLE IF NOT EXISTS order_items (
  id TEXT default (gen_random_uuid()) NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT,
  product_slug TEXT NOT NULL,
  product_name JSON_TEXT NOT NULL,
  unit_price_minor BIGINT NOT NULL,
  quantity INTEGER NOT NULL,
  line_total_minor BIGINT NOT NULL,
  option TEXT DEFAULT '' NOT NULL,
  collection_item_id TEXT,
  variant TEXT DEFAULT '' NOT NULL,
  CHECK ((line_total_minor = (unit_price_minor * quantity))),
  CHECK (((quantity >= 1) AND (quantity <= 50))),
  CHECK ((unit_price_minor >= 0)),
  PRIMARY KEY (id),
  FOREIGN KEY (collection_item_id) REFERENCES collection_items(id) ON DELETE SET NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT default (gen_random_uuid()) NOT NULL,
  number BIGINT default (nextval('public.order_number_seq')) NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL,
  payment_status TEXT DEFAULT 'unpaid' NOT NULL,
  customer JSON_TEXT NOT NULL,
  note TEXT,
  currency TEXT NOT NULL,
  subtotal_minor BIGINT NOT NULL,
  total_minor BIGINT NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  public_token_hash TEXT,
  payment_method TEXT DEFAULT 'online' NOT NULL,
  customer_id TEXT,
  unread BOOL_INT DEFAULT 1 NOT NULL,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  shipping_minor BIGINT DEFAULT 0 NOT NULL,
  shipping_method JSON_TEXT,
  discount_minor BIGINT DEFAULT 0 NOT NULL,
  coupon_code TEXT,
  pricing_pending BOOL_INT DEFAULT 0 NOT NULL,
  request_id TEXT,
  CHECK ((discount_minor >= 0)),
  CHECK ((payment_method IN ('online', 'cod'))),
  CHECK ((payment_status IN ('unpaid', 'pending', 'paid', 'test_paid', 'failed', 'refunded'))),
  CHECK ((shipping_minor >= 0)),
  CHECK ((status REGEXP '^[a-z0-9][a-z0-9_-]{1,39}$')),
  CHECK ((subtotal_minor >= 0)),
  CHECK ((total_minor >= 0)),
  UNIQUE (number),
  PRIMARY KEY (id),
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS page_versions (
  id BIGINT NOT NULL DEFAULT (nextval('page_versions_id_seq')),
  page_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  document JSON_TEXT NOT NULL,
  title JSON_TEXT NOT NULL,
  seo JSON_TEXT NOT NULL,
  published_by TEXT,
  published_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  UNIQUE (page_id, version),
  PRIMARY KEY (id),
  FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS pages (
  id TEXT default (gen_random_uuid()) NOT NULL,
  slug TEXT NOT NULL,
  title JSON_TEXT NOT NULL,
  is_home BOOL_INT DEFAULT 0 NOT NULL,
  "position" INTEGER DEFAULT 0 NOT NULL,
  seo JSON_TEXT DEFAULT '{}' NOT NULL,
  draft JSON_TEXT NOT NULL,
  draft_updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  published JSON_TEXT,
  published_title JSON_TEXT,
  published_seo JSON_TEXT,
  published_at TIME_TEXT,
  published_version INTEGER DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$')),
  PRIMARY KEY (id),
  UNIQUE (slug)
);
CREATE TABLE IF NOT EXISTS payment_gateways (
  provider TEXT NOT NULL,
  allowed BOOL_INT DEFAULT 1 NOT NULL,
  enabled BOOL_INT DEFAULT 0 NOT NULL,
  sort INTEGER DEFAULT 0 NOT NULL,
  label JSON_TEXT DEFAULT '{"en": "", "fa": ""}' NOT NULL,
  description JSON_TEXT DEFAULT '{"en": "", "fa": ""}' NOT NULL,
  credentials JSON_TEXT DEFAULT '{}' NOT NULL,
  test_mode BOOL_INT DEFAULT 0 NOT NULL,
  updated_by TEXT,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  PRIMARY KEY (provider)
);
CREATE TABLE IF NOT EXISTS payment_settings (
  id INTEGER DEFAULT 1 NOT NULL,
  updated_by TEXT,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  allow_cod BOOL_INT DEFAULT 0 NOT NULL,
  CHECK ((id = 1)),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT default (gen_random_uuid()) NOT NULL,
  order_id TEXT,
  provider TEXT NOT NULL,
  is_test BOOL_INT NOT NULL,
  amount_minor BIGINT NOT NULL,
  currency TEXT NOT NULL,
  status TEXT DEFAULT 'initiated' NOT NULL,
  authority TEXT,
  ref_id TEXT,
  card_pan TEXT,
  failure_reason TEXT,
  return_url TEXT NOT NULL,
  sandbox_decision TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  verified_at TIME_TEXT,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  lead_id TEXT,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  CHECK ((amount_minor > 0)),
  CHECK (((order_id IS NULL) <> (lead_id IS NULL))),
  CHECK ((sandbox_decision IN ('approved', 'declined'))),
  CHECK ((status IN ('initiated', 'succeeded', 'failed', 'cancelled'))),
  UNIQUE (authority),
  PRIMARY KEY (id),
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE RESTRICT,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS product_reviews (
  id TEXT default (gen_random_uuid()) NOT NULL,
  product_id TEXT NOT NULL,
  customer_id TEXT,
  name TEXT NOT NULL,
  rating INTEGER NOT NULL,
  text TEXT DEFAULT '' NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL,
  ip_hash TEXT,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK (((rating >= 1) AND (rating <= 5))),
  CHECK ((status IN ('pending', 'approved', 'rejected'))),
  PRIMARY KEY (id),
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT default (gen_random_uuid()) NOT NULL,
  slug TEXT NOT NULL,
  name JSON_TEXT NOT NULL,
  description JSON_TEXT NOT NULL,
  category TEXT,
  price_minor BIGINT,
  currency TEXT DEFAULT 'IRR' NOT NULL,
  stock INTEGER,
  is_available BOOL_INT DEFAULT 1 NOT NULL,
  featured BOOL_INT DEFAULT 0 NOT NULL,
  materials JSON_TEXT NOT NULL,
  dimensions TEXT DEFAULT '' NOT NULL,
  lead_time JSON_TEXT NOT NULL,
  image_asset_id TEXT,
  status TEXT DEFAULT 'draft' NOT NULL,
  "position" INTEGER DEFAULT 0 NOT NULL,
  seo JSON_TEXT DEFAULT '{}' NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  discount_percent INTEGER DEFAULT 0 NOT NULL,
  colors JSON_TEXT DEFAULT '[]' NOT NULL,
  max_per_order INTEGER,
  image_asset_ids JSON_TEXT DEFAULT '[]' NOT NULL,
  attributes JSON_TEXT DEFAULT '[]' NOT NULL,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  variants JSON_TEXT DEFAULT '[]' NOT NULL,
  CHECK (((discount_percent >= 0) AND (discount_percent <= 90))),
  CHECK (((max_per_order >= 1) AND (max_per_order <= 50))),
  CHECK ((price_minor >= 0)),
  CHECK ((status IN ('draft', 'published', 'archived'))),
  CHECK ((stock >= 0)),
  PRIMARY KEY (id),
  UNIQUE (slug),
  FOREIGN KEY (image_asset_id) REFERENCES assets(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS request_files (
  id TEXT default (gen_random_uuid()) NOT NULL,
  lead_id TEXT,
  request_type TEXT NOT NULL,
  field TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  original_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((size_bytes > 0)),
  PRIMARY KEY (id),
  UNIQUE (storage_key),
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS services (
  id TEXT default (gen_random_uuid()) NOT NULL,
  slug TEXT NOT NULL,
  title JSON_TEXT NOT NULL,
  summary JSON_TEXT NOT NULL,
  body JSON_TEXT NOT NULL,
  image_asset_id TEXT,
  duration JSON_TEXT NOT NULL,
  starting_from JSON_TEXT NOT NULL,
  deliverables JSON_TEXT DEFAULT '[]' NOT NULL,
  process JSON_TEXT DEFAULT '[]' NOT NULL,
  status TEXT DEFAULT 'draft' NOT NULL,
  "position" INTEGER DEFAULT 0 NOT NULL,
  seo JSON_TEXT DEFAULT '{}' NOT NULL,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  demo BOOL_INT DEFAULT 0 NOT NULL,
  CHECK ((status IN ('draft', 'published', 'archived'))),
  PRIMARY KEY (id),
  UNIQUE (slug),
  FOREIGN KEY (image_asset_id) REFERENCES assets(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS site_settings (
  id INTEGER DEFAULT 1 NOT NULL,
  settings JSON_TEXT NOT NULL,
  updated_by TEXT,
  updated_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  CHECK ((id = 1)),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS subscribers (
  id TEXT default (gen_random_uuid()) NOT NULL,
  contact TEXT NOT NULL,
  name TEXT DEFAULT '' NOT NULL,
  source_path TEXT,
  created_at TIME_TEXT default (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
  UNIQUE (contact),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS case_events_lead_idx ON case_events (lead_id, id);
CREATE INDEX IF NOT EXISTS case_events_order_idx ON case_events (order_id, id);
CREATE INDEX IF NOT EXISTS collection_items_listing_idx ON collection_items (collection_id, status, "position");
CREATE UNIQUE INDEX IF NOT EXISTS collection_items_owner_idx ON collection_items (collection_id, owner_customer_id) WHERE (owner_customer_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS customer_codes_lookup_idx ON customer_codes (identifier, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_sessions_customer_idx ON customer_sessions (customer_id);
CREATE INDEX IF NOT EXISTS instagram_outbox_pending ON instagram_outbox (created_at) WHERE (state = 'pending');
CREATE INDEX IF NOT EXISTS item_reviews_item_idx ON item_reviews (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS leads_assigned_item_idx ON leads (assigned_item_id) WHERE (assigned_item_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS leads_created_idx ON leads (created_at DESC);
CREATE INDEX IF NOT EXISTS leads_customer_idx ON leads (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS leads_item_idx ON leads (((item_ref ->> 'id'))) WHERE (item_ref IS NOT NULL);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads (status, created_at DESC);
CREATE INDEX IF NOT EXISTS leads_type_idx ON leads (type, created_at DESC);
CREATE INDEX IF NOT EXISTS order_items_collection_item_idx ON order_items (collection_item_id) WHERE (collection_item_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders (customer_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS orders_customer_request ON orders (customer_id, request_id) WHERE (request_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS pages_single_home ON pages (is_home) WHERE is_home;
CREATE INDEX IF NOT EXISTS payments_created_idx ON payments (created_at DESC);
CREATE INDEX IF NOT EXISTS payments_lead_idx ON payments (lead_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_success ON payments (order_id) WHERE (status = 'succeeded');
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);
CREATE INDEX IF NOT EXISTS product_reviews_product_idx ON product_reviews (product_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS products_listing_idx ON products (status, category, "position");
CREATE INDEX IF NOT EXISTS request_files_lead_idx ON request_files (lead_id);
CREATE INDEX IF NOT EXISTS request_files_orphans_idx ON request_files (created_at) WHERE (lead_id IS NULL);
