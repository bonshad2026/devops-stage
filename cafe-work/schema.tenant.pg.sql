--
-- PostgreSQL database dump
--

\restrict dHLBIyr8UxunLcXEqBTXPLeA6TERPG5uY3EI3xKYH9tCD7zNCfrdV6wDFQaf4L6

-- Dumped from database version 16.16
-- Dumped by pg_dump version 16.16

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: notify_order_changes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_order_changes() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('sb_orders_changed','changed');
  RETURN NULL;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    storage_key text NOT NULL,
    original_name text NOT NULL,
    content_type text NOT NULL,
    size_bytes bigint NOT NULL,
    visibility text NOT NULL,
    kind text NOT NULL,
    alt jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    customer_id uuid,
    CONSTRAINT assets_kind_check CHECK ((kind = ANY (ARRAY['image'::text, 'document'::text]))),
    CONSTRAINT assets_size_bytes_check CHECK ((size_bytes > 0)),
    CONSTRAINT assets_visibility_check CHECK ((visibility = ANY (ARRAY['public'::text, 'private'::text])))
);


--
-- Name: audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_events (
    id bigint NOT NULL,
    actor_user_id uuid,
    action text NOT NULL,
    target text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.audit_events_id_seq OWNED BY public.audit_events.id;


--
-- Name: case_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.case_events (
    id bigint NOT NULL,
    lead_id uuid,
    order_id uuid,
    kind text NOT NULL,
    public boolean DEFAULT false NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    actor_user_id uuid,
    by_customer boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT case_events_check CHECK (((lead_id IS NULL) <> (order_id IS NULL)))
);


--
-- Name: case_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.case_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: case_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.case_events_id_seq OWNED BY public.case_events.id;


--
-- Name: collection_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collection_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    collection_id uuid NOT NULL,
    slug text NOT NULL,
    title jsonb NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    owner_customer_id uuid,
    CONSTRAINT collection_items_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text])))
);


--
-- Name: collections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name jsonb NOT NULL,
    item_name jsonb NOT NULL,
    fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    detail_page text DEFAULT ''::text NOT NULL,
    image_field text DEFAULT ''::text NOT NULL,
    commerce jsonb DEFAULT '{}'::jsonb NOT NULL,
    request_type text DEFAULT ''::text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    self_service jsonb DEFAULT '{}'::jsonb NOT NULL,
    reviews jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT collections_slug_check CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: coupons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.coupons (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    kind text NOT NULL,
    value bigint NOT NULL,
    min_order_minor bigint DEFAULT 0 NOT NULL,
    max_uses integer,
    used_count integer DEFAULT 0 NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT coupons_kind_check CHECK ((kind = ANY (ARRAY['percent'::text, 'amount'::text]))),
    CONSTRAINT coupons_value_check CHECK ((value > 0))
);


--
-- Name: customer_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identifier text NOT NULL,
    purpose text NOT NULL,
    code_hash text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_codes_purpose_check CHECK ((purpose = ANY (ARRAY['signup'::text, 'login'::text, 'reset'::text])))
);


--
-- Name: customer_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    token_hash text NOT NULL,
    csrf_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    phone text,
    email text,
    name text NOT NULL,
    password_hash text,
    verified_at timestamp with time zone DEFAULT now(),
    status text DEFAULT 'active'::text NOT NULL,
    failed_logins integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    addresses jsonb DEFAULT '[]'::jsonb NOT NULL,
    kind text DEFAULT ''::text NOT NULL,
    organization text DEFAULT ''::text NOT NULL,
    CONSTRAINT customers_check CHECK (((phone IS NOT NULL) OR (email IS NOT NULL))),
    CONSTRAINT customers_status_check CHECK ((status = ANY (ARRAY['active'::text, 'blocked'::text])))
);


--
-- Name: instagram_connection; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.instagram_connection (
    id integer NOT NULL,
    username text DEFAULT ''::text NOT NULL,
    password_enc text,
    session_enc text,
    code_enc text,
    action text DEFAULT 'none'::text NOT NULL,
    status text DEFAULT 'disconnected'::text NOT NULL,
    error_code text,
    version integer DEFAULT 1 NOT NULL,
    heartbeat_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT instagram_connection_id_check CHECK ((id = 1))
);


