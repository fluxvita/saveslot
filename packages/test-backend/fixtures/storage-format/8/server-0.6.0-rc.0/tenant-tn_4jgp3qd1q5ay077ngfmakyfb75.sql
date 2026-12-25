--
-- PostgreSQL database dump
--

\restrict CnqLccGPwzQCRzH7hb3q7hcplaK2f24gHe2gvuCB30JatAtLEMrlbdeLXoBDlaj

-- Dumped from database version 18.7 (Homebrew)
-- Dumped by pg_dump version 18.7 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: saveslot_app; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA saveslot_app;


--
-- Name: saveslot_text_sha256(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.saveslot_text_sha256(t text) RETURNS bytea
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$ SELECT pg_catalog.sha256(pg_catalog.convert_to(t, 'UTF8')) $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: activity_last_seen; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_last_seen (
    actor text NOT NULL COLLATE pg_catalog."C",
    at text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: base_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.base_sources (
    event_seq bigint NOT NULL,
    row_id text NOT NULL COLLATE pg_catalog."C",
    field_id text NOT NULL COLLATE pg_catalog."C",
    k integer NOT NULL,
    n integer NOT NULL,
    source_kind text NOT NULL COLLATE pg_catalog."C",
    source_seq bigint,
    carried_event bigint,
    carried_field text COLLATE pg_catalog."C",
    carried_k integer,
    schema_const_sv integer,
    status text NOT NULL COLLATE pg_catalog."C",
    valid_from text COLLATE pg_catalog."C",
    valid_to text COLLATE pg_catalog."C",
    corroborated boolean DEFAULT false NOT NULL,
    corroboration_ends text COLLATE pg_catalog."C",
    reverted text COLLATE pg_catalog."C",
    given_seq bigint,
    given_path text COLLATE pg_catalog."C",
    CONSTRAINT base_sources_source_kind_check CHECK ((source_kind = ANY (ARRAY['value'::text, 'operation'::text, 'schema_const'::text, 'interval'::text])))
);


--
-- Name: block_deps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.block_deps (
    seq bigint NOT NULL,
    path text NOT NULL COLLATE pg_catalog."C",
    n integer NOT NULL,
    dep_event bigint NOT NULL,
    dep_field text NOT NULL COLLATE pg_catalog."C",
    dep_k integer NOT NULL,
    dep_kind text NOT NULL COLLATE pg_catalog."C",
    CONSTRAINT block_deps_dep_kind_check CHECK ((dep_kind = ANY (ARRAY['deps'::text, 'carried'::text])))
);


--
-- Name: catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog (
    table_id text NOT NULL COLLATE pg_catalog."C",
    sv integer NOT NULL,
    slot_id text NOT NULL COLLATE pg_catalog."C",
    structure text NOT NULL COLLATE pg_catalog."C",
    profile text COLLATE pg_catalog."C",
    samples text COLLATE pg_catalog."C"
);


--
-- Name: counts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.counts (
    table_id text NOT NULL COLLATE pg_catalog."C",
    partition_key text NOT NULL COLLATE pg_catalog."C",
    row_count bigint NOT NULL
);


--
-- Name: d_t5_v1; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.d_t5_v1 (
    partition_id text NOT NULL COLLATE pg_catalog."C",
    f_f1 date,
    f_f2 bigint,
    f_f3 bigint,
    ver bigint NOT NULL
);


--
-- Name: deleted_slot_ids; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deleted_slot_ids (
    slot_id text NOT NULL COLLATE pg_catalog."C",
    max_table text COLLATE pg_catalog."C",
    max_rule text COLLATE pg_catalog."C"
);


--
-- Name: deletion_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deletion_versions (
    table_id text NOT NULL COLLATE pg_catalog."C",
    row_id text NOT NULL COLLATE pg_catalog."C",
    op bigint NOT NULL
);


--
-- Name: deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deletions (
    id text NOT NULL COLLATE pg_catalog."C",
    kind text NOT NULL COLLATE pg_catalog."C",
    state text NOT NULL COLLATE pg_catalog."C",
    due_at text NOT NULL COLLATE pg_catalog."C",
    confirmed_seq bigint NOT NULL,
    slot_id text COLLATE pg_catalog."C",
    closed_by text COLLATE pg_catalog."C",
    CONSTRAINT deletions_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'cancelled'::text, 'executed'::text])))
);


--
-- Name: derived_reads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.derived_reads (
    derived_seq bigint NOT NULL,
    base_table_id text NOT NULL COLLATE pg_catalog."C",
    partition_id text NOT NULL COLLATE pg_catalog."C",
    rule_version integer NOT NULL,
    read_pos bigint NOT NULL
);


--
-- Name: entity_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entity_keys (
    entity_id text NOT NULL COLLATE pg_catalog."C",
    table_id text NOT NULL COLLATE pg_catalog."C",
    key_token text COLLATE pg_catalog."C",
    key_values text NOT NULL COLLATE pg_catalog."C",
    origin_seq bigint NOT NULL,
    last_ver bigint NOT NULL
);


--
-- Name: erased_stretches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.erased_stretches (
    table_id text NOT NULL COLLATE pg_catalog."C",
    row_id text NOT NULL COLLATE pg_catalog."C",
    rec_from bigint NOT NULL,
    rec_to bigint NOT NULL
);


--
-- Name: external_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_keys (
    table_id text NOT NULL COLLATE pg_catalog."C",
    key_values text NOT NULL COLLATE pg_catalog."C",
    holder_row text NOT NULL COLLATE pg_catalog."C",
    yielded_row text COLLATE pg_catalog."C",
    state text NOT NULL COLLATE pg_catalog."C",
    frozen_by text COLLATE pg_catalog."C",
    CONSTRAINT external_keys_state_check CHECK ((state = ANY (ARRAY['present'::text, 'frozen'::text])))
);


--
-- Name: field_name_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.field_name_usage (
    actor text NOT NULL COLLATE pg_catalog."C",
    table_id text NOT NULL COLLATE pg_catalog."C",
    field_id text NOT NULL COLLATE pg_catalog."C",
    last_at text NOT NULL COLLATE pg_catalog."C",
    uses bigint NOT NULL
);


--
-- Name: flags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.flags (
    table_id text NOT NULL COLLATE pg_catalog."C",
    row_id text NOT NULL COLLATE pg_catalog."C",
    flag text NOT NULL COLLATE pg_catalog."C",
    item_id text NOT NULL COLLATE pg_catalog."C",
    fields text COLLATE pg_catalog."C",
    spans text COLLATE pg_catalog."C"
);


--
-- Name: last_read; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.last_read (
    actor text NOT NULL COLLATE pg_catalog."C",
    task text DEFAULT ''::text NOT NULL COLLATE pg_catalog."C",
    target text NOT NULL COLLATE pg_catalog."C",
    kind text NOT NULL COLLATE pg_catalog."C",
    op bigint NOT NULL,
    restore_count integer NOT NULL,
    read_id text NOT NULL COLLATE pg_catalog."C",
    CONSTRAINT last_read_kind_check CHECK ((kind = ANY (ARRAY['ver'::text, 'sv'::text, 'item'::text])))
);