--
-- Name: instagram_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.instagram_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    recipient text NOT NULL,
    message text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    error_code text,
    message_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT instagram_outbox_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'unknown'::text])))
);


--
-- Name: item_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.item_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    customer_id uuid,
    lead_id uuid,
    author_name text NOT NULL,
    rating smallint NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'published'::text NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT item_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT item_reviews_status_check CHECK ((status = ANY (ARRAY['published'::text, 'hidden'::text])))
);


--
-- Name: leads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    type text NOT NULL,
    name text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    project_type text,
    budget text,
    message text DEFAULT ''::text NOT NULL,
    source_path text,
    status text DEFAULT 'new'::text NOT NULL,
    notes jsonb DEFAULT '[]'::jsonb NOT NULL,
    ip_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    item_ref jsonb,
    number bigint NOT NULL,
    public_token_hash text,
    customer_id uuid,
    stage_kind text DEFAULT 'open'::text NOT NULL,
    answers jsonb DEFAULT '{}'::jsonb NOT NULL,
    assignee_user_id uuid,
    unread boolean DEFAULT true NOT NULL,
    amount_due_minor bigint DEFAULT 0 NOT NULL,
    amount_title text DEFAULT ''::text NOT NULL,
    paid_minor bigint DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'IRR'::bpchar NOT NULL,
    payment_status text DEFAULT 'none'::text NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    assigned_item_id uuid,
    CONSTRAINT leads_amount_due_minor_check CHECK ((amount_due_minor >= 0)),
    CONSTRAINT leads_paid_minor_check CHECK ((paid_minor >= 0)),
    CONSTRAINT leads_payment_status_check CHECK ((payment_status = ANY (ARRAY['none'::text, 'due'::text, 'pending'::text, 'paid'::text, 'test_paid'::text, 'failed'::text]))),
    CONSTRAINT leads_stage_kind_check CHECK ((stage_kind = ANY (ARRAY['open'::text, 'done'::text, 'cancelled'::text]))),
    CONSTRAINT leads_status_check CHECK ((status ~ '^[a-z0-9][a-z0-9_-]{1,39}$'::text)),
    CONSTRAINT leads_type_check CHECK ((type ~ '^[a-z0-9][a-z0-9_-]{1,39}$'::text))
);


--
-- Name: lead_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.lead_number_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: lead_number_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.lead_number_seq OWNED BY public.leads.number;


--
-- Name: mobile_apps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mobile_apps (
    slot text NOT NULL,
    storage_key text NOT NULL,
    original_name text NOT NULL,
    version text NOT NULL,
    size_bytes integer NOT NULL,
    sha256 text NOT NULL,
    updated_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mobile_apps_size_bytes_check CHECK ((size_bytes > 0)),
    CONSTRAINT mobile_apps_slot_check CHECK ((slot = ANY (ARRAY['customer'::text, 'management'::text])))
);


--
-- Name: order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    product_id uuid,
    product_slug text NOT NULL,
    product_name jsonb NOT NULL,
    unit_price_minor bigint NOT NULL,
    quantity integer NOT NULL,
    line_total_minor bigint NOT NULL,
    option text DEFAULT ''::text NOT NULL,
    collection_item_id uuid,
    variant text DEFAULT ''::text NOT NULL,
    CONSTRAINT order_items_check CHECK ((line_total_minor = (unit_price_minor * quantity))),
    CONSTRAINT order_items_quantity_check CHECK (((quantity >= 1) AND (quantity <= 50))),
    CONSTRAINT order_items_unit_price_minor_check CHECK ((unit_price_minor >= 0))
);


--
-- Name: order_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.order_number_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    number bigint DEFAULT nextval('public.order_number_seq'::regclass) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    payment_status text DEFAULT 'unpaid'::text NOT NULL,
    customer jsonb NOT NULL,
    note text,
    currency character(3) NOT NULL,
    subtotal_minor bigint NOT NULL,
    total_minor bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    public_token_hash text,
    payment_method text DEFAULT 'online'::text NOT NULL,
    customer_id uuid,
    unread boolean DEFAULT true NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    shipping_minor bigint DEFAULT 0 NOT NULL,
    shipping_method jsonb,
    discount_minor bigint DEFAULT 0 NOT NULL,
    coupon_code text,
    pricing_pending boolean DEFAULT false NOT NULL,
    request_id uuid,
    CONSTRAINT orders_discount_minor_check CHECK ((discount_minor >= 0)),
    CONSTRAINT orders_payment_method_check CHECK ((payment_method = ANY (ARRAY['online'::text, 'cod'::text]))),
    CONSTRAINT orders_payment_status_check CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'pending'::text, 'paid'::text, 'test_paid'::text, 'failed'::text, 'refunded'::text]))),
    CONSTRAINT orders_shipping_minor_check CHECK ((shipping_minor >= 0)),
    CONSTRAINT orders_status_check CHECK ((status ~ '^[a-z0-9][a-z0-9_-]{1,39}$'::text)),
    CONSTRAINT orders_subtotal_minor_check CHECK ((subtotal_minor >= 0)),
    CONSTRAINT orders_total_minor_check CHECK ((total_minor >= 0))
);


--
-- Name: page_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.page_versions (
    id bigint NOT NULL,
    page_id uuid NOT NULL,
    version integer NOT NULL,
    document jsonb NOT NULL,
    title jsonb NOT NULL,
    seo jsonb NOT NULL,
    published_by uuid,
    published_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: page_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.page_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: page_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.page_versions_id_seq OWNED BY public.page_versions.id;


--
-- Name: pages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    title jsonb NOT NULL,
    is_home boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    seo jsonb DEFAULT '{}'::jsonb NOT NULL,
    draft jsonb NOT NULL,
    draft_updated_at timestamp with time zone DEFAULT now() NOT NULL,
    published jsonb,
    published_title jsonb,
    published_seo jsonb,
    published_at timestamp with time zone,
    published_version integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pages_slug_check CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: payment_gateways; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_gateways (
    provider text NOT NULL,
    allowed boolean DEFAULT true NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    label jsonb DEFAULT '{"en": "", "fa": ""}'::jsonb NOT NULL,
    description jsonb DEFAULT '{"en": "", "fa": ""}'::jsonb NOT NULL,
    credentials jsonb DEFAULT '{}'::jsonb NOT NULL,
    test_mode boolean DEFAULT false NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payment_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_settings (
    id smallint DEFAULT 1 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    allow_cod boolean DEFAULT false NOT NULL,
    CONSTRAINT payment_settings_id_check CHECK ((id = 1))
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid,
    provider text NOT NULL,
    is_test boolean NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    status text DEFAULT 'initiated'::text NOT NULL,
    authority text,
    ref_id text,
    card_pan text,
    failure_reason text,
    return_url text NOT NULL,
    sandbox_decision text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    verified_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    lead_id uuid,
    demo boolean DEFAULT false NOT NULL,
    CONSTRAINT payments_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT payments_one_subject CHECK (((order_id IS NULL) <> (lead_id IS NULL))),
    CONSTRAINT payments_sandbox_decision_check CHECK ((sandbox_decision = ANY (ARRAY['approved'::text, 'declined'::text]))),
    CONSTRAINT payments_status_check CHECK ((status = ANY (ARRAY['initiated'::text, 'succeeded'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: product_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    customer_id uuid,
    name text NOT NULL,
    rating smallint NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    ip_hash text,
    demo boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT product_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT product_reviews_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name jsonb NOT NULL,
    description jsonb NOT NULL,
    category text,
    price_minor bigint,
    currency character(3) DEFAULT 'IRR'::bpchar NOT NULL,
    stock integer,
    is_available boolean DEFAULT true NOT NULL,
    featured boolean DEFAULT false NOT NULL,
    materials jsonb NOT NULL,
    dimensions text DEFAULT ''::text NOT NULL,
    lead_time jsonb NOT NULL,
    image_asset_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    seo jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    discount_percent integer DEFAULT 0 NOT NULL,
    colors jsonb DEFAULT '[]'::jsonb NOT NULL,
    max_per_order integer,
    image_asset_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    attributes jsonb DEFAULT '[]'::jsonb NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    variants jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT products_discount_percent_check CHECK (((discount_percent >= 0) AND (discount_percent <= 90))),
    CONSTRAINT products_max_per_order_check CHECK (((max_per_order >= 1) AND (max_per_order <= 50))),
    CONSTRAINT products_price_minor_check CHECK ((price_minor >= 0)),
    CONSTRAINT products_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'archived'::text]))),
    CONSTRAINT products_stock_check CHECK ((stock >= 0))
);


--
-- Name: request_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lead_id uuid,
    request_type text NOT NULL,
    field text NOT NULL,
    storage_key text NOT NULL,
    original_name text NOT NULL,
    content_type text NOT NULL,
    size_bytes integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT request_files_size_bytes_check CHECK ((size_bytes > 0))
);


--
-- Name: services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    title jsonb NOT NULL,
    summary jsonb NOT NULL,
    body jsonb NOT NULL,
    image_asset_id uuid,
    duration jsonb NOT NULL,
    starting_from jsonb NOT NULL,
    deliverables jsonb DEFAULT '[]'::jsonb NOT NULL,
    process jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    seo jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    demo boolean DEFAULT false NOT NULL,
    CONSTRAINT services_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'archived'::text])))
);