--
-- Name: log_content; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.log_content (
    seq bigint NOT NULL,
    path text NOT NULL COLLATE pg_catalog."C",
    body text COLLATE pg_catalog."C",
    checksum bytea,
    checksum_text text COLLATE pg_catalog."C",
    removed_by bigint,
    key_id text COLLATE pg_catalog."C",
    placeholder_of bigint,
    CONSTRAINT log_content_check CHECK (((checksum IS NULL) OR (checksum_text IS NULL))),
    CONSTRAINT log_content_check1 CHECK (((body IS NULL) = ((checksum IS NULL) AND (checksum_text IS NULL)))),
    CONSTRAINT log_content_check2 CHECK (((removed_by IS NULL) OR (body IS NULL))),
    CONSTRAINT log_content_check3 CHECK (((placeholder_of IS NULL) OR ((body IS NULL) AND (removed_by IS NULL)))),
    CONSTRAINT log_content_checksum_check CHECK ((octet_length(checksum) = 32)),
    CONSTRAINT log_content_checksum_text_check CHECK ((checksum_text !~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: log_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.log_events (
    seq bigint NOT NULL,
    header text NOT NULL COLLATE pg_catalog."C",
    header_hash bytea,
    header_hash_text text COLLATE pg_catalog."C",
    type text NOT NULL COLLATE pg_catalog."C",
    actor text NOT NULL COLLATE pg_catalog."C",
    at text NOT NULL COLLATE pg_catalog."C",
    op bigint NOT NULL,
    slot text COLLATE pg_catalog."C",
    target_table text COLLATE pg_catalog."C",
    target_row text COLLATE pg_catalog."C",
    target_event bigint,
    CONSTRAINT log_events_check CHECK (((header_hash IS NULL) <> (header_hash_text IS NULL))),
    CONSTRAINT log_events_header_hash_check CHECK ((octet_length(header_hash) = 32)),
    CONSTRAINT log_events_header_hash_text_check CHECK ((header_hash_text !~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT log_events_seq_check CHECK ((seq >= 1))
);


--
-- Name: meta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.meta (
    key text NOT NULL COLLATE pg_catalog."C",
    value text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.migrations (
    id text NOT NULL COLLATE pg_catalog."C",
    slot_id text NOT NULL COLLATE pg_catalog."C",
    draft_id text NOT NULL COLLATE pg_catalog."C",
    from_sv integer NOT NULL,
    target_sv integer NOT NULL,
    state text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: partitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.partitions (
    derived_table_id text NOT NULL COLLATE pg_catalog."C",
    partition_id text NOT NULL COLLATE pg_catalog."C",
    group_key text COLLATE pg_catalog."C"
);


--
-- Name: pending_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pending_blocks (
    seq bigint NOT NULL,
    path text NOT NULL COLLATE pg_catalog."C",
    deletion_seq bigint NOT NULL
);


--
-- Name: pending_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pending_entries (
    item_id text NOT NULL COLLATE pg_catalog."C",
    n integer NOT NULL,
    content_seq bigint NOT NULL,
    content_path text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: pending_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pending_items (
    id text NOT NULL COLLATE pg_catalog."C",
    type text NOT NULL COLLATE pg_catalog."C",
    slot_id text COLLATE pg_catalog."C",
    target_table text COLLATE pg_catalog."C",
    target_row text COLLATE pg_catalog."C",
    state text NOT NULL COLLATE pg_catalog."C",
    decision text COLLATE pg_catalog."C",
    version_op bigint NOT NULL,
    other_writer boolean DEFAULT false NOT NULL
);


--
-- Name: possibly_affected; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.possibly_affected (
    read_id bigint NOT NULL,
    actor text NOT NULL COLLATE pg_catalog."C",
    since_op bigint NOT NULL
);


--
-- Name: premise_decls; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.premise_decls (
    op bigint NOT NULL,
    op_index integer NOT NULL,
    decl_index integer NOT NULL,
    dep_table text NOT NULL COLLATE pg_catalog."C",
    dep_row text NOT NULL COLLATE pg_catalog."C",
    target_table text NOT NULL COLLATE pg_catalog."C",
    target_row text NOT NULL COLLATE pg_catalog."C",
    fields text COLLATE pg_catalog."C",
    range_kind text NOT NULL COLLATE pg_catalog."C",
    valid text COLLATE pg_catalog."C",
    seen_op bigint NOT NULL,
    seen_restore_count integer NOT NULL,
    state text NOT NULL COLLATE pg_catalog."C",
    reason text COLLATE pg_catalog."C",
    since bigint,
    declarer text NOT NULL COLLATE pg_catalog."C",
    CONSTRAINT premise_decls_range_kind_check CHECK ((range_kind = ANY (ARRAY['whole'::text, 'from_now'::text, 'row_time'::text, 'given'::text]))),
    CONSTRAINT premise_decls_state_check CHECK ((state = ANY (ARRAY['current'::text, 'changed'::text])))
);


--
-- Name: premise_edges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.premise_edges (
    item_event bigint NOT NULL,
    field_id text NOT NULL COLLATE pg_catalog."C",
    k integer NOT NULL,
    target text NOT NULL COLLATE pg_catalog."C",
    decl_op bigint NOT NULL,
    decl_op_index integer NOT NULL,
    decl_index integer
);


--
-- Name: principals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.principals (
    id text NOT NULL COLLATE pg_catalog."C",
    kind text NOT NULL COLLATE pg_catalog."C",
    name text COLLATE pg_catalog."C",
    scopes text COLLATE pg_catalog."C",
    slots text COLLATE pg_catalog."C",
    via text COLLATE pg_catalog."C",
    client text COLLATE pg_catalog."C",
    state text NOT NULL COLLATE pg_catalog."C",
    registered_seq bigint NOT NULL,
    scope_seq bigint,
    CONSTRAINT principals_kind_check CHECK ((kind = ANY (ARRAY['user'::text, 'connection'::text, 'system'::text]))),
    CONSTRAINT principals_state_check CHECK ((state = ANY (ARRAY['active'::text, 'revoked'::text, 'disabled'::text])))
);


--
-- Name: read_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.read_log (
    read_id text NOT NULL COLLATE pg_catalog."C",
    n bigint NOT NULL,
    actor text NOT NULL COLLATE pg_catalog."C",
    task text COLLATE pg_catalog."C",
    at text NOT NULL COLLATE pg_catalog."C",
    pos bigint NOT NULL,
    operation text NOT NULL COLLATE pg_catalog."C",
    selfcheck boolean DEFAULT false NOT NULL,
    historical boolean DEFAULT false NOT NULL,
    slot_id text COLLATE pg_catalog."C",
    sv integer,
    table_id text COLLATE pg_catalog."C",
    shape text COLLATE pg_catalog."C",
    valid text COLLATE pg_catalog."C",
    source_id text COLLATE pg_catalog."C",
    rule_version integer,
    evaluated_at text COLLATE pg_catalog."C",
    fetched_rows bigint,
    origin jsonb,
    CONSTRAINT read_log_operation_check CHECK ((operation = ANY (ARRAY['query'::text, 'sql'::text, 'history'::text, 'sources'::text, 'catalog'::text, 'pending'::text, 'deletion_preview'::text])))
);


--
-- Name: read_log_n_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.read_log ALTER COLUMN n ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.read_log_n_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: read_log_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.read_log_rows (
    read_id text NOT NULL COLLATE pg_catalog."C",
    k integer NOT NULL,
    table_id text NOT NULL COLLATE pg_catalog."C",
    target text COLLATE pg_catalog."C",
    ver_op bigint,
    ver_restore_count integer
);


--
-- Name: request_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_keys (
    key text NOT NULL COLLATE pg_catalog."C",
    op bigint NOT NULL,
    at text NOT NULL COLLATE pg_catalog."C",
    fingerprint text COLLATE pg_catalog."C"
);


--
-- Name: residue_progress; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.residue_progress (
    id integer NOT NULL,
    tombstone_seq bigint NOT NULL,
    CONSTRAINT residue_progress_id_check CHECK ((id = 1))
);


--
-- Name: row_origins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.row_origins (
    row_id text NOT NULL COLLATE pg_catalog."C",
    table_id text NOT NULL COLLATE pg_catalog."C",
    origin_seq bigint NOT NULL
);


--
-- Name: schema_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_versions (
    slot_id text NOT NULL COLLATE pg_catalog."C",
    sv integer NOT NULL,
    compiled_seq bigint NOT NULL,
    draft_id text NOT NULL COLLATE pg_catalog."C",
    switched_seq bigint,
    state text NOT NULL COLLATE pg_catalog."C",
    CONSTRAINT schema_versions_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'current'::text, 'retired'::text, 'rejected'::text, 'superseded'::text, 'failed'::text])))
);


--
-- Name: slots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.slots (
    id text NOT NULL COLLATE pg_catalog."C",
    name text NOT NULL COLLATE pg_catalog."C",
    timezone text NOT NULL COLLATE pg_catalog."C",
    current_sv integer,
    policy_seq bigint,
    policy_version integer,
    frozen_by text COLLATE pg_catalog."C"
);


--
-- Name: sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sources (
    seq bigint NOT NULL,
    source_id text NOT NULL COLLATE pg_catalog."C",
    kind text NOT NULL COLLATE pg_catalog."C",
    level text COLLATE pg_catalog."C",
    slot_id text NOT NULL COLLATE pg_catalog."C",
    deletion_state text NOT NULL COLLATE pg_catalog."C",
    CONSTRAINT sources_deletion_state_check CHECK ((deletion_state = ANY (ARRAY['present'::text, 'pending_deletion'::text, 'removed'::text])))
);


--
-- Name: t_t1_v1; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t1_v1 (
    row_id text NOT NULL COLLATE pg_catalog."C",
    revoked boolean DEFAULT false NOT NULL,
    f_f1 date,
    f_f2 bigint,
    f_f3 text COLLATE pg_catalog."C"
);


--
-- Name: t_t1_v1__ver; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t1_v1__ver (
    row_id text NOT NULL COLLATE pg_catalog."C",
    field_id text NOT NULL COLLATE pg_catalog."C",
    rec_from bigint NOT NULL,
    rec_to bigint,
    intent text NOT NULL COLLATE pg_catalog."C",
    src_event bigint,
    src_field text COLLATE pg_catalog."C",
    src_k integer,
    revoked boolean,
    no_value boolean,
    f_f1 date,
    f_f2 bigint,
    f_f3 text COLLATE pg_catalog."C"
);


--
-- Name: t_t2_v1; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t2_v1 (
    entity_id text NOT NULL COLLATE pg_catalog."C",
    valid_from date NOT NULL,
    valid_to date,
    f_f1 text COLLATE pg_catalog."C",
    f_f2 bigint
);


--
-- Name: t_t2_v1__ver; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t2_v1__ver (
    row_id text NOT NULL COLLATE pg_catalog."C",
    field_id text NOT NULL COLLATE pg_catalog."C",
    valid_from date NOT NULL,
    valid_to date,
    rec_from bigint NOT NULL,
    rec_to bigint,
    intent text NOT NULL COLLATE pg_catalog."C",
    src_event bigint,
    src_field text COLLATE pg_catalog."C",
    src_k integer,
    revoked boolean,
    no_value boolean,
    f_f1 text COLLATE pg_catalog."C",
    f_f2 bigint
);


--
-- Name: t_t3_v1; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t3_v1 (
    row_id text NOT NULL COLLATE pg_catalog."C",
    revoked boolean DEFAULT false NOT NULL,
    f_f1 text COLLATE pg_catalog."C",
    f_f2 text COLLATE pg_catalog."C",
    f_f3 bigint,
    last_ver bigint
);


--
-- Name: t_t3_v1__ver; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t3_v1__ver (
    row_id text NOT NULL COLLATE pg_catalog."C",
    field_id text NOT NULL COLLATE pg_catalog."C",
    rec_from bigint NOT NULL,
    rec_to bigint,
    intent text NOT NULL COLLATE pg_catalog."C",
    src_event bigint,
    src_field text COLLATE pg_catalog."C",
    src_k integer,
    revoked boolean,
    no_value boolean,
    f_f1 text COLLATE pg_catalog."C",
    f_f2 text COLLATE pg_catalog."C",
    f_f3 bigint
);


--
-- Name: t_t4_v1; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t4_v1 (
    row_id text NOT NULL COLLATE pg_catalog."C",
    revoked boolean DEFAULT false NOT NULL,
    f_f1 text COLLATE pg_catalog."C",
    f_f2 text COLLATE pg_catalog."C",
    last_ver bigint
);


--
-- Name: t_t4_v1__ver; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.t_t4_v1__ver (
    row_id text NOT NULL COLLATE pg_catalog."C",
    field_id text NOT NULL COLLATE pg_catalog."C",
    rec_from bigint NOT NULL,
    rec_to bigint,
    intent text NOT NULL COLLATE pg_catalog."C",
    src_event bigint,
    src_field text COLLATE pg_catalog."C",
    src_k integer,
    revoked boolean,
    no_value boolean,
    f_f1 text COLLATE pg_catalog."C",
    f_f2 text COLLATE pg_catalog."C"
);


--
-- Name: table_activity; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.table_activity (
    table_id text NOT NULL COLLATE pg_catalog."C",
    slot_id text NOT NULL COLLATE pg_catalog."C",
    last_op bigint NOT NULL,
    at text NOT NULL COLLATE pg_catalog."C",
    actor text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: task_cursors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_cursors (
    task text NOT NULL COLLATE pg_catalog."C",
    cursor text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: app_meta; Type: TABLE; Schema: saveslot_app; Owner: -
--

CREATE TABLE saveslot_app.app_meta (
    key text NOT NULL COLLATE pg_catalog."C",
    value text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: artifact_requests; Type: TABLE; Schema: saveslot_app; Owner: -
--

CREATE TABLE saveslot_app.artifact_requests (
    caller text NOT NULL COLLATE pg_catalog."C",
    request_key text NOT NULL COLLATE pg_catalog."C",
    request_hash text NOT NULL COLLATE pg_catalog."C",
    expires_at text NOT NULL COLLATE pg_catalog."C",
    artifact_id text NOT NULL COLLATE pg_catalog."C",
    rev integer NOT NULL,
    rev_token text NOT NULL COLLATE pg_catalog."C",
    revisions_deleted integer
);


--
-- Name: artifact_revisions; Type: TABLE; Schema: saveslot_app; Owner: -
--

CREATE TABLE saveslot_app.artifact_revisions (
    artifact_id text NOT NULL COLLATE pg_catalog."C",
    rev integer NOT NULL,
    spec text NOT NULL COLLATE pg_catalog."C",
    baselines jsonb,
    principal text NOT NULL COLLATE pg_catalog."C",
    at text NOT NULL COLLATE pg_catalog."C",
    note text COLLATE pg_catalog."C",
    CONSTRAINT artifact_revisions_rev_check CHECK ((rev >= 1))
);


--
-- Name: artifacts; Type: TABLE; Schema: saveslot_app; Owner: -
--

CREATE TABLE saveslot_app.artifacts (
    id text NOT NULL COLLATE pg_catalog."C",
    slot_id text NOT NULL COLLATE pg_catalog."C",
    rev integer NOT NULL,
    created_by text NOT NULL COLLATE pg_catalog."C",
    created_at text NOT NULL COLLATE pg_catalog."C",
    updated_by text NOT NULL COLLATE pg_catalog."C",
    updated_at text NOT NULL COLLATE pg_catalog."C",
    health text NOT NULL COLLATE pg_catalog."C",
    CONSTRAINT artifacts_health_check CHECK ((health = ANY (ARRAY['ok'::text, 'broken'::text, 'source_removed'::text]))),
    CONSTRAINT artifacts_rev_check CHECK ((rev >= 1))
);


--
-- Data for Name: activity_last_seen; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: base_sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.base_sources VALUES (11, 'r_7C69VH7K46RR16WX36PMW3QBPT', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_7C69VH7K46RR16WX36PMW3QBPT', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_7C69VH7K46RR16WX36PMW3QBPT', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_V9F9RWC3KAA0T4KN506AT1PK14', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_V9F9RWC3KAA0T4KN506AT1PK14', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_V9F9RWC3KAA0T4KN506AT1PK14', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_7C69VH7K46RR16WX36PMW3QBPT', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_V9F9RWC3KAA0T4KN506AT1PK14', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_0F4MT8GER7AC30N8H2JXG73T8J', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_0F4MT8GER7AC30N8H2JXG73T8J', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_0F4MT8GER7AC30N8H2JXG73T8J', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_0F4MT8GER7AC30N8H2JXG73T8J', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_0F4MT8GER7AC30N8H2JXG73T8J', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


--
-- Data for Name: block_deps; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.block_deps VALUES (48, 'candidates/0', 0, 47, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (48, 'current/0', 0, 43, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (48, 'impact/0', 0, 43, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (48, 'previous/0', 0, 15, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'current/0', 0, 54, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'current/0', 1, 57, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'current/0', 2, 60, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'current/1', 0, 57, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'current/1', 1, 60, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'impact/0', 0, 54, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'impact/0', 1, 57, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'impact/0', 2, 60, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'impact/1', 0, 57, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'proposed/0', 0, 60, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'scope_valid', 0, 60, 'f2', 0, 'deps');


--
-- Data for Name: catalog; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_3PXFR1WYSPKHED35', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_3PXFR1WYSPKHED35', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_3PXFR1WYSPKHED35', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_3PXFR1WYSPKHED35', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_3PXFR1WYSPKHED35', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: counts; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.counts VALUES ('t1', '', 3);
INSERT INTO public.counts VALUES ('t4', '', 1);
INSERT INTO public.counts VALUES ('t2', '', 2);
INSERT INTO public.counts VALUES ('t3', '', 2);


--
-- Data for Name: d_t5_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.d_t5_v1 VALUES ('p_5EVDW0XGRD0DMT8A', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_B7R4WX6F9MC7R1CX', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deleted_slot_ids; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: deletion_versions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_B7R4WX6F9MC7R1CX', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_B7R4WX6F9MC7R1CX', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_HV3CDKYRKJNQG1DG', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_B7R4WX6F9MC7R1CX', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_HV3CDKYRKJNQG1DG', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_5EVDW0XGRD0DMT8A', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_5EVDW0XGRD0DMT8A', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_5EVDW0XGRD0DMT8A', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_B7R4WX6F9MC7R1CX', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'disputed', 'pi_ZWR76TQ74CRQ51YH', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'awaiting', 'pi_8QT4F3SQ6VHMCRPV', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'r_0F4MT8GER7AC30N8H2JXG73T8J', 'ver', 37, 0, 'rd_D38VWPYTF1TC66PZ');
INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'r_7C69VH7K46RR16WX36PMW3QBPT', 'ver', 21, 0, 'rd_D38VWPYTF1TC66PZ');
INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'ver', 41, 0, 'rd_D38VWPYTF1TC66PZ');
INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'ver', 55, 0, 'rd_TVT18PN2YF571403');
INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'ver', 67, 0, 'rd_AG40Z4C21E3GFVMJ');
INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'ver', 62, 0, 'rd_AG40Z4C21E3GFVMJ');
INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 'ver', 49, 0, 'rd_Z4K3CC7TBV1PYSJC');
INSERT INTO public.last_read VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', '', 'sl_3PXFR1WYSPKHED35', 'sv', 1, 0, 'rd_34Y105T43NK8J14W');
INSERT INTO public.last_read VALUES ('ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', '', 'sl_3PXFR1WYSPKHED35', 'sv', 1, 0, 'rd_N99EMZZNM16631MB');
INSERT INTO public.last_read VALUES ('ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', '', 'r_7C69VH7K46RR16WX36PMW3QBPT', 'ver', 21, 0, 'rd_N99EMZZNM16631MB');
INSERT INTO public.last_read VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '', 'r_0F4MT8GER7AC30N8H2JXG73T8J', 'ver', 37, 0, 'rd_K7AN20NQSNTTDSBY');
INSERT INTO public.last_read VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '', 'r_7C69VH7K46RR16WX36PMW3QBPT', 'ver', 21, 0, 'rd_K7AN20NQSNTTDSBY');
INSERT INTO public.last_read VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'ver', 41, 0, 'rd_K7AN20NQSNTTDSBY');
INSERT INTO public.last_read VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '', 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'ver', 67, 0, 'rd_T2E0D29DEYMK2N4Z');
INSERT INTO public.last_read VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '', 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'ver', 62, 0, 'rd_T2E0D29DEYMK2N4Z');
INSERT INTO public.last_read VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '', 'sl_3PXFR1WYSPKHED35', 'sv', 1, 0, 'rd_DKKDXE4WMHPMK8Z5');
INSERT INTO public.last_read VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'ver', 55, 0, 'rd_DKKDXE4WMHPMK8Z5');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":8,"tenant_id":"tn_4JGP3QD1Q5AY077NGFMAKYFB75"}', '\x3b4d8254b65b1fd7ac3809312b6276e07a2a0e2ba011d33b8f9ce0c6647cdfa4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G"}', '\x39d3cb2f13d49d1ef108efd54e1ec3d622528dac17d7494dc359bf7595f3ae7b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-25T09:13:59.144Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xfb8fbd0cc26298f7857a1d05132a8ba15a0dc3f55362e16d7b23c1778c7ef490', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"fda56f3b12109cb30d13ccd1882edeb6890b488d857116edb9a5790e9ae5a554"}', '\x80f772a860be289c9b2762bdd91a844d839fc1288ef83e3f188c431bcae7ce95', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_FSYSYWGJXV4J5QA7"}', '\x47e90f58a67da458b92a0b2b27c0468c65321dc3ec25c9e1f3310b5ad91f629c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_3PXFR1WYSPKHED35","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\x75b38a1b580dc92788a993c3d2143b3b42ad48e016bcafefe69ad04829fa5dc5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_FSYSYWGJXV4J5QA7","outcome":"applied","target_version":1}', '\x42e3b8d223c533756a4107c0485a6f3def4d38683d422089928a872e6a628c27', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_FSYSYWGJXV4J5QA7","target_version":1}', '\x713fce129bae4cd1f5eedfb357eb09eb313e9c3a188aedf9206cf6de3c23bcf7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_FSYSYWGJXV4J5QA7","rebuilt_tables":[],"to_version":1}', '\xb9e9afbfc7d9f08b9f41d639f768358b0637c46f40085e2efe7f2162a2d60084', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-25T09:13:59.196Z","ruleset_version":1}', '\xdccd067a75e016896e70f3bbf5db7c05611fe2070bde5a58b9d2824ce4a804fb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_KH277EB5XFA1Z4WVP222N5Q68R","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x604b34b7ef95e8ab81c1384edc21e8057d5ca479e2c904a55d7997b576406627', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-25T09:13:59.202Z","ruleset_version":1}', '\x653d049f1e3e322e13eeac694d80fb88fb3b15262b0892d6823489dc420716bf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_65E1TEC4P4Z3DT1CPTCR3PQJZV","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x421187a699041a0c7b7025df4c6dfbe351c5020f8fdcbc5d533fd975a8b826cf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.207Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xfdfc1286fd431b1a4409ac8b16810a1332591fbf7a6e651393e8fdeaaa2c1094', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_7C69VH7K46RR16WX36PMW3QBPT","table":"t1"}', '\x8b73adc4e38887eccbbf7937029c787ad45d337835e78f60d7c278b679b51c51', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"06d24927dc6deeee1c86870b6c987b93be583e886ee971aff3334546a166e593"}', '\xba99e3462b4d5b5a1d99d16a6b3ec790aacddfb14013590a823754e298fc0802', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_9EYHFG40XB3ESQSN"}', '\xc0371249d3affddc039014a7885458b0acf50b5bc1fd8c92374d9ce54c853aa9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'text', '{"text":"lunch today was 45"}', '\x05764f12b83ee14c7656f6c9318bcbf3263b9ff62c3978b5ca981345c32d77fe', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'fields/f2/0', '{"status":"applied","value":"45"}', '\x722970ab881557000fdee70432bcc50947f6ebc34f3ef6471ec92cdb8f584098', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'fields/f3/0', '{"status":"applied","value":"lunch"}', '\xa8db5f8cb5beb8cfabf3f12f93582fbff4f01c4d1eb78418794404af42f5b882', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'literal/f1/0', '{"segments":[{"result":"miss","source":10}]}', '\xd40163ea50886b735cebae711da4775770d9d3f7c631548604491e586af0abe5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'literal/f2/0', '{"segments":[{"result":"hit","source":10}]}', '\x7946502cc03816811ce8af0d783ff68b150108a3f193a859678565aaacbdd8bd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'literal/f3/0', '{"segments":[{"result":"hit","source":10}]}', '\x7946502cc03816811ce8af0d783ff68b150108a3f193a859678565aaacbdd8bd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'sources/f1/0', '[{"kind":"value","source":10}]', '\xddb9f4e65988011f996dc2904d2daf9f005473ece6547b5cc824419535896e5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'sources/f2/0', '[{"kind":"value","source":10}]', '\xddb9f4e65988011f996dc2904d2daf9f005473ece6547b5cc824419535896e5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'sources/f3/0', '[{"kind":"value","source":10}]', '\xddb9f4e65988011f996dc2904d2daf9f005473ece6547b5cc824419535896e5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_7C69VH7K46RR16WX36PMW3QBPT","sv":1,"table":"t1"}', '\xb18f9f1af0ff5aef85a6bd8be5c568ea12201231b658a67dc1421ba1569515bb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_B7R4WX6F9MC7R1CX","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x9fcc6e5af2ca80f6eddcab7bd3d12850a624e3f365af2e4eb55e381abde7a248', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.245Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x10eadc11192421b4b4a8f815145bb069dc83f84cf583c43c6484aef15643ea85', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","table":"t1"}', '\xcc2bf169aff00d12bfc77d0d340fb3627aac5d1dd738c4707c12f3c29801f4c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"4e9b0b9d5ead1d7c1ff1881839513ab41f99ba06c732c6f1c58a4a1b60cecadf"}', '\xabd23add2f0e166de6b58e4558b0f2b54736adf9a77c1baf83c132c24d94fdbb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":"30","date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xe4116e23f72496002d2300f41dfdee5275bf900c83f75a551ee01b86c9c1e31b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ADHC6X6RQ71KCRJY"}', '\x19ddb523a885a837b7e37652fe1cdd684f2557d4f9c6e5cff4deb5d4d6b91723', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","sv":1,"table":"t1"}', '\x25d357ecd4ab9e6d81da1e6d7fbd3aadec486b734db8edb812f1182eba3dcce9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_B7R4WX6F9MC7R1CX","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x34b60f2ab2e3e173a846066b3f56a1061172b540877cff7a3207f19d1f382467', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.267Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x9a62c109a0190bb5754537896eb7b652aa87bd3d4ef7652098a859808e855230', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_V9F9RWC3KAA0T4KN506AT1PK14","table":"t1"}', '\x98426296cd7f9039dd7d19635c4d4dac7261ba3746b2e7dd448296c3408103e4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"7c0d3be14e179f26bb6c475d3f56eef5629c764d793e1ca938d8a2be73d2a890"}', '\xd9095f0d4778941d450ee2700abda2c65946712d5d687c693f98097f0b875083', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":"18","date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x0e55fc88b3910ba8a49656dea290a3a318cd78900d13f5a16318006749c04b26', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M6X639VJG89CPRYH"}', '\x6d8ba2529fbdc96ee974832d93d3d728313db30f31ecae7ce04840895f22300e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_V9F9RWC3KAA0T4KN506AT1PK14","sv":1,"table":"t1"}', '\x5c4947ec83e713981e6a059e2dc86e140c996def9f58922a75700139433a74e3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_HV3CDKYRKJNQG1DG","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x7ba0a9dc6959f9d10eed9790df85fdaffa8f58e037bf345eba32555cc433307a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.285Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x8b1f056b2fd9c43b2e9f4b2e12e98e824c51aab625721068d189c4e737ca0711', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_7C69VH7K46RR16WX36PMW3QBPT","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\x00e2304e38f57255e591ccf3142a035f9052a7a290b9322586f0ba894f79eaea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"416ae9b0738cb785998bee4c1b182a1894c4e00604fdf8ff724482e794724343"}', '\x9519e0281207340f9aa6a136884e28e6ec84e68e88fd0ac53657d68f999145ec', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_CX7G945MKD8CN124"}', '\x0f935a719637eb02e6c30c618b482940c6e622fdac65a8f02988db56ef5c4361', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_7C69VH7K46RR16WX36PMW3QBPT","sv":1,"table":"t1"}', '\x7e1b93f8c12b41c63cf4d0798ebe52939d9ebe135ef997fe37ad26b42fa1011e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_B7R4WX6F9MC7R1CX","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x25a6c247748c270e4f2b7d38c68be2a2c96813bcbffbf7981a2be2dafa9784b2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.309Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xc065a141da50ba881adcf12215e2b4438f2fe6606eb0da2b170c31f4627e040b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_V9F9RWC3KAA0T4KN506AT1PK14","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\xaef37235841058b17275e3604c817fb5b555f983909dad6d733d62ac0cd0f168', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"4b06e63ac0d7c1f9799da70560e984a1a80db5e81a91fc422b89be50f4b9c7fb"}', '\xf5db497eccfe26f20cfa02839dd1956ade77572565f3c2ae3973e1f6568d8e01', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_V9F9RWC3KAA0T4KN506AT1PK14","table":"household.expenses","ver":"v17.0"}', '\x8ed8674743864f63c79d366331e1e3db1102ffc0c33002c784164d12c1240bc5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_S734Q3AZSHZMF5D9"}', '\xeead635719e29f883efff0ed3a0dddff888de7b1db2b195b399f834a213963b7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_V9F9RWC3KAA0T4KN506AT1PK14","sv":1,"table":"t1"}', '\x34a5a847ca751b9a2c1088e78284f847b9f4c85a71ad07f159a639eef2b0340f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_HV3CDKYRKJNQG1DG","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x2f0e8fe0bc6358fe2ba3792149c1850dbdfa19e63f4406d2272afaa219a9d6af', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.328Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x71a08c51593e067f8e72f9932b18d05e65f1745bbd9369adead37d047b9fd123', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_0F4MT8GER7AC30N8H2JXG73T8J","table":"t1"}', '\x420bf48e081637722862525f1d169f2d06f7988bd78fdc5dafa0ae6bc4e99cd7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"ce65f63401ed537c397e25a35baf6589a2cc6efa310e43f870726ce7919a8f20"}', '\x47883b6c8055824116a753b911c036e751f82a723da8bf7130bf51c7c5f0b017', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":"9","date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x009ccdda3b9466c35783de235fa438df7d5c6832043c7a5279f8ca7acca1aa9e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HG18GY82TXE2D71T"}', '\x85bf22eb236bca8d6574f16e01b81c7bdce01651e5b634c32f8d48e77be55de5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_0F4MT8GER7AC30N8H2JXG73T8J","sv":1,"table":"t1"}', '\xb23659997ba2fc353a8adb058935be2464b3a149b11377ce6070fb532fcbe24f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_5EVDW0XGRD0DMT8A","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xf65de513f580c842d207277fabacd1d7b21448776a6ed6ad0a7533f3416f8084', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.343Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xaba64fc05e2c51ec1a1634af76ab8581d2b8b1d619e49215a84696a0b0f99e18', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_0F4MT8GER7AC30N8H2JXG73T8J","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\xcaf567ebf5b2b0e0c6476ec12f86b042a56b1a8fae755ca4fc8c8462efc26c54', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"eb13ac61ea491c1cc44d42e5e17651cc15ffddf00052a1678f185ae3ad1b736f"}', '\xc5594ab0b5eef64be90fdb7e8fe12880c8d3845491c949c523e5946989b7bc4e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_0F4MT8GER7AC30N8H2JXG73T8J","table":"household.expenses","ver":"v29.0"}', '\xc870f6dc7a719e95b3d21152dcddc20897627e812a30bb1bceeb4beacbbbc3fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4R11XBY122RDC58C"}', '\x5cb1b61ef1f039addd9a309838d44d267108a220b4a9db29fcac65f4a188725b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_0F4MT8GER7AC30N8H2JXG73T8J","sv":1,"table":"t1"}', '\x4e167f16348c228b4a1daf78dcd9132ab90b8261bd187cb0248facbb449c768a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_5EVDW0XGRD0DMT8A","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x0db94a64a1768b423c4e6049078acbac1f77f09e9c189f019d01cd61a14fe8a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.358Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xbb72c30d3c8bce1e9dc1e64a012219313308aa9f71f1f72d93e78fab65f80d65', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_0F4MT8GER7AC30N8H2JXG73T8J","table":"t1"}', '\x863c44ebb21c66fbc73d25c3b45811e15175082cc170f09a4b0e3a6dd62aaa08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"6286607d1c3159e5a66b040d6537b784e743b7340e4544f52cb57e91b74ce26d"}', '\x3ca938c6d8f3b88175647cc74642a1f3e4730717e37bc2c1bff77a529b482ab6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_0F4MT8GER7AC30N8H2JXG73T8J","table":"household.expenses"}', '\x12fc1d4fee154949cf9a146de19ce20852d632f558e94b14ea575bb26defcf6e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0YYS70KCASNQZJ25"}', '\xa4a6549624b099179657f724bd6fc9eeb5f9bb9e40cb6d95d9d73dac77e637bd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_0F4MT8GER7AC30N8H2JXG73T8J","sv":1,"table":"t1"}', '\x4e167f16348c228b4a1daf78dcd9132ab90b8261bd187cb0248facbb449c768a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_5EVDW0XGRD0DMT8A","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xd1658c08a6c96d5d37daff117b8b56d2a0566955b3c2b7b1270e9808f2b52fd3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.376Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x5908adcb6fe03210ba96e6ee861e19062a7473d74be6d4ebb54bb0568aa7daa6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\x93fdd67ed34f8140d23d08eb1228c35c4b74068875965d7e593afd073119da1c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"76fea5227233efb0e5ae9875a141fe5152bba0d1a5bab2adc26a4407552823d3"}', '\x48999efe827dafd7f82cc2f6b7849e1a16ad5ce7fdaf885007f58952983a2ee5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","set":{"amount":"32"},"table":"household.expenses","ver":"v13.0"}', '\xa5d6f8fc3967ee9db336f8b0af6510eebdd9d4b65bb923fab9c2e5a70b04fcb6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M74JJQZKKWWDDT2G"}', '\xba2127bb5d55023f8260cb220819638ecf9535796810d2ad68c0e7fe1d864912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","sv":1,"table":"t1"}', '\xd9418e4b8415b7b6c29089de47c2c452d9851e7790f7c7c897fdbb4f0387757a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_B7R4WX6F9MC7R1CX","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x28bfa8c4aefe41be7af13d12ff054f5380ab3bf8c86cc353dfa4d119501b0f5b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.393Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x2a2d88436cfc3e7086e423509c353a4d68335368b7bbbecf46e53db1958d7621', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\xcb297612d438448f7e39772eaeb887b61b536422decd7838e4e590941fefa9a5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"1754b43fbe069740f06df967a9cabc4837f2af3b9bff0224f4ba4617047a8c28"}', '\x961e485d64d9b4ecc807f8b7117141a7cfaeaeb5adb113898d2ba295107518e3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","set":{"amount":"35"},"table":"household.expenses","ver":"v13.0"}', '\x17bb9ff0a6866b9820448ba8633b5f7dd37e736e72620f04402f20b3b0cb48ab', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_FGFZ0NTNKKAA4X10"}', '\x7aad981186df4d7809bebe6845a6e5fc75c383fadaebe03ec6d41e9058f09db9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","sv":1,"table":"t1"}', '\xd9418e4b8415b7b6c29089de47c2c452d9851e7790f7c7c897fdbb4f0387757a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_ZWR76TQ74CRQ51YH","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_DT17MKYCV9ZWY7FSCKXR7KFYP1","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x95f9fcd43a9bf9a75b40790da2747d5d5328cd39b4124cd42df35aadbeb58db5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.423Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x97b032bf6939853ec4ee4df2cd318b54cf617a5423b2a6f4e4f34e6d9c208e52', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_7C69VH7K46RR16WX36PMW3QBPT","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\xda7c6ca9df55504f59861f9a07d11af7efb3d1c4ac19265097416a859b991dfb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_7C69VH7K46RR16WX36PMW3QBPT"', '\x70e7de0f9416b59e54cf8cf9927054f55d3f92feed20fe19f1d8ca0f3e79a17f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_D8X7DVKEJ84WKYGWW80A5JR2Q8","table":"t4"}', '\xcc3c47f054d5101b668caa4d5e566d284c9f6b28cc838f8c52e58e85f87465a0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"2bb4b9138d21de2903b5bae821f2b7f1a7b890504662eed88044e66ed1b90baf"}', '\x44a4607cde1881c5a1ca0a793a158f68488a5d2fa52522fcbe7cff4175bfec6b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_7C69VH7K46RR16WX36PMW3QBPT","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_7C69VH7K46RR16WX36PMW3QBPT","note":"half of lunch"},"table":"household.refunds"}', '\x826e14dde707af743cd41509279f77e801318cd16cf8571e57d2a2e760b0dc0e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0DM1G2BZYPGKTTYP"}', '\x9fe70e23406fca6462bfcd915267fa338249ecfaaef4da4d099551a56b12f3d2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_7C69VH7K46RR16WX36PMW3QBPT"}', '\x34b87a006f7021c17d0dc243727ae187d324c428a2201f72a138cfccf2874dc4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_D8X7DVKEJ84WKYGWW80A5JR2Q8","sv":1,"table":"t4"}', '\xec95cbec539f3d30da612ec3a38e773c1e2934ddfd489d2f08b7e471dbb5d0c7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.439Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x2a5315e805ac9969905d41ccb0b6384f460c30adb3395eb23edb3fb1d171ac92', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_8YHW14PX5Z607NWRAZV7C8JMNN","intent":"update","table":"t2"}', '\xb6af8dd77e6757e0981cb0c13f8c451c617ad7dfffe536bc1cd832a0f422214c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"8d9eb6996336212c630b51bc0245be7237bb98eb4ec9d1c3c23feec393ccfca1"}', '\xa9b65021f734ffc42b1e817ae0bea34d3f7dde35064b14d48fa5503304edbf2e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"5000"},"table":"household.budgets","valid_from":"2026-10-01"}', '\x27b8ce9518219104e26a362b10a1431843d94fda9f6690df7acd07573eefc1b4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WHYZEN0NMCMDF8H0"}', '\x396985e9824782fdce5f60d0ad0331f61db15af13d54da47f999a13ea3e211aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_8YHW14PX5Z607NWRAZV7C8JMNN","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\xb8c2780ec08f15a063e7848b281d5006340aee7944dbce3a74754d1f73c23fde', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.458Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x599e8d12599a733e5164e04ff27633f8a0ef221152a3080bb62e9af69cc4fe6c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_8YHW14PX5Z607NWRAZV7C8JMNN","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\x3499a2d6b045bdbb84ca518397709cb899ebe5f6b6b88b5db5a1ad293a43603b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"7d805c21f44df88f017515d53f6c364e59f8c2add776365fa9cb5ba1308df9fa"}', '\x42aaf696ebe8d00c9d2ec641ad7522e7637dc927e150392a1f7cda1e6df60454', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4000"},"table":"household.budgets","valid_from":"2026-11-10"}', '\x8a9ee4c14f115f389c182df3645cc40bb2619d965665ad7acefaca62571f35cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_JJH938HW9M924PZ1"}', '\xebe2e6aafdf713ab1f5dc5d6849b7bb00bc503c62d23d3f19c8ac9554e880e18', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_8YHW14PX5Z607NWRAZV7C8JMNN","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x6fdc2e7e6895569a3ea5255ba6fdf2e1f593acca5bfa8213d90a72599f00b6d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.479Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x00839b5a10c4c744e292e58e396bcfebb3df090afc2a76bf9441fcbee1725a58', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_8YHW14PX5Z607NWRAZV7C8JMNN","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\xe7b9c592d941183e5e4c14a5aded9132435a33afcf85b6148bfb5fb56e6912b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"689c5a1432c8b77dc0e7762367c65e6381a905953079b7dab3e442b993e2e533"}', '\xb03d5f43e9d69b62036d4709ce90c8d1b2ced3d39d6cecdfea2cf96f2ed3e4fa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4500"},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xad2957d683a9a99425c5260bc7e99c5e94f8967cf5362ab71120c15b1748e8a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_6KTB75M9FFZDXZBK"}', '\xc77135c6e52061c528ad7c2a62ad23e28ae804304908ef25d8f863e710874a7b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_8YHW14PX5Z607NWRAZV7C8JMNN","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x6fdc2e7e6895569a3ea5255ba6fdf2e1f593acca5bfa8213d90a72599f00b6d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\xa0171b6690f146e0789bac541c3aa3c2bcea963db2fd4a5f05318b36afadc0f4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_8YHW14PX5Z607NWRAZV7C8JMNN","item":"pi_8QT4F3SQ6VHMCRPV","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\x01295996aa4c7cf10501187ba3d78907774d5cbfee9cef7ffc67aff616c76f0a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.504Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xaa9d8ac42b47b0f5f2e1c14ee30b081217abb54f144b0dfd090c9d80eb6323e4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_2EGZ23BXY4T5C85FTVD2Y8AEZ7","table":"t3"}', '\x88b3f83d928ab69bd6404a791e32d3aa502ea22840180970625894cfca516a78', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_Y5C2JZ3X2X0VE6RRNJN10D1732","table":"t3"}', '\x3cd184e092720914a0a07df87a4107e4901117c9c2e11ff05922d3523e0f0583', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"10"},"table":"household.rides"}', '\x679f1bb2494de733d43b0d2e83fc2e0fc3f7a6786dccd70c6a68dc520357b3f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_KFB40EFHF67NR5J3"}', '\x6b5148228a6759c878d13719c7a8500c32e8ae1ca6b2ec454c6c69981c3a7e5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":"21"},"table":"household.rides"}', '\xdb171c4ca4c25003f0bf53ede2a728288bfd70bd0e8efe03d1f569d27462a773', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_DMN9TN5Z311GNXKH"}', '\x04f252b71456455a4e28488aa455f3b800186496de924669a97a46a2faeae72c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_2EGZ23BXY4T5C85FTVD2Y8AEZ7","sv":1,"table":"t3"}', '\x6e806a59ef477fdcdd2a70c879c98abcd78068d251af2df7d506e02bbed6d958', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_Y5C2JZ3X2X0VE6RRNJN10D1732","sv":1,"table":"t3"}', '\x11a04021579e43f9cd74afb9752b95381d100cc35dcecad4979ead853dc62252', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.520Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x1e8543e7a256f11a779bfa88363778cac7869ee647efc482a9abca662202b8fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_2EGZ23BXY4T5C85FTVD2Y8AEZ7","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\x78e70490df101a8459c23d91498c9ad7a79726cccb8bdf2d8610258977bba6aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"12"},"table":"household.rides"}', '\x78d2e9e44aecdf97b45b5d9dcaacaed0ecfdf6d1d34e22443d9c7809a572570b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_3784JG2468BZ45K9"}', '\xcc079879d2b74d959c1dd47ab053813e04a48c4888b2398bba19bde87d4513e0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_2EGZ23BXY4T5C85FTVD2Y8AEZ7","sv":1,"table":"t3"}', '\x7398ac07810fb8cc112eca817facd32df7f0a8a79bf7026ccfd24f73d2fcc1d4', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:58.745Z","node_id":"n_0RQW7FEVM7F0BTFNZEKZ021SVR","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\x4f186e113498511a8362da6dba9de4a89aba6adef519af26d10629aba1a0afb2', NULL, 'tenant.genesis', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:58.745Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:59.144Z","prev_hash":"4f186e113498511a8362da6dba9de4a89aba6adef519af26d10629aba1a0afb2","seq":2,"slot":"sl_3PXFR1WYSPKHED35","type":"schema.draft_submitted","v":1}', '\x3c59b267812cfdda04f3230ba9897a8b7bacf3cbbda210bd5e7495a4914668cb', NULL, 'schema.draft_submitted', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:59.144Z', 2, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:59.144Z","op":2,"prev_hash":"3c59b267812cfdda04f3230ba9897a8b7bacf3cbbda210bd5e7495a4914668cb","seq":3,"slot":"sl_3PXFR1WYSPKHED35","type":"schema.compiled","v":1}', '\x98e702469da2b17eb0776ed23ae0f3c9430be3ad447cd02ef71cb4c0d1925ea5', NULL, 'schema.compiled', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:59.144Z', 2, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:59.144Z","op":2,"prev_hash":"98e702469da2b17eb0776ed23ae0f3c9430be3ad447cd02ef71cb4c0d1925ea5","seq":4,"slot":"sl_3PXFR1WYSPKHED35","type":"schema.confirmed","v":1}', '\x5726b51eb9967280c33e85411eb560aca590041c8be0d497dc4b12684f1a77ea', NULL, 'schema.confirmed', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:59.144Z', 2, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:59.144Z","op":2,"prev_hash":"5726b51eb9967280c33e85411eb560aca590041c8be0d497dc4b12684f1a77ea","seq":5,"slot":"sl_3PXFR1WYSPKHED35","type":"slot.policy_set","v":1}', '\xa5d8b656b7bb0f762431b2a448561235fd115232128767748f7d3da1d642aeb0', NULL, 'slot.policy_set', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:59.144Z', 2, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:59.144Z","op":2,"prev_hash":"a5d8b656b7bb0f762431b2a448561235fd115232128767748f7d3da1d642aeb0","seq":6,"slot":"sl_3PXFR1WYSPKHED35","type":"schema.switched","v":1}', '\xefc40bd3892fd9b120b5e7a54d59b72ae8eec0ef47de765f9f9dd026d9fcdc87', NULL, 'schema.switched', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:59.144Z', 2, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:59.196Z","prev_hash":"efc40bd3892fd9b120b5e7a54d59b72ae8eec0ef47de765f9f9dd026d9fcdc87","seq":7,"type":"principal.registered","v":1}', '\xb5910930bf4c6eb94f8a2b18a9c5b65896f4ed637fb30a6e6c8b6f0c0e1265ee', NULL, 'principal.registered', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:59.196Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_6BJ9PKWX71NBSG8ZJ43X4C6N4G","at":"2026-12-25T09:13:59.202Z","prev_hash":"b5910930bf4c6eb94f8a2b18a9c5b65896f4ed637fb30a6e6c8b6f0c0e1265ee","seq":8,"type":"principal.registered","v":1}', '\x0350927ce17e1e8b61a1b0b5232e53a58984a1b4e2222619fe6c3cfa2efca498', NULL, 'principal.registered', 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', '2026-12-25T09:13:59.202Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.207Z","prev_hash":"0350927ce17e1e8b61a1b0b5232e53a58984a1b4e2222619fe6c3cfa2efca498","seq":9,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x64bd6af917da66224d98e638a8476a0099cfbcd399a8d840ebc928c0ae3522f7', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.207Z', 9, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.207Z","op":9,"prev_hash":"64bd6af917da66224d98e638a8476a0099cfbcd399a8d840ebc928c0ae3522f7","seq":10,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x771e5663acbaebb3642a03cfc2914d5e0d8af9320bbeb569289e5b1034782353', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.207Z', 9, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.207Z","op":9,"prev_hash":"771e5663acbaebb3642a03cfc2914d5e0d8af9320bbeb569289e5b1034782353","seq":11,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x7fafeff0c50bd246a5007225a35208785c5911f8999da041bdedcfe76f55ea05', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.207Z', 9, 'sl_3PXFR1WYSPKHED35', 't1', 'r_7C69VH7K46RR16WX36PMW3QBPT', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.207Z","op":9,"prev_hash":"7fafeff0c50bd246a5007225a35208785c5911f8999da041bdedcfe76f55ea05","seq":12,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\xfd1fa147274cb878e1d8101e4ecf9c5efb2fe84babb4d81aca7547189cadf1ae', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.207Z', 9, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.245Z","prev_hash":"fd1fa147274cb878e1d8101e4ecf9c5efb2fe84babb4d81aca7547189cadf1ae","seq":13,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x7f0cc735807de7bbbd48a89d8421f9e10e26f720697e2361565c95a8dfa7239c', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.245Z', 13, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.245Z","op":13,"prev_hash":"7f0cc735807de7bbbd48a89d8421f9e10e26f720697e2361565c95a8dfa7239c","seq":14,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xf7caf7b889c056f9b85440a7d8aa22187fca4d65d747809bfa55ac2ac70f2a0c', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.245Z', 13, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.245Z","op":13,"prev_hash":"f7caf7b889c056f9b85440a7d8aa22187fca4d65d747809bfa55ac2ac70f2a0c","seq":15,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x29c5313612a2c9fa0ba3c9d4449f830709c64deab8acc1e7585c199d4520ab5e', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.245Z', 13, 'sl_3PXFR1WYSPKHED35', 't1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.245Z","op":13,"prev_hash":"29c5313612a2c9fa0ba3c9d4449f830709c64deab8acc1e7585c199d4520ab5e","seq":16,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\xb56665d65bf84d97028af0cc7575eedbc50b82263f65ea6f3bbc3046747d5c0c', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.245Z', 13, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.267Z","prev_hash":"b56665d65bf84d97028af0cc7575eedbc50b82263f65ea6f3bbc3046747d5c0c","seq":17,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\xc46eace4b3f7212680f2807d2e67e170153c6b5e40b951dd0e83b7a7a54d248e', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.267Z', 17, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.267Z","op":17,"prev_hash":"c46eace4b3f7212680f2807d2e67e170153c6b5e40b951dd0e83b7a7a54d248e","seq":18,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xad0ab9109dc6f8b3b87ab4e5545b6b80c019655154cca1cfad93b850816775ed', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.267Z', 17, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.267Z","op":17,"prev_hash":"ad0ab9109dc6f8b3b87ab4e5545b6b80c019655154cca1cfad93b850816775ed","seq":19,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\xb7f0704be4017c759c5dbe9f333ad827fa3d2568d772934b6967a8cbfc7ec7c5', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.267Z', 17, 'sl_3PXFR1WYSPKHED35', 't1', 'r_V9F9RWC3KAA0T4KN506AT1PK14', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.267Z","op":17,"prev_hash":"b7f0704be4017c759c5dbe9f333ad827fa3d2568d772934b6967a8cbfc7ec7c5","seq":20,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\x067ec7b1b145df6f8a34d8fbc6c92c2c1cf51fab4245953037eb240387216a52', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.267Z', 17, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.285Z","prev_hash":"067ec7b1b145df6f8a34d8fbc6c92c2c1cf51fab4245953037eb240387216a52","seq":21,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x4c4a511f82a95247abcb0da869fef4439596ca203650ca4c747bd6a578254c14', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.285Z', 21, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.285Z","op":21,"prev_hash":"4c4a511f82a95247abcb0da869fef4439596ca203650ca4c747bd6a578254c14","seq":22,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xed3f37087e557a24961a57407575f5d199b4eedddfa0df3325bd4df3cbeb7aa1', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.285Z', 21, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.285Z","op":21,"prev_hash":"ed3f37087e557a24961a57407575f5d199b4eedddfa0df3325bd4df3cbeb7aa1","seq":23,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x050e83825ec5cdd8699d349a9571adc17f82866f6fe17ee7c222acac81c163fa', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.285Z', 21, 'sl_3PXFR1WYSPKHED35', 't1', 'r_7C69VH7K46RR16WX36PMW3QBPT', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.285Z","op":21,"prev_hash":"050e83825ec5cdd8699d349a9571adc17f82866f6fe17ee7c222acac81c163fa","seq":24,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\x03a9c6821cc5a3447d9893f51b481a100e0ea65342de9da068f16c9f28cefa2d', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.285Z', 21, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.309Z","prev_hash":"03a9c6821cc5a3447d9893f51b481a100e0ea65342de9da068f16c9f28cefa2d","seq":25,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x1965f292a1e43357af4e6fddbb03419ef58d56945438adaaf747370a93cdae92', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.309Z', 25, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.309Z","op":25,"prev_hash":"1965f292a1e43357af4e6fddbb03419ef58d56945438adaaf747370a93cdae92","seq":26,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x1fec82d0f1ac2d24ddbfb66525aa681b09e436ca3e04d90dba4992cf31c81fbd', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.309Z', 25, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.309Z","op":25,"prev_hash":"1fec82d0f1ac2d24ddbfb66525aa681b09e436ca3e04d90dba4992cf31c81fbd","seq":27,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x6bbee3b83bbe68f2b8c45ffb530c39fea17a357942a0b51c4a845c3d36c39511', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.309Z', 25, 'sl_3PXFR1WYSPKHED35', 't1', 'r_V9F9RWC3KAA0T4KN506AT1PK14', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.309Z","op":25,"prev_hash":"6bbee3b83bbe68f2b8c45ffb530c39fea17a357942a0b51c4a845c3d36c39511","seq":28,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\xd1ff9c683865151f860303cba3f6f1850677a29ed83488b3cb3433dc3baafff3', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.309Z', 25, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.328Z","prev_hash":"d1ff9c683865151f860303cba3f6f1850677a29ed83488b3cb3433dc3baafff3","seq":29,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x77617203e0926cafc7dbfecc2a8e46b8a958821571c552dfd417fa90f94219e0', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.328Z', 29, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.328Z","op":29,"prev_hash":"77617203e0926cafc7dbfecc2a8e46b8a958821571c552dfd417fa90f94219e0","seq":30,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xd755d637db45b207a5c33b80b481612c389e17f34c4b02ad95d6c21595dec66e', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.328Z', 29, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.328Z","op":29,"prev_hash":"d755d637db45b207a5c33b80b481612c389e17f34c4b02ad95d6c21595dec66e","seq":31,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x75b9f25989106694c38a6e42a38e499c45386bbd69534a1584b84050fdc058ad', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.328Z', 29, 'sl_3PXFR1WYSPKHED35', 't1', 'r_0F4MT8GER7AC30N8H2JXG73T8J', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.328Z","op":29,"prev_hash":"75b9f25989106694c38a6e42a38e499c45386bbd69534a1584b84050fdc058ad","seq":32,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\x112b96897822796339d2324c41fb36091e7346a395f374de200b9e8a60694be0', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.328Z', 29, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.343Z","prev_hash":"112b96897822796339d2324c41fb36091e7346a395f374de200b9e8a60694be0","seq":33,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x0b39403ee89ee4922b8bdcf1df24b624d74ef6e29ed76d0c86699df7668bfc12', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.343Z', 33, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.343Z","op":33,"prev_hash":"0b39403ee89ee4922b8bdcf1df24b624d74ef6e29ed76d0c86699df7668bfc12","seq":34,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x2f735d64045bacc917daf8de172dc5a7dd7e7258e0d46cc7fd782839b55b24b3', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.343Z', 33, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.343Z","op":33,"prev_hash":"2f735d64045bacc917daf8de172dc5a7dd7e7258e0d46cc7fd782839b55b24b3","seq":35,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x393e369b21fbb6c20c31f6c0de2be1a2e269581217aed14f3fbba180f55015b0', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.343Z', 33, 'sl_3PXFR1WYSPKHED35', 't1', 'r_0F4MT8GER7AC30N8H2JXG73T8J', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.343Z","op":33,"prev_hash":"393e369b21fbb6c20c31f6c0de2be1a2e269581217aed14f3fbba180f55015b0","seq":36,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\xab5320a7939a64dc5068c002d2d218d4676027b3b70e52632327da1dad0385fa', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.343Z', 33, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.358Z","prev_hash":"ab5320a7939a64dc5068c002d2d218d4676027b3b70e52632327da1dad0385fa","seq":37,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x1e68c62a1e989c949c5e015589426a9224de4039af1035fda94b124136a17a1c', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.358Z', 37, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.358Z","op":37,"prev_hash":"1e68c62a1e989c949c5e015589426a9224de4039af1035fda94b124136a17a1c","seq":38,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x2b1bac2056dcfbb6c1bdefecfda8601c35eca3434b21a6a4f0530a7d4541cb69', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.358Z', 37, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.358Z","op":37,"prev_hash":"2b1bac2056dcfbb6c1bdefecfda8601c35eca3434b21a6a4f0530a7d4541cb69","seq":39,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x25d7ef04c8c44a3a698c8c4280f5e9a67a0f8a1fcf6961753b76350b22ccd226', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.358Z', 37, 'sl_3PXFR1WYSPKHED35', 't1', 'r_0F4MT8GER7AC30N8H2JXG73T8J', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.358Z","op":37,"prev_hash":"25d7ef04c8c44a3a698c8c4280f5e9a67a0f8a1fcf6961753b76350b22ccd226","seq":40,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\x793001b26f0208cba6c89d0349135ec73e212f24b5e99f94f2f375dddff5d5c4', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.358Z', 37, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.376Z","prev_hash":"793001b26f0208cba6c89d0349135ec73e212f24b5e99f94f2f375dddff5d5c4","seq":41,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x6084ca6a6774cd51a1883149a62008de5250be95748c597f0a85c8ddb2f694fe', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.376Z', 41, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.376Z","op":41,"prev_hash":"6084ca6a6774cd51a1883149a62008de5250be95748c597f0a85c8ddb2f694fe","seq":42,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x01d1c463a1b80acc5770e2d9c5b66d4496e80f9b2b5e5019a700e95c3b4c8282', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.376Z', 41, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.376Z","op":41,"prev_hash":"01d1c463a1b80acc5770e2d9c5b66d4496e80f9b2b5e5019a700e95c3b4c8282","seq":43,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\xdc91d12c68d749ffbf93d3c081d53ddfe1a1008b158ef91023b6b4df46504ec5', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.376Z', 41, 'sl_3PXFR1WYSPKHED35', 't1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.376Z","op":41,"prev_hash":"dc91d12c68d749ffbf93d3c081d53ddfe1a1008b158ef91023b6b4df46504ec5","seq":44,"slot":"sl_3PXFR1WYSPKHED35","type":"write.derived","v":1}', '\xfe1241abd81e55880620ae321ae0aa320d42090281e9fcf69d8fc84b56ce487e', NULL, 'write.derived', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.376Z', 41, 'sl_3PXFR1WYSPKHED35', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_65E1TEC4P4Z3DT1CPTCR3PQJZV","at":"2026-12-25T09:13:59.393Z","prev_hash":"fe1241abd81e55880620ae321ae0aa320d42090281e9fcf69d8fc84b56ce487e","seq":45,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\xe68929a2f6652734014d68ca10a98e32ea10f588746e9e052f2e672ad93c056f', NULL, 'write.head', 'ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', '2026-12-25T09:13:59.393Z', 45, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_65E1TEC4P4Z3DT1CPTCR3PQJZV","at":"2026-12-25T09:13:59.393Z","op":45,"prev_hash":"e68929a2f6652734014d68ca10a98e32ea10f588746e9e052f2e672ad93c056f","seq":46,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x2854a5ca38cf06d948857056bce1fed097192a2064337432d62cd7743de99b28', NULL, 'source.recorded', 'ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', '2026-12-25T09:13:59.393Z', 45, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_65E1TEC4P4Z3DT1CPTCR3PQJZV","at":"2026-12-25T09:13:59.393Z","op":45,"prev_hash":"2854a5ca38cf06d948857056bce1fed097192a2064337432d62cd7743de99b28","seq":47,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x15ecb6a3ea78892b105ca0a820d67cb98df09cc71585fb2a1e76a3ca62be8fe1', NULL, 'write.base', 'ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', '2026-12-25T09:13:59.393Z', 45, 'sl_3PXFR1WYSPKHED35', 't1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_65E1TEC4P4Z3DT1CPTCR3PQJZV","at":"2026-12-25T09:13:59.393Z","op":45,"prev_hash":"15ecb6a3ea78892b105ca0a820d67cb98df09cc71585fb2a1e76a3ca62be8fe1","seq":48,"slot":"sl_3PXFR1WYSPKHED35","type":"item.created","v":1}', '\xb7a6fc135e7a86022e8daf34c338d3f0888302c28e5b513329f6dc94efef8325', NULL, 'item.created', 'ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', '2026-12-25T09:13:59.393Z', 45, 'sl_3PXFR1WYSPKHED35', 't1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.423Z","prev_hash":"b7a6fc135e7a86022e8daf34c338d3f0888302c28e5b513329f6dc94efef8325","seq":49,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\x9296bd8a37ca59e2725c2f8ad2aac7797b758c4a74f630d17f196cb0df4d7903', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.423Z', 49, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.423Z","op":49,"prev_hash":"9296bd8a37ca59e2725c2f8ad2aac7797b758c4a74f630d17f196cb0df4d7903","seq":50,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xf42d7f77edf1e3de24dc10eaaecad45ce6a0395e8583eea5de7eb006f2839182', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.423Z', 49, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.423Z","op":49,"prev_hash":"f42d7f77edf1e3de24dc10eaaecad45ce6a0395e8583eea5de7eb006f2839182","seq":51,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\xdbde84bf9b71823cb046aa7bfb70ad657ca3a5d215ab5ef3586b69fe0f5b5b1c', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.423Z', 49, 'sl_3PXFR1WYSPKHED35', 't4', 'r_D8X7DVKEJ84WKYGWW80A5JR2Q8', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.439Z","prev_hash":"dbde84bf9b71823cb046aa7bfb70ad657ca3a5d215ab5ef3586b69fe0f5b5b1c","seq":52,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\xe8dc93e6196539a5dccb1bc4116d57c49fd8dade6f44f2ed7d9c47d163d75573', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.439Z', 52, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.439Z","op":52,"prev_hash":"e8dc93e6196539a5dccb1bc4116d57c49fd8dade6f44f2ed7d9c47d163d75573","seq":53,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x9b4285ad91ff99eba31e69633fd98b58697b34bc54ac502330e81aba485688fb', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.439Z', 52, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.439Z","op":52,"prev_hash":"9b4285ad91ff99eba31e69633fd98b58697b34bc54ac502330e81aba485688fb","seq":54,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x5c947bc5219fd504dd2d70c84424efd57b00a683dbae0baf6dc53488d03245fe', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.439Z', 52, 'sl_3PXFR1WYSPKHED35', 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.458Z","prev_hash":"5c947bc5219fd504dd2d70c84424efd57b00a683dbae0baf6dc53488d03245fe","seq":55,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\xea4f43ba1cd3a3b58de610acf07c55eb06a218c91b5bbbf51de26c517e8c2a9f', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.458Z', 55, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.458Z","op":55,"prev_hash":"ea4f43ba1cd3a3b58de610acf07c55eb06a218c91b5bbbf51de26c517e8c2a9f","seq":56,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xd7e0ef757184ec7273fef0def012a7175b37cf8a182fd734b083c388dbdba7f2', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.458Z', 55, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.458Z","op":55,"prev_hash":"d7e0ef757184ec7273fef0def012a7175b37cf8a182fd734b083c388dbdba7f2","seq":57,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x9004be91a75112c0d9cda5d1dfcf502aa68daae29085d83ea68b8a1ceb475322', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.458Z', 55, 'sl_3PXFR1WYSPKHED35', 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.479Z","prev_hash":"9004be91a75112c0d9cda5d1dfcf502aa68daae29085d83ea68b8a1ceb475322","seq":58,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\xa521f0abce3bdf15bee8f59942b8b99395e727927488ab8a294d433ff11f0ebe', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.479Z', 58, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.479Z","op":58,"prev_hash":"a521f0abce3bdf15bee8f59942b8b99395e727927488ab8a294d433ff11f0ebe","seq":59,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x8936551c93a5bc7f80ac943450bc590d9472ab1c5494a0bdfca41654502b21f1', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.479Z', 58, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.479Z","op":58,"prev_hash":"8936551c93a5bc7f80ac943450bc590d9472ab1c5494a0bdfca41654502b21f1","seq":60,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\xde932025a46ad02ae7617cbf5377d0d024c2131e6f8ceed049927dcf1f698f5a', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.479Z', 58, 'sl_3PXFR1WYSPKHED35', 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.479Z","op":58,"prev_hash":"de932025a46ad02ae7617cbf5377d0d024c2131e6f8ceed049927dcf1f698f5a","seq":61,"slot":"sl_3PXFR1WYSPKHED35","type":"item.created","v":1}', '\xb06a8accfaecf5c78419a5ab992a5eb6bdc1c492e65274ec0c30ba0925f9f47e', NULL, 'item.created', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.479Z', 58, 'sl_3PXFR1WYSPKHED35', 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.504Z","prev_hash":"b06a8accfaecf5c78419a5ab992a5eb6bdc1c492e65274ec0c30ba0925f9f47e","seq":62,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\xba4e24d7086f05a0143485b000f3e4a48e885a4e8543d7ecef9670db942b4d2e', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.504Z', 62, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.504Z","op":62,"prev_hash":"ba4e24d7086f05a0143485b000f3e4a48e885a4e8543d7ecef9670db942b4d2e","seq":63,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xaf8e7d3b517b72faeeeaffaf82da0c558a550f9746ee784215517dcf84f28413', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.504Z', 62, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.504Z","op":62,"prev_hash":"af8e7d3b517b72faeeeaffaf82da0c558a550f9746ee784215517dcf84f28413","seq":64,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\xb056c381dc6c674bd60dcf876096edafcac1958348bd4fb657308d9a5f3a7330', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.504Z', 62, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.504Z","op":62,"prev_hash":"b056c381dc6c674bd60dcf876096edafcac1958348bd4fb657308d9a5f3a7330","seq":65,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\xa6d3fc1f09534562bf02856e8bf7659d4d67627436ffdd03943301005b45ea80', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.504Z', 62, 'sl_3PXFR1WYSPKHED35', 't3', 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.504Z","op":62,"prev_hash":"a6d3fc1f09534562bf02856e8bf7659d4d67627436ffdd03943301005b45ea80","seq":66,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x3cac59a39dbd76811633bd38e144c958800f83ea9612de698d80f6fbfdaedf5e', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.504Z', 62, 'sl_3PXFR1WYSPKHED35', 't3', 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.520Z","prev_hash":"3cac59a39dbd76811633bd38e144c958800f83ea9612de698d80f6fbfdaedf5e","seq":67,"slot":"sl_3PXFR1WYSPKHED35","type":"write.head","v":1}', '\xe0294b9a95b3e7c561ad8b6186482efaa479d6494c5dcc0e76a0a8793c755b90', NULL, 'write.head', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.520Z', 67, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.520Z","op":67,"prev_hash":"e0294b9a95b3e7c561ad8b6186482efaa479d6494c5dcc0e76a0a8793c755b90","seq":68,"slot":"sl_3PXFR1WYSPKHED35","type":"source.recorded","v":1}', '\x3f78c901c3e2b11206a075e7e54cc3c26f84765b1353ea1249834f4a306899db', NULL, 'source.recorded', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.520Z', 67, 'sl_3PXFR1WYSPKHED35', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_KH277EB5XFA1Z4WVP222N5Q68R","at":"2026-12-25T09:13:59.520Z","op":67,"prev_hash":"3f78c901c3e2b11206a075e7e54cc3c26f84765b1353ea1249834f4a306899db","seq":69,"slot":"sl_3PXFR1WYSPKHED35","type":"write.base","v":1}', '\x78eef3d86164cf472a55a5d795cc9f969d50ccfb502600e387b5f1d4d9a634dc', NULL, 'write.base', 'ci_KH277EB5XFA1Z4WVP222N5Q68R', '2026-12-25T09:13:59.520Z', 67, 'sl_3PXFR1WYSPKHED35', 't3', 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '8');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_4JGP3QD1Q5AY077NGFMAKYFB75');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_B7R4WX6F9MC7R1CX', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_HV3CDKYRKJNQG1DG', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_5EVDW0XGRD0DMT8A', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_ZWR76TQ74CRQ51YH', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_ZWR76TQ74CRQ51YH', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_ZWR76TQ74CRQ51YH', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_ZWR76TQ74CRQ51YH', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_8QT4F3SQ6VHMCRPV', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_8QT4F3SQ6VHMCRPV', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_8QT4F3SQ6VHMCRPV', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_8QT4F3SQ6VHMCRPV', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_8QT4F3SQ6VHMCRPV', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_8QT4F3SQ6VHMCRPV', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_ZWR76TQ74CRQ51YH', 'conflict', 'sl_3PXFR1WYSPKHED35', 't1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_8QT4F3SQ6VHMCRPV', 'awaiting_confirmation', 'sl_3PXFR1WYSPKHED35', 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 'open', NULL, 58, false);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 't1', 'r_7C69VH7K46RR16WX36PMW3QBPT', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_KH277EB5XFA1Z4WVP222N5Q68R');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_7C69VH7K46RR16WX36PMW3QBPT', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_7C69VH7K46RR16WX36PMW3QBPT', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL);
INSERT INTO public.principals VALUES ('ci_KH277EB5XFA1Z4WVP222N5Q68R', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7, NULL);
INSERT INTO public.principals VALUES ('ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8, NULL);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_D38VWPYTF1TC66PZ', 1, 'ci_KH277EB5XFA1Z4WVP222N5Q68R', NULL, '2026-12-25T09:13:59.535Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_TVT18PN2YF571403', 2, 'ci_KH277EB5XFA1Z4WVP222N5Q68R', NULL, '2026-12-25T09:13:59.551Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-25"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_AG40Z4C21E3GFVMJ', 3, 'ci_KH277EB5XFA1Z4WVP222N5Q68R', NULL, '2026-12-25T09:13:59.560Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_Z4K3CC7TBV1PYSJC', 4, 'ci_KH277EB5XFA1Z4WVP222N5Q68R', NULL, '2026-12-25T09:13:59.568Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_34Y105T43NK8J14W', 5, 'ci_KH277EB5XFA1Z4WVP222N5Q68R', NULL, '2026-12-25T09:13:59.576Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_N99EMZZNM16631MB', 6, 'ci_65E1TEC4P4Z3DT1CPTCR3PQJZV', NULL, '2026-12-25T09:13:59.584Z', 67, 'history', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_7C69VH7K46RR16WX36PMW3QBPT"}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_K7AN20NQSNTTDSBY', 7, 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', NULL, '2026-12-25T09:13:59.593Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_T2E0D29DEYMK2N4Z', 8, 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', NULL, '2026-12-25T09:13:59.601Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_FK1VTW42CMVVD3XA', 9, 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', NULL, '2026-12-25T09:13:59.608Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_DKKDXE4WMHPMK8Z5', 10, 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', NULL, '2026-12-25T09:13:59.615Z', 67, 'query', false, false, 'sl_3PXFR1WYSPKHED35', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_EZ1HBBFHDE65MC5G', 11, 'u_6BJ9PKWX71NBSG8ZJ43X4C6N4G', NULL, '2026-12-25T09:13:59.623Z', 67, 'pending', false, false, 'sl_3PXFR1WYSPKHED35', 1, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_D38VWPYTF1TC66PZ', 0, 't1', 'r_0F4MT8GER7AC30N8H2JXG73T8J', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_D38VWPYTF1TC66PZ', 1, 't1', 'r_7C69VH7K46RR16WX36PMW3QBPT', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_D38VWPYTF1TC66PZ', 2, 't1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TVT18PN2YF571403', 0, 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_AG40Z4C21E3GFVMJ', 0, 't3', 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_AG40Z4C21E3GFVMJ', 1, 't3', 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Z4K3CC7TBV1PYSJC', 0, 't4', 'r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_34Y105T43NK8J14W', 0, 't5', 'p_B7R4WX6F9MC7R1CX', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_34Y105T43NK8J14W', 1, 't5', 'p_5EVDW0XGRD0DMT8A', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_N99EMZZNM16631MB', 0, 't1', 'r_7C69VH7K46RR16WX36PMW3QBPT', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_K7AN20NQSNTTDSBY', 0, 't1', 'r_0F4MT8GER7AC30N8H2JXG73T8J', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_K7AN20NQSNTTDSBY', 1, 't1', 'r_7C69VH7K46RR16WX36PMW3QBPT', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_K7AN20NQSNTTDSBY', 2, 't1', 'r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_T2E0D29DEYMK2N4Z', 0, 't3', 'r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_T2E0D29DEYMK2N4Z', 1, 't3', 'r_Y5C2JZ3X2X0VE6RRNJN10D1732', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_FK1VTW42CMVVD3XA', 0, 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DKKDXE4WMHPMK8Z5', 0, 't2', 'e_8YHW14PX5Z607NWRAZV7C8JMNN', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('fda56f3b12109cb30d13ccd1882edeb6890b488d857116edb9a5790e9ae5a554', 2, '2026-12-25T09:13:59.144Z', NULL);
INSERT INTO public.request_keys VALUES ('06d24927dc6deeee1c86870b6c987b93be583e886ee971aff3334546a166e593', 9, '2026-12-25T09:13:59.207Z', NULL);
INSERT INTO public.request_keys VALUES ('4e9b0b9d5ead1d7c1ff1881839513ab41f99ba06c732c6f1c58a4a1b60cecadf', 13, '2026-12-25T09:13:59.245Z', NULL);
INSERT INTO public.request_keys VALUES ('7c0d3be14e179f26bb6c475d3f56eef5629c764d793e1ca938d8a2be73d2a890', 17, '2026-12-25T09:13:59.267Z', NULL);
INSERT INTO public.request_keys VALUES ('416ae9b0738cb785998bee4c1b182a1894c4e00604fdf8ff724482e794724343', 21, '2026-12-25T09:13:59.285Z', NULL);
INSERT INTO public.request_keys VALUES ('4b06e63ac0d7c1f9799da70560e984a1a80db5e81a91fc422b89be50f4b9c7fb', 25, '2026-12-25T09:13:59.309Z', NULL);
INSERT INTO public.request_keys VALUES ('ce65f63401ed537c397e25a35baf6589a2cc6efa310e43f870726ce7919a8f20', 29, '2026-12-25T09:13:59.328Z', NULL);
INSERT INTO public.request_keys VALUES ('eb13ac61ea491c1cc44d42e5e17651cc15ffddf00052a1678f185ae3ad1b736f', 33, '2026-12-25T09:13:59.343Z', NULL);
INSERT INTO public.request_keys VALUES ('6286607d1c3159e5a66b040d6537b784e743b7340e4544f52cb57e91b74ce26d', 37, '2026-12-25T09:13:59.358Z', NULL);
INSERT INTO public.request_keys VALUES ('76fea5227233efb0e5ae9875a141fe5152bba0d1a5bab2adc26a4407552823d3', 41, '2026-12-25T09:13:59.376Z', NULL);
INSERT INTO public.request_keys VALUES ('1754b43fbe069740f06df967a9cabc4837f2af3b9bff0224f4ba4617047a8c28', 45, '2026-12-25T09:13:59.393Z', NULL);
INSERT INTO public.request_keys VALUES ('2bb4b9138d21de2903b5bae821f2b7f1a7b890504662eed88044e66ed1b90baf', 49, '2026-12-25T09:13:59.423Z', NULL);
INSERT INTO public.request_keys VALUES ('8d9eb6996336212c630b51bc0245be7237bb98eb4ec9d1c3c23feec393ccfca1', 52, '2026-12-25T09:13:59.439Z', NULL);
INSERT INTO public.request_keys VALUES ('7d805c21f44df88f017515d53f6c364e59f8c2add776365fa9cb5ba1308df9fa', 55, '2026-12-25T09:13:59.458Z', NULL);
INSERT INTO public.request_keys VALUES ('689c5a1432c8b77dc0e7762367c65e6381a905953079b7dab3e442b993e2e533', 58, '2026-12-25T09:13:59.479Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_7C69VH7K46RR16WX36PMW3QBPT', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_V9F9RWC3KAA0T4KN506AT1PK14', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_0F4MT8GER7AC30N8H2JXG73T8J', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_Y5C2JZ3X2X0VE6RRNJN10D1732', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_3PXFR1WYSPKHED35', 1, 3, 'd_FSYSYWGJXV4J5QA7', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_3PXFR1WYSPKHED35', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_9EYHFG40XB3ESQSN', 'user_message', 'user_stated', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (14, 's_ADHC6X6RQ71KCRJY', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (18, 's_M6X639VJG89CPRYH', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (22, 's_CX7G945MKD8CN124', 'user_message', 'user_stated', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (26, 's_S734Q3AZSHZMF5D9', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (30, 's_HG18GY82TXE2D71T', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (34, 's_4R11XBY122RDC58C', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (38, 's_0YYS70KCASNQZJ25', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (42, 's_M74JJQZKKWWDDT2G', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (46, 's_FGFZ0NTNKKAA4X10', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (50, 's_0DM1G2BZYPGKTTYP', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (53, 's_WHYZEN0NMCMDF8H0', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (56, 's_JJH938HW9M924PZ1', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (59, 's_6KTB75M9FFZDXZBK', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (63, 's_KFB40EFHF67NR5J3', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (64, 's_DMN9TN5Z311GNXKH', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');
INSERT INTO public.sources VALUES (68, 's_3784JG2468BZ45K9', 'api_call', 'agent_inferred', 'sl_3PXFR1WYSPKHED35', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_7C69VH7K46RR16WX36PMW3QBPT', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_V9F9RWC3KAA0T4KN506AT1PK14', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_0F4MT8GER7AC30N8H2JXG73T8J', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_DT17MKYCV9ZWY7FSCKXR7KFYP1', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_7C69VH7K46RR16WX36PMW3QBPT', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7C69VH7K46RR16WX36PMW3QBPT', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_V9F9RWC3KAA0T4KN506AT1PK14', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_V9F9RWC3KAA0T4KN506AT1PK14', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_V9F9RWC3KAA0T4KN506AT1PK14', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_7C69VH7K46RR16WX36PMW3QBPT', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7C69VH7K46RR16WX36PMW3QBPT', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_V9F9RWC3KAA0T4KN506AT1PK14', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0F4MT8GER7AC30N8H2JXG73T8J', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0F4MT8GER7AC30N8H2JXG73T8J', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0F4MT8GER7AC30N8H2JXG73T8J', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_0F4MT8GER7AC30N8H2JXG73T8J', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0F4MT8GER7AC30N8H2JXG73T8J', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DT17MKYCV9ZWY7FSCKXR7KFYP1', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_8YHW14PX5Z607NWRAZV7C8JMNN', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_Y5C2JZ3X2X0VE6RRNJN10D1732', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_Y5C2JZ3X2X0VE6RRNJN10D1732', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_2EGZ23BXY4T5C85FTVD2Y8AEZ7', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_D8X7DVKEJ84WKYGWW80A5JR2Q8', false, 'half of lunch', 'r_7C69VH7K46RR16WX36PMW3QBPT', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_D8X7DVKEJ84WKYGWW80A5JR2Q8', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_7C69VH7K46RR16WX36PMW3QBPT');


--
-- Data for Name: table_activity; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.table_activity VALUES ('t5', 'sl_3PXFR1WYSPKHED35', 41, '2026-12-25T09:13:59.376Z', 'ci_KH277EB5XFA1Z4WVP222N5Q68R');
INSERT INTO public.table_activity VALUES ('t1', 'sl_3PXFR1WYSPKHED35', 45, '2026-12-25T09:13:59.393Z', 'ci_65E1TEC4P4Z3DT1CPTCR3PQJZV');
INSERT INTO public.table_activity VALUES ('t4', 'sl_3PXFR1WYSPKHED35', 49, '2026-12-25T09:13:59.423Z', 'ci_KH277EB5XFA1Z4WVP222N5Q68R');
INSERT INTO public.table_activity VALUES ('t2', 'sl_3PXFR1WYSPKHED35', 58, '2026-12-25T09:13:59.479Z', 'ci_KH277EB5XFA1Z4WVP222N5Q68R');
INSERT INTO public.table_activity VALUES ('t3', 'sl_3PXFR1WYSPKHED35', 67, '2026-12-25T09:13:59.520Z', 'ci_KH277EB5XFA1Z4WVP222N5Q68R');


--
-- Data for Name: task_cursors; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: app_meta; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--

INSERT INTO saveslot_app.app_meta VALUES ('format', '1');


--
-- Data for Name: artifact_requests; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--



--
-- Data for Name: artifact_revisions; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--



--
-- Data for Name: artifacts; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--



--
-- Name: read_log_n_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.read_log_n_seq', 11, true);


--
-- Name: activity_last_seen activity_last_seen_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_last_seen
    ADD CONSTRAINT activity_last_seen_pkey PRIMARY KEY (actor);


--
-- Name: base_sources base_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.base_sources
    ADD CONSTRAINT base_sources_pkey PRIMARY KEY (event_seq, row_id, field_id, k, n);


--
-- Name: block_deps block_deps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.block_deps
    ADD CONSTRAINT block_deps_pkey PRIMARY KEY (seq, path, n);


--
-- Name: catalog catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog
    ADD CONSTRAINT catalog_pkey PRIMARY KEY (table_id, sv);


--
-- Name: counts counts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.counts
    ADD CONSTRAINT counts_pkey PRIMARY KEY (table_id, partition_key);


--
-- Name: d_t5_v1 d_t5_v1_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.d_t5_v1
    ADD CONSTRAINT d_t5_v1_pkey PRIMARY KEY (partition_id);


--
-- Name: deleted_slot_ids deleted_slot_ids_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deleted_slot_ids
    ADD CONSTRAINT deleted_slot_ids_pkey PRIMARY KEY (slot_id);


--
-- Name: deletion_versions deletion_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deletion_versions
    ADD CONSTRAINT deletion_versions_pkey PRIMARY KEY (table_id, row_id, op);


--
-- Name: deletions deletions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deletions
    ADD CONSTRAINT deletions_pkey PRIMARY KEY (id);


--
-- Name: derived_reads derived_reads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.derived_reads
    ADD CONSTRAINT derived_reads_pkey PRIMARY KEY (derived_seq, base_table_id, partition_id);


--
-- Name: entity_keys entity_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_keys
    ADD CONSTRAINT entity_keys_pkey PRIMARY KEY (entity_id);


--
-- Name: erased_stretches erased_stretches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.erased_stretches
    ADD CONSTRAINT erased_stretches_pkey PRIMARY KEY (table_id, row_id, rec_to);


--
-- Name: external_keys external_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_keys
    ADD CONSTRAINT external_keys_pkey PRIMARY KEY (table_id, key_values);


--
-- Name: field_name_usage field_name_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.field_name_usage
    ADD CONSTRAINT field_name_usage_pkey PRIMARY KEY (actor, table_id, field_id);


--
-- Name: flags flags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.flags
    ADD CONSTRAINT flags_pkey PRIMARY KEY (table_id, row_id, flag, item_id);


--
-- Name: last_read last_read_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.last_read
    ADD CONSTRAINT last_read_pkey PRIMARY KEY (actor, task, target, kind);


--
-- Name: log_content log_content_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.log_content
    ADD CONSTRAINT log_content_pkey PRIMARY KEY (seq, path);


--
-- Name: log_events log_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.log_events
    ADD CONSTRAINT log_events_pkey PRIMARY KEY (seq);


--
-- Name: meta meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.meta
    ADD CONSTRAINT meta_pkey PRIMARY KEY (key);


--
-- Name: migrations migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migrations
    ADD CONSTRAINT migrations_pkey PRIMARY KEY (id);


--
-- Name: partitions partitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.partitions
    ADD CONSTRAINT partitions_pkey PRIMARY KEY (derived_table_id, partition_id);


--
-- Name: pending_blocks pending_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_blocks
    ADD CONSTRAINT pending_blocks_pkey PRIMARY KEY (seq, path, deletion_seq);


--
-- Name: pending_entries pending_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_entries
    ADD CONSTRAINT pending_entries_pkey PRIMARY KEY (item_id, n);


--
-- Name: pending_items pending_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_items
    ADD CONSTRAINT pending_items_pkey PRIMARY KEY (id);


--
-- Name: possibly_affected possibly_affected_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.possibly_affected
    ADD CONSTRAINT possibly_affected_pkey PRIMARY KEY (read_id);


--
-- Name: premise_decls premise_decls_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premise_decls
    ADD CONSTRAINT premise_decls_pkey PRIMARY KEY (op, op_index, decl_index);


--
-- Name: premise_edges premise_edges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.premise_edges
    ADD CONSTRAINT premise_edges_pkey PRIMARY KEY (item_event, field_id, k, target);


--
-- Name: principals principals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.principals
    ADD CONSTRAINT principals_pkey PRIMARY KEY (id);


--
-- Name: read_log read_log_n_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.read_log
    ADD CONSTRAINT read_log_n_key UNIQUE (n);


--
-- Name: read_log read_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.read_log
    ADD CONSTRAINT read_log_pkey PRIMARY KEY (read_id);


--
-- Name: read_log_rows read_log_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.read_log_rows
    ADD CONSTRAINT read_log_rows_pkey PRIMARY KEY (read_id, k);


--
-- Name: request_keys request_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_keys
    ADD CONSTRAINT request_keys_pkey PRIMARY KEY (key, op);


--
-- Name: residue_progress residue_progress_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.residue_progress
    ADD CONSTRAINT residue_progress_pkey PRIMARY KEY (id);


--
-- Name: row_origins row_origins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.row_origins
    ADD CONSTRAINT row_origins_pkey PRIMARY KEY (row_id);


--
-- Name: schema_versions schema_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_versions
    ADD CONSTRAINT schema_versions_pkey PRIMARY KEY (slot_id, sv);


--
-- Name: slots slots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.slots
    ADD CONSTRAINT slots_pkey PRIMARY KEY (id);


--
-- Name: sources sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sources
    ADD CONSTRAINT sources_pkey PRIMARY KEY (seq);


--
-- Name: sources sources_source_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sources
    ADD CONSTRAINT sources_source_id_key UNIQUE (source_id);


--
-- Name: t_t1_v1__ver t_t1_v1__ver_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t1_v1__ver
    ADD CONSTRAINT t_t1_v1__ver_pkey PRIMARY KEY (row_id, field_id, rec_from);


--
-- Name: t_t1_v1 t_t1_v1_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t1_v1
    ADD CONSTRAINT t_t1_v1_pkey PRIMARY KEY (row_id);


--
-- Name: t_t2_v1__ver t_t2_v1__ver_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t2_v1__ver
    ADD CONSTRAINT t_t2_v1__ver_pkey PRIMARY KEY (row_id, field_id, valid_from, rec_from);


--
-- Name: t_t2_v1 t_t2_v1_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t2_v1
    ADD CONSTRAINT t_t2_v1_pkey PRIMARY KEY (entity_id, valid_from);


--
-- Name: t_t3_v1__ver t_t3_v1__ver_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t3_v1__ver
    ADD CONSTRAINT t_t3_v1__ver_pkey PRIMARY KEY (row_id, field_id, rec_from);


--
-- Name: t_t3_v1 t_t3_v1_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t3_v1
    ADD CONSTRAINT t_t3_v1_pkey PRIMARY KEY (row_id);


--
-- Name: t_t4_v1__ver t_t4_v1__ver_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t4_v1__ver
    ADD CONSTRAINT t_t4_v1__ver_pkey PRIMARY KEY (row_id, field_id, rec_from);


--
-- Name: t_t4_v1 t_t4_v1_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.t_t4_v1
    ADD CONSTRAINT t_t4_v1_pkey PRIMARY KEY (row_id);


--
-- Name: table_activity table_activity_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.table_activity
    ADD CONSTRAINT table_activity_pkey PRIMARY KEY (table_id);


--
-- Name: task_cursors task_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_cursors
    ADD CONSTRAINT task_cursors_pkey PRIMARY KEY (task);


--
-- Name: app_meta app_meta_pkey; Type: CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.app_meta
    ADD CONSTRAINT app_meta_pkey PRIMARY KEY (key);


--
-- Name: artifact_requests artifact_requests_pkey; Type: CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.artifact_requests
    ADD CONSTRAINT artifact_requests_pkey PRIMARY KEY (caller, request_key);


--
-- Name: artifact_revisions artifact_revisions_pkey; Type: CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.artifact_revisions
    ADD CONSTRAINT artifact_revisions_pkey PRIMARY KEY (artifact_id, rev);


--
-- Name: artifacts artifacts_pkey; Type: CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.artifacts
    ADD CONSTRAINT artifacts_pkey PRIMARY KEY (id);


--
-- Name: base_sources_carried; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX base_sources_carried ON public.base_sources USING btree (carried_event, carried_field, carried_k);


--
-- Name: base_sources_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX base_sources_row ON public.base_sources USING btree (row_id, field_id);


--
-- Name: base_sources_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX base_sources_source ON public.base_sources USING btree (source_seq);


--
-- Name: block_deps_dep; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX block_deps_dep ON public.block_deps USING btree (dep_event, dep_field, dep_k);


--
-- Name: deletions_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deletions_due ON public.deletions USING btree (state, due_at);


--
-- Name: entity_keys_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_keys_recent ON public.entity_keys USING btree (table_id, last_ver DESC, entity_id);


--
-- Name: entity_keys_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_keys_token ON public.entity_keys USING btree (table_id, public.saveslot_text_sha256(key_token));


--
-- Name: erased_stretches_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX erased_stretches_start ON public.erased_stretches USING btree (table_id, row_id, rec_from);


--
-- Name: external_keys_holder; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_keys_holder ON public.external_keys USING btree (holder_row);


--
-- Name: log_events_head_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_actor ON public.log_events USING btree (actor, seq) WHERE (seq = op);


--
-- Name: log_events_head_deletion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_deletion ON public.log_events USING btree (slot, seq) WHERE ((seq = op) AND (type = ANY (ARRAY['deletion.confirmed'::text, 'deletion.cancelled'::text, 'deletion.executed'::text])));


--
-- Name: log_events_head_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_slot ON public.log_events USING btree (slot, seq) WHERE ((seq = op) AND (slot IS NOT NULL));


--
-- Name: log_events_head_unslotted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_unslotted ON public.log_events USING btree (seq) WHERE ((seq = op) AND (slot IS NULL));


--
-- Name: log_events_op; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_op ON public.log_events USING btree (op);


--
-- Name: log_events_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_slot ON public.log_events USING btree (slot, seq);


--
-- Name: log_events_target_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_target_event ON public.log_events USING btree (target_event);


--
-- Name: log_events_target_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_target_row ON public.log_events USING btree (target_table, target_row, seq);


--
-- Name: log_events_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_type ON public.log_events USING btree (type);


--
-- Name: pending_blocks_deletion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_blocks_deletion ON public.pending_blocks USING btree (deletion_seq);


--
-- Name: pending_items_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_items_target ON public.pending_items USING btree (target_table, target_row);


--
-- Name: possibly_affected_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX possibly_affected_actor ON public.possibly_affected USING btree (actor);


--
-- Name: premise_decls_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX premise_decls_target ON public.premise_decls USING btree (target_row);


--
-- Name: premise_edges_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX premise_edges_target ON public.premise_edges USING btree (target);


--
-- Name: read_log_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX read_log_actor ON public.read_log USING btree (actor, n);


--
-- Name: read_log_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX read_log_at ON public.read_log USING btree (at);


--
-- Name: read_log_rows_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX read_log_rows_target ON public.read_log_rows USING btree (table_id, target);


--
-- Name: request_keys_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX request_keys_at ON public.request_keys USING btree (at);


--
-- Name: t_t1_v1__i_81d4a26d3debe447; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t1_v1__i_81d4a26d3debe447 ON public.t_t1_v1 USING btree (f_f1 DESC NULLS LAST, row_id) WHERE (NOT revoked);


--
-- Name: t_t1_v1__ver__i_26ad8f422d1fe45a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t1_v1__ver__i_26ad8f422d1fe45a ON public.t_t1_v1__ver USING btree (rec_to);


--
-- Name: t_t1_v1__ver__i_add2c737fe442f08; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t1_v1__ver__i_add2c737fe442f08 ON public.t_t1_v1__ver USING btree (rec_from);


--
-- Name: t_t1_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t1_v1__ver_row ON public.t_t1_v1__ver USING btree (row_id, rec_from);


--
-- Name: t_t2_v1__i_1f2b0fd7dd29be1a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t2_v1__i_1f2b0fd7dd29be1a ON public.t_t2_v1 USING btree (valid_to);


--
-- Name: t_t2_v1__ver__i_26ad8f422d1fe45a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t2_v1__ver__i_26ad8f422d1fe45a ON public.t_t2_v1__ver USING btree (rec_to);


--
-- Name: t_t2_v1__ver__i_add2c737fe442f08; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t2_v1__ver__i_add2c737fe442f08 ON public.t_t2_v1__ver USING btree (rec_from);


--
-- Name: t_t2_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t2_v1__ver_row ON public.t_t2_v1__ver USING btree (row_id, rec_from);


--
-- Name: t_t3_v1__i_3ed12df8a200612c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t3_v1__i_3ed12df8a200612c ON public.t_t3_v1 USING btree (last_ver DESC NULLS LAST, row_id) WHERE (NOT revoked);


--
-- Name: t_t3_v1__ver__i_26ad8f422d1fe45a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t3_v1__ver__i_26ad8f422d1fe45a ON public.t_t3_v1__ver USING btree (rec_to);


--
-- Name: t_t3_v1__ver__i_add2c737fe442f08; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t3_v1__ver__i_add2c737fe442f08 ON public.t_t3_v1__ver USING btree (rec_from);


--
-- Name: t_t3_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t3_v1__ver_row ON public.t_t3_v1__ver USING btree (row_id, rec_from);


--
-- Name: t_t4_v1__i_3ed12df8a200612c; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t4_v1__i_3ed12df8a200612c ON public.t_t4_v1 USING btree (last_ver DESC NULLS LAST, row_id) WHERE (NOT revoked);


--
-- Name: t_t4_v1__i_83157be772d76f70; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t4_v1__i_83157be772d76f70 ON public.t_t4_v1 USING btree (f_f2) WHERE (NOT revoked);


--
-- Name: t_t4_v1__ver__i_26ad8f422d1fe45a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t4_v1__ver__i_26ad8f422d1fe45a ON public.t_t4_v1__ver USING btree (rec_to);


--
-- Name: t_t4_v1__ver__i_add2c737fe442f08; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t4_v1__ver__i_add2c737fe442f08 ON public.t_t4_v1__ver USING btree (rec_from);


--
-- Name: t_t4_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t4_v1__ver_row ON public.t_t4_v1__ver USING btree (row_id, rec_from);


--
-- Name: table_activity_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX table_activity_slot ON public.table_activity USING btree (slot_id, last_op);


--
-- Name: artifact_requests_artifact; Type: INDEX; Schema: saveslot_app; Owner: -
--

CREATE INDEX artifact_requests_artifact ON saveslot_app.artifact_requests USING btree (artifact_id);


--
-- Name: artifact_requests_expires; Type: INDEX; Schema: saveslot_app; Owner: -
--

CREATE INDEX artifact_requests_expires ON saveslot_app.artifact_requests USING btree (expires_at);


--
-- Name: artifacts_slot; Type: INDEX; Schema: saveslot_app; Owner: -
--

CREATE INDEX artifacts_slot ON saveslot_app.artifacts USING btree (slot_id);


--
-- Name: artifact_revisions artifact_revisions_artifact_id_fkey; Type: FK CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.artifact_revisions
    ADD CONSTRAINT artifact_revisions_artifact_id_fkey FOREIGN KEY (artifact_id) REFERENCES saveslot_app.artifacts(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict CnqLccGPwzQCRzH7hb3q7hcplaK2f24gHe2gvuCB30JatAtLEMrlbdeLXoBDlaj