--
-- Name: site_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_settings (
    id smallint DEFAULT 1 NOT NULL,
    settings jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT site_settings_id_check CHECK ((id = 1))
);


--
-- Name: subscribers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscribers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contact text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    source_path text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: audit_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events ALTER COLUMN id SET DEFAULT nextval('public.audit_events_id_seq'::regclass);


--
-- Name: case_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.case_events ALTER COLUMN id SET DEFAULT nextval('public.case_events_id_seq'::regclass);


--
-- Name: leads number; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads ALTER COLUMN number SET DEFAULT nextval('public.lead_number_seq'::regclass);


--
-- Name: page_versions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_versions ALTER COLUMN id SET DEFAULT nextval('public.page_versions_id_seq'::regclass);


--
-- Name: assets assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_pkey PRIMARY KEY (id);


--
-- Name: assets assets_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_storage_key_key UNIQUE (storage_key);


--
-- Name: audit_events audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);


--
-- Name: case_events case_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.case_events
    ADD CONSTRAINT case_events_pkey PRIMARY KEY (id);


--
-- Name: collection_items collection_items_collection_id_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_collection_id_slug_key UNIQUE (collection_id, slug);


--
-- Name: collection_items collection_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_pkey PRIMARY KEY (id);


--
-- Name: collections collections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections
    ADD CONSTRAINT collections_pkey PRIMARY KEY (id);


--
-- Name: collections collections_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections
    ADD CONSTRAINT collections_slug_key UNIQUE (slug);


--
-- Name: coupons coupons_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coupons
    ADD CONSTRAINT coupons_code_key UNIQUE (code);


--
-- Name: coupons coupons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coupons
    ADD CONSTRAINT coupons_pkey PRIMARY KEY (id);


--
-- Name: customer_codes customer_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_codes
    ADD CONSTRAINT customer_codes_pkey PRIMARY KEY (id);


--
-- Name: customer_sessions customer_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_sessions
    ADD CONSTRAINT customer_sessions_pkey PRIMARY KEY (id);


--
-- Name: customer_sessions customer_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_sessions
    ADD CONSTRAINT customer_sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: customers customers_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_email_key UNIQUE (email);


--
-- Name: customers customers_phone_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_phone_key UNIQUE (phone);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- Name: instagram_connection instagram_connection_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instagram_connection
    ADD CONSTRAINT instagram_connection_pkey PRIMARY KEY (id);


--
-- Name: instagram_outbox instagram_outbox_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instagram_outbox
    ADD CONSTRAINT instagram_outbox_order_id_key UNIQUE (order_id);


--
-- Name: instagram_outbox instagram_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instagram_outbox
    ADD CONSTRAINT instagram_outbox_pkey PRIMARY KEY (id);


--
-- Name: item_reviews item_reviews_lead_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_reviews
    ADD CONSTRAINT item_reviews_lead_id_key UNIQUE (lead_id);


--
-- Name: item_reviews item_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_reviews
    ADD CONSTRAINT item_reviews_pkey PRIMARY KEY (id);


--
-- Name: leads leads_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT leads_number_key UNIQUE (number);


--
-- Name: leads leads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT leads_pkey PRIMARY KEY (id);


--
-- Name: mobile_apps mobile_apps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mobile_apps
    ADD CONSTRAINT mobile_apps_pkey PRIMARY KEY (slot);


--
-- Name: order_items order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);


--
-- Name: orders orders_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_number_key UNIQUE (number);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: page_versions page_versions_page_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_versions
    ADD CONSTRAINT page_versions_page_id_version_key UNIQUE (page_id, version);


--
-- Name: page_versions page_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_versions
    ADD CONSTRAINT page_versions_pkey PRIMARY KEY (id);


--
-- Name: pages pages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_pkey PRIMARY KEY (id);


--
-- Name: pages pages_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_slug_key UNIQUE (slug);


--
-- Name: payment_gateways payment_gateways_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_gateways
    ADD CONSTRAINT payment_gateways_pkey PRIMARY KEY (provider);


--
-- Name: payment_settings payment_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_settings
    ADD CONSTRAINT payment_settings_pkey PRIMARY KEY (id);


--
-- Name: payments payments_authority_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_authority_key UNIQUE (authority);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: product_reviews product_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT product_reviews_pkey PRIMARY KEY (id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: products products_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_slug_key UNIQUE (slug);


--
-- Name: request_files request_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_files
    ADD CONSTRAINT request_files_pkey PRIMARY KEY (id);


--
-- Name: request_files request_files_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_files
    ADD CONSTRAINT request_files_storage_key_key UNIQUE (storage_key);


--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);


--
-- Name: services services_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_slug_key UNIQUE (slug);


--
-- Name: site_settings site_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_settings
    ADD CONSTRAINT site_settings_pkey PRIMARY KEY (id);


--
-- Name: subscribers subscribers_contact_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscribers
    ADD CONSTRAINT subscribers_contact_key UNIQUE (contact);


--
-- Name: subscribers subscribers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscribers
    ADD CONSTRAINT subscribers_pkey PRIMARY KEY (id);


--
-- Name: case_events_lead_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX case_events_lead_idx ON public.case_events USING btree (lead_id, id);


--
-- Name: case_events_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX case_events_order_idx ON public.case_events USING btree (order_id, id);


--
-- Name: collection_items_data_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX collection_items_data_idx ON public.collection_items USING gin (data jsonb_path_ops);


--
-- Name: collection_items_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX collection_items_listing_idx ON public.collection_items USING btree (collection_id, status, "position");


--
-- Name: collection_items_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX collection_items_owner_idx ON public.collection_items USING btree (collection_id, owner_customer_id) WHERE (owner_customer_id IS NOT NULL);


--
-- Name: customer_codes_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_codes_lookup_idx ON public.customer_codes USING btree (identifier, purpose, created_at DESC);


--
-- Name: customer_sessions_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_sessions_customer_idx ON public.customer_sessions USING btree (customer_id);


--
-- Name: instagram_outbox_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX instagram_outbox_pending ON public.instagram_outbox USING btree (created_at) WHERE (state = 'pending'::text);


--
-- Name: item_reviews_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX item_reviews_item_idx ON public.item_reviews USING btree (item_id, created_at DESC);


--
-- Name: leads_assigned_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_assigned_item_idx ON public.leads USING btree (assigned_item_id) WHERE (assigned_item_id IS NOT NULL);


--
-- Name: leads_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_created_idx ON public.leads USING btree (created_at DESC);


--
-- Name: leads_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_customer_idx ON public.leads USING btree (customer_id, created_at DESC);


--
-- Name: leads_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_item_idx ON public.leads USING btree (((item_ref ->> 'id'::text))) WHERE (item_ref IS NOT NULL);


--
-- Name: leads_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_status_idx ON public.leads USING btree (status, created_at DESC);


--
-- Name: leads_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_type_idx ON public.leads USING btree (type, created_at DESC);


--
-- Name: order_items_collection_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_collection_item_idx ON public.order_items USING btree (collection_item_id) WHERE (collection_item_id IS NOT NULL);


--
-- Name: order_items_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_order_idx ON public.order_items USING btree (order_id);


--
-- Name: orders_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_customer_idx ON public.orders USING btree (customer_id, created_at DESC);


--
-- Name: orders_customer_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX orders_customer_request ON public.orders USING btree (customer_id, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: pages_single_home; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pages_single_home ON public.pages USING btree (is_home) WHERE is_home;


--
-- Name: payments_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_created_idx ON public.payments USING btree (created_at DESC);


--
-- Name: payments_lead_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_lead_idx ON public.payments USING btree (lead_id);


--
-- Name: payments_one_success; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_one_success ON public.payments USING btree (order_id) WHERE (status = 'succeeded'::text);


--
-- Name: payments_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_order_idx ON public.payments USING btree (order_id);


--
-- Name: product_reviews_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_reviews_product_idx ON public.product_reviews USING btree (product_id, status, created_at DESC);


--
-- Name: products_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_listing_idx ON public.products USING btree (status, category, "position");


--
-- Name: request_files_lead_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX request_files_lead_idx ON public.request_files USING btree (lead_id);


--
-- Name: request_files_orphans_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX request_files_orphans_idx ON public.request_files USING btree (created_at) WHERE (lead_id IS NULL);


--
-- Name: instagram_outbox order_delivery_live; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_delivery_live AFTER INSERT OR DELETE OR UPDATE ON public.instagram_outbox FOR EACH STATEMENT EXECUTE FUNCTION public.notify_order_changes();


--
-- Name: order_items order_items_live; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_items_live AFTER INSERT OR DELETE OR UPDATE ON public.order_items FOR EACH STATEMENT EXECUTE FUNCTION public.notify_order_changes();


--
-- Name: payments order_payments_live; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_payments_live AFTER INSERT OR DELETE OR UPDATE ON public.payments FOR EACH STATEMENT EXECUTE FUNCTION public.notify_order_changes();


--
-- Name: orders orders_live; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER orders_live AFTER INSERT OR DELETE OR UPDATE ON public.orders FOR EACH STATEMENT EXECUTE FUNCTION public.notify_order_changes();


--
-- Name: assets assets_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assets
    ADD CONSTRAINT assets_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: case_events case_events_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.case_events
    ADD CONSTRAINT case_events_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE;


--
-- Name: case_events case_events_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.case_events
    ADD CONSTRAINT case_events_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: collection_items collection_items_collection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_collection_id_fkey FOREIGN KEY (collection_id) REFERENCES public.collections(id) ON DELETE CASCADE;


--
-- Name: collection_items collection_items_owner_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_items
    ADD CONSTRAINT collection_items_owner_customer_id_fkey FOREIGN KEY (owner_customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: customer_sessions customer_sessions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_sessions
    ADD CONSTRAINT customer_sessions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE CASCADE;


--
-- Name: instagram_outbox instagram_outbox_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.instagram_outbox
    ADD CONSTRAINT instagram_outbox_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: item_reviews item_reviews_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_reviews
    ADD CONSTRAINT item_reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: item_reviews item_reviews_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_reviews
    ADD CONSTRAINT item_reviews_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.collection_items(id) ON DELETE CASCADE;


--
-- Name: item_reviews item_reviews_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_reviews
    ADD CONSTRAINT item_reviews_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE SET NULL;


--
-- Name: leads leads_assigned_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT leads_assigned_item_id_fkey FOREIGN KEY (assigned_item_id) REFERENCES public.collection_items(id) ON DELETE SET NULL;


--
-- Name: leads leads_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT leads_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: order_items order_items_collection_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_collection_item_id_fkey FOREIGN KEY (collection_item_id) REFERENCES public.collection_items(id) ON DELETE SET NULL;


--
-- Name: order_items order_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_items order_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: orders orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: page_versions page_versions_page_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_versions
    ADD CONSTRAINT page_versions_page_id_fkey FOREIGN KEY (page_id) REFERENCES public.pages(id) ON DELETE CASCADE;


--
-- Name: payments payments_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE RESTRICT;


--
-- Name: payments payments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: product_reviews product_reviews_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT product_reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: product_reviews product_reviews_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT product_reviews_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: products products_image_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_image_asset_id_fkey FOREIGN KEY (image_asset_id) REFERENCES public.assets(id) ON DELETE SET NULL;


--
-- Name: request_files request_files_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_files
    ADD CONSTRAINT request_files_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE;


--
-- Name: services services_image_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_image_asset_id_fkey FOREIGN KEY (image_asset_id) REFERENCES public.assets(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict dHLBIyr8UxunLcXEqBTXPLeA6TERPG5uY3EI3xKYH9tCD7zNCfrdV6wDFQaf4L6

