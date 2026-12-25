--
-- PostgreSQL database dump
--

\restrict NpuPQzmivbTw670vjNQKgUieYA91KH4IYGgtibQ6nXEBbOJZqP618XnaiE4LHTK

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

INSERT INTO public.base_sources VALUES (11, 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_QQHSQTAT2733MES55TV3QEPG01', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_QQHSQTAT2733MES55TV3QEPG01', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_QQHSQTAT2733MES55TV3QEPG01', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_QQHSQTAT2733MES55TV3QEPG01', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_G835B9QR7377KCKFRQPJ8M2HB7', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_G835B9QR7377KCKFRQPJ8M2HB7', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_WX2C2EVE207R95YBEF838NAN5J', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_WX2C2EVE207R95YBEF838NAN5J', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_WX2C2EVE207R95YBEF838NAN5J', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_9EBBT5HNJHGD1B47', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_9EBBT5HNJHGD1B47', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_9EBBT5HNJHGD1B47', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_9EBBT5HNJHGD1B47', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_9EBBT5HNJHGD1B47', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_6ERQJGKD0875FA20', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_C5KMX17GHTT4MEF3', '2026-11-02', 86, 2, 41);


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

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_C5KMX17GHTT4MEF3', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_C5KMX17GHTT4MEF3', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_6VAX18S2XXJWFV1T', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_C5KMX17GHTT4MEF3', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_6VAX18S2XXJWFV1T', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_6ERQJGKD0875FA20', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_6ERQJGKD0875FA20', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_6ERQJGKD0875FA20', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_C5KMX17GHTT4MEF3', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_BG6N42ERHJQGA40WHXCRW6T5DX', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_WX2C2EVE207R95YBEF838NAN5J', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_QQHSQTAT2733MES55TV3QEPG01', 'disputed', 'pi_956N9P0JPF6WQZ80', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'awaiting', 'pi_3S9QG5BDHDRKZACN', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'r_QQHSQTAT2733MES55TV3QEPG01', 'ver', 41, 0, 'rd_XD2RKM1SQZ9H14RY');
INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'ver', 21, 0, 'rd_XD2RKM1SQZ9H14RY');
INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 'ver', 37, 0, 'rd_XD2RKM1SQZ9H14RY');
INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'ver', 55, 0, 'rd_N4FJG792DDS6KBQA');
INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 'ver', 67, 0, 'rd_3W5YP7W9AYKB9SQ1');
INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'r_WX2C2EVE207R95YBEF838NAN5J', 'ver', 62, 0, 'rd_3W5YP7W9AYKB9SQ1');
INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'r_G835B9QR7377KCKFRQPJ8M2HB7', 'ver', 49, 0, 'rd_CQG6ACH6SA41Q7EH');
INSERT INTO public.last_read VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', '', 'sl_9EBBT5HNJHGD1B47', 'sv', 1, 0, 'rd_Z6MR1CXJZR5HV7V7');
INSERT INTO public.last_read VALUES ('ci_0ES41PTXGER5V0JE70PB7CW24A', '', 'sl_9EBBT5HNJHGD1B47', 'sv', 1, 0, 'rd_C07BBHHJJA5EQ492');
INSERT INTO public.last_read VALUES ('ci_0ES41PTXGER5V0JE70PB7CW24A', '', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'ver', 21, 0, 'rd_C07BBHHJJA5EQ492');
INSERT INTO public.last_read VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '', 'r_QQHSQTAT2733MES55TV3QEPG01', 'ver', 41, 0, 'rd_40F6ADRED0RW0R8Z');
INSERT INTO public.last_read VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'ver', 21, 0, 'rd_40F6ADRED0RW0R8Z');
INSERT INTO public.last_read VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '', 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 'ver', 37, 0, 'rd_40F6ADRED0RW0R8Z');
INSERT INTO public.last_read VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '', 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 'ver', 67, 0, 'rd_XW9MYB6TYGAD9YGF');
INSERT INTO public.last_read VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '', 'r_WX2C2EVE207R95YBEF838NAN5J', 'ver', 62, 0, 'rd_XW9MYB6TYGAD9YGF');
INSERT INTO public.last_read VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '', 'sl_9EBBT5HNJHGD1B47', 'sv', 1, 0, 'rd_EDFYEN3YV5AZVH0Y');
INSERT INTO public.last_read VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'ver', 55, 0, 'rd_EDFYEN3YV5AZVH0Y');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":8,"tenant_id":"tn_NTSPFTYDQF7PTXF3TKX5DPPN5P"}', '\x2bde508b456839ea807685e014d1178d71a9f4175d89d1270e830ff49fff31d2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP"}', '\x90e9df6180b14f76e49c3d75dfa551fbe74aebc050b25b33b880ad3814e49883', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-25T09:13:59.933Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x950d37b077a7bb93a448660bf73de8b7e3b786a50e06e8b1d903ce4db6e1a4f2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"a7a3ba4c3a2f39631d7d3afbc7580750183f99ad06d82a67b90f478502c21f9b"}', '\x31cf65cc687fbfffa8e6e67ecad71f5cac485effa455ef9921f9cdcd87a7fceb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_H4BW4H657ZR9RHV1"}', '\x1ed548afb2fcecf15a138018fd33b1b27f3771bdd01c3b89ca76e32e9ed090a3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_9EBBT5HNJHGD1B47","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\x0a325f5bc33c4d26d00bf22b7fd89830a2f4737b6c227e14f522d66143cdd7b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_H4BW4H657ZR9RHV1","outcome":"applied","target_version":1}', '\x2f2ba73e2786424fb799a46df5898ccaa1563bec9753c32f9bc7f72fc30e1399', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_H4BW4H657ZR9RHV1","target_version":1}', '\xd626e1b9a648b4e0cb5c06e0e7ffde74249ae878ebef03171b580e2826ce3106', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_H4BW4H657ZR9RHV1","rebuilt_tables":[],"to_version":1}', '\x4d27750732790cfcfb3e6a2451f7aba6117465561dfd92ae82434d4d1f65cf3f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-25T09:13:59.966Z","ruleset_version":1}', '\x1c358317d6e3a046f233e337d746682ef373859d97736b69939bce62b5864335', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_057NDYA90SXN00N0X63PWCAW8W","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x391228daaa8bd5a977437b16c34500cd4ab5356d21593e6e0686d4cd6b9a7f8b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-25T09:13:59.971Z","ruleset_version":1}', '\x084b10740228ffadcf5f0cb3ba73057d475a30964406157a09d18739dddce867', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_0ES41PTXGER5V0JE70PB7CW24A","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\xa172cbb50ebeddf06cd8e1ed79002a0f735df67f6d471846deeeb8bacf14a5fb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:13:59.975Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x131005533384c89f4fd516bf37c1ea12f682d01b744a1ccbea0a3ff9bf4a2568', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_QT1SMZ9BX175HAEEJAJEYQFPX5","table":"t1"}', '\xe9dd9c146d65123b587f67025921a4fc2edbe83b9169f6f92aa903a057125c1b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"a3e644c8f5d52b85f1070d7a390292607ab0dbe92d26eccc6cc3c836777bcd54"}', '\x19e725f8515db5722945699f442f3b5b31db16599a9cc39ec2519f404b8cfca2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_HWV79AS7X7N8EVX4"}', '\xcc038ac4459610d01af213da350b12e66b1ca50c269225ba89d0791d061a0b41', NULL, NULL, NULL, NULL);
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
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_QT1SMZ9BX175HAEEJAJEYQFPX5","sv":1,"table":"t1"}', '\x75f96ffc287c5271f1f602491c000455fc40ddd25e8121015d10869b350ff61d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_C5KMX17GHTT4MEF3","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xe54279e20c6f8bb3ffeddb1d49e44cfe28eae79ab499fe88c923c9aa085ceec3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.000Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x8bbf3eac9ccad9b5ff582e1d7693f5d7771e04d50a94f97f437605fd6fc450f6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_QQHSQTAT2733MES55TV3QEPG01","table":"t1"}', '\x61ab2d28e432ecf86d784c218d594c0dee5b3709323c343ad1d77ec1ea5d8bee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"4bcfaf5678ebfaa04dba0400eaca4a1e566e4a2a03c71a2564ca81aec6eefcc5"}', '\xa29d47776c5a30a193282896a3d95c886e741b068b89633d9b87be63f8bdb8c3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":"30","date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xe4116e23f72496002d2300f41dfdee5275bf900c83f75a551ee01b86c9c1e31b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_GWPC8M701Y6Y3T45"}', '\xade9f1e2d26b849b99a1d7c1b959833d79c66c65ccde2c7f9d5701379552c910', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_QQHSQTAT2733MES55TV3QEPG01","sv":1,"table":"t1"}', '\x7d185209267ee5f37d3f15cb3d2b28e0ea05cbc7cce571ac08af79284ffa4b51', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_C5KMX17GHTT4MEF3","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x549c1a568da3f10cc4d47839042aa7d325b5288aa85245a6e21499117ec23d14', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.015Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xc1883db4d9f2cb4d54462af4e5e89d195d142fe3532c867fc8e49ed4e465eb73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_EQTCFWK3C6KHR4FXKG59EAGP6V","table":"t1"}', '\xdf9e334126509e3d322c3bb3ced99fb54690ee346bb48d137b33df5120471c14', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"43127ce1481ec0630bba4c83598372576f4ab167ae2a777973eda70837c50419"}', '\x2df4562d36575bead7778a68ceeeaabf7670e164d99005a360753423a50646de', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":"18","date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x0e55fc88b3910ba8a49656dea290a3a318cd78900d13f5a16318006749c04b26', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_XF5MYSG3E0BK85ZV"}', '\x69c0d6e851ca0ea157882d5ac64fd7512d7867e6fcbecbde45a355a922112d28', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_EQTCFWK3C6KHR4FXKG59EAGP6V","sv":1,"table":"t1"}', '\x41b96dbbeb388da7b543c5e817a31e14a362e7b35146295b5d8e8239322c8dea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_6VAX18S2XXJWFV1T","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x8ab1ab85b97bb3d5577f5ab1a3068f62b96cbfede9d69b11498141ac17d3dc3f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.030Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x7c4bc85e70b8b736808df17f246904132333edcbc133cc80f2c76873677dfd32', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_QT1SMZ9BX175HAEEJAJEYQFPX5","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\x4e2ff1db70e69ec1556145685414cdb3b5967f3e4cec151c6b2f4db087b64309', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"11ea86a43cccfd615bb65080ab437f3fbe44be22333641e0973c12dcd441eb34"}', '\xb62192cdd45ae734691f3daa9781690adae38411a479cc18b646717f72bd944c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_0RTET47ZJFHVZ9Y7"}', '\x098f07b7ff079c9641d05a30e61eac41b730ceeb210a655543f486c56f07ae9c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_QT1SMZ9BX175HAEEJAJEYQFPX5","sv":1,"table":"t1"}', '\xfe3b2eb02555c03496201f82eabd2476dcb46249cbe4defd22ff5130ca73cb58', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_C5KMX17GHTT4MEF3","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x84924ff6cbb1fddd0544b55e09973162f6e65fa1f7d56293f8f901a15684ad76', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.050Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x857e999bc486af08d36c195ac670bc72286ab0721ab5bdf8860d8cc115d4f8de', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_EQTCFWK3C6KHR4FXKG59EAGP6V","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\x864c544f800e02c05a4cdbc739a3913612589c1ee2d360fdfe201be29982eb86', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"27d7b847cdebd974f1e4f70c91bb248fa639e2a0540e347c68974e5b5ab9f43d"}', '\x4eef254d435d97f45d521e7c2c464933d4611ae7d4f86e7ab27ebbb9817c7750', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_EQTCFWK3C6KHR4FXKG59EAGP6V","table":"household.expenses","ver":"v17.0"}', '\x99354ccf0a8864971822a3cc6fc3b2ad72047c17300ecb612416b5677077bd09', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_82168RJQGYRSW3Z7"}', '\x8c6888e39e47b01ad08be2eef121d8c6b58242c0940580a8eea015400dd1252c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_EQTCFWK3C6KHR4FXKG59EAGP6V","sv":1,"table":"t1"}', '\x9c5e382832e591a91d4f6970164ed5fb0e50674d9109fcea67d75f7c9a9a681a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_6VAX18S2XXJWFV1T","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xd276cbef0c7bb11d48d48daccbd75d4c99111b0fbe1c5862361d17cdd2c208fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.067Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x20b2a24189cb1fe6a933512c4ad826a038f868881b3b6ce3baafee5dda09f3e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","table":"t1"}', '\xcfaf32bb4135138e370894e908e61a4208906bba0a81a6b833918e34137b5b97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"d107478b82d970cff1e36230634e7243d17bab5c9eb9b6a8fa32106260026e22"}', '\x8f4cb9516e76b0be99da2bc351a2aa0059736b2ecd61a796e41546b2d3f75202', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":"9","date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x009ccdda3b9466c35783de235fa438df7d5c6832043c7a5279f8ca7acca1aa9e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_TGPKSTFBQD526G7H"}', '\xf9d588967ac9abd8f5a4b90a5ed9563b30787770f35b57c5eae215d439ba43a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","sv":1,"table":"t1"}', '\xda1aa5043f6c41ad48130619e25ce2aa5764541033a8a39829d2cb7e850609e3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_6ERQJGKD0875FA20","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x8b18b6fbfe4d27830708b3ad9f9bff232838e9fda93cb81a1ad41eda1f82d527', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.083Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xb17102aa01c888a122b330660392bda1f7bc81bd223d1a277e42b6ede6bac99d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\x02e47e10003b63b737674e31f7c3724016729c7b450abc5f5948b08392d261df', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"1264b0f90fe6fca58b30e559d9e57b685889d8e04235a0fa6cc0d0ee16daec02"}', '\xc5820bd2db7b5469be83ade26a33174e3c36ca876e02436d86e0116e19593453', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","table":"household.expenses","ver":"v29.0"}', '\x6bc798e23c5ed776ed29f292922fa9ed46e14be48c087321e4d82dd21925c90c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_XMX05W7PXQR9NCHY"}', '\xb7f50bb88f19796e9b8b6df00b7cadd9833281a2ed847e6ee62cb693928c393d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","sv":1,"table":"t1"}', '\x65ee83a4d63e9dac4008aeb1175ed9f67c4af6e87af514e68908ac82b4ef5d8e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_6ERQJGKD0875FA20","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x8b7820b120d2e0bce4bd5bee13906058d41451a5a5680368786f626afc6b57a8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.098Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xda9d97b294e6bfd83b1f8827045cdc7649f1a02cd52c80ea86b9ff68a9b2d36c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","table":"t1"}', '\x7476b0907eecb30e3721fbd94676337c9d1663f2398635e0ed610651db20307e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"d09ee79adffd0db507e44ea0911efb259be5c7c90a813fffff89476a90348687"}', '\xad279a513d6e5baec0267588e33d83dc74adb7a6fe1cb6345f7020e3fcd4c848', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","table":"household.expenses"}', '\xa1aec7b5b20a82d9c1b7ce172d670a23ba407d8dbd88e6f11255118562c5f9bc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_AD3TQY3C4RZWE00E"}', '\xd3e235ec1c5227845acd442b407fac861e187b266b7e3a31fabfbb7e750f8626', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_ZXNF44DTWFA0QCMZRBVW328JNW","sv":1,"table":"t1"}', '\x65ee83a4d63e9dac4008aeb1175ed9f67c4af6e87af514e68908ac82b4ef5d8e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_6ERQJGKD0875FA20","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x31da64087e2ea075e2f0549ced3722ab0959e504914b97d3efa88e187d9f1c67', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.116Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x494ba3c9150269e779b7c4685894c5e0ba3d9334b26b3a40a1da0da484d152b8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_QQHSQTAT2733MES55TV3QEPG01","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\x4438bf578193c0f153e2d0ebee5af8f8c7b9c8fd9e7b451d1e8b7292d47f8d67', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"3964bdd030a05897ec1513086711e5cf9c51735d65cf337d7d9bbe19d7981d79"}', '\x413a7287a8d10bdafb3adc2a0f98fbe036a4e60d1cc1f514f881d89181137b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_QQHSQTAT2733MES55TV3QEPG01","set":{"amount":"32"},"table":"household.expenses","ver":"v13.0"}', '\x45c8e28f60f6afb48dc892748f55fe4c817a2044c9bd1eb2e0477e9cbcd0ef05', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4TWMABDK9S704QE8"}', '\xe8268933d26aa8a8578615630c1c9b4c229eda2168c47aa8940fef08584c5ace', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_QQHSQTAT2733MES55TV3QEPG01","sv":1,"table":"t1"}', '\x9fc719cd5c751b8a1cde9893403a8ca221f612e45d9f5536136dabf16391b7b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_C5KMX17GHTT4MEF3","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x11e513b90438dd2cb786b8f81e3f3593e9aabfa369c7e4201d56709db5e67f41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.132Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x4509084d59f57b59a6c9eacefe6763087563418a8bd3c3e66edd052c21e0e06e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_QQHSQTAT2733MES55TV3QEPG01","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\x6e8510abb3865f9caac997aaa548a8569773ed0d93faa90565e82e4d4e7931cf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"c4b7e7b0494c485e46f192ee91e3fa258d71caaa63d594e9ac8f389ac8ee7e66"}', '\xe1284a9506b50d3bbbc7f02cd01e9a93bddcb9c4ea9f9ec6e8ca21da2edec9bf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_QQHSQTAT2733MES55TV3QEPG01","set":{"amount":"35"},"table":"household.expenses","ver":"v13.0"}', '\x13513ba5a18f3c64a2c2694d6f3f95cd9d37facafcc6be9c9a26c913dadcef2b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M5P2FYFQP1X507AB"}', '\x9cf95224d01d772249d74a33b7cd70495e6240a896129d2104aa69baab7cb2da', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_QQHSQTAT2733MES55TV3QEPG01","sv":1,"table":"t1"}', '\x9fc719cd5c751b8a1cde9893403a8ca221f612e45d9f5536136dabf16391b7b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_956N9P0JPF6WQZ80","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_QQHSQTAT2733MES55TV3QEPG01","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x578074c29fde53d98bacd0c35b981f32b0140b791405d85303a790b3997a5967', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.151Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x7db81cc35ccb15b7a1f44747d722e74034406a1f3cdc6c9d1d700fadbebb482e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_QT1SMZ9BX175HAEEJAJEYQFPX5","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\x27b0321ff98dfdf99d17487fefd5a2c3db227c1211a82783e1e5f55df17ddaad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_QT1SMZ9BX175HAEEJAJEYQFPX5"', '\xecbfaedf05431ffd5c0cfffa2d9e72f5d38a320447612904944a6ce871b17849', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_G835B9QR7377KCKFRQPJ8M2HB7","table":"t4"}', '\x81834e8b4d4b4cac2bde8f1b19254812d6487e189c479a4da324adf5369265c3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"a933e69e493d7ac852b05aa543d761ea52e695469b418c1c69de3131768292e5"}', '\xb95b2131d7f446b34be6976eddea9f612120cc8d1e378e421a566aa40bf33f98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_QT1SMZ9BX175HAEEJAJEYQFPX5","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_QT1SMZ9BX175HAEEJAJEYQFPX5","note":"half of lunch"},"table":"household.refunds"}', '\x93144ef34e0cbb98697b9e70a754385f12c5efc902778f029b1c21c181af88ce', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_38VP0FBWNQVME2AY"}', '\x1b5b9b16f1f5280b31ceb9a6fd2fa8833c5741b85eed49838f93a37ca329b662', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_QT1SMZ9BX175HAEEJAJEYQFPX5"}', '\x9c37bb0e96dd55c3e6096f38e8ae5ea34e318aa259cf220ac9afde0f19981df2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_G835B9QR7377KCKFRQPJ8M2HB7","sv":1,"table":"t4"}', '\xcb9da6835f3ae256f05bc8feb3d5e2c58ea25fa18c12c7af76f18e8644ef81bd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.166Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xb0de1040113f6f359612b8018b09f3362997b01f4ec88e0a3a75e4e52ec797f9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_6AYBD95GKJBGKZ4T6Z1JTBX2C0","intent":"update","table":"t2"}', '\xefdefdafb59734a6999d02cf6778cc7efe67f78db9d4ed6eb44b9bebf1cf61dc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"b666deb3dc15e870cfa4936ae298dc78e1bb476e82c1629e5f1915ae535b929e"}', '\xa3fb8de44f1993cc8eb496b7f5ec3c29b4ee2b58e6d4deb265ddfb701f2b23c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"5000"},"table":"household.budgets","valid_from":"2026-10-01"}', '\x27b8ce9518219104e26a362b10a1431843d94fda9f6690df7acd07573eefc1b4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HH7Z9RTD7T50MG2N"}', '\x62e699863d28889ef84d26e03f943b6b5878a77bea5a0c73de789f5edec56419', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_6AYBD95GKJBGKZ4T6Z1JTBX2C0","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\xfeaa92a9f72273a0de0ef7caf273d2eb8ad8c66572c815692efaf6170bc45ad1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.181Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x0b4bb237cd8352fe43a87da52c98b425b993c9af23fda898a126ca95f80c11cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_6AYBD95GKJBGKZ4T6Z1JTBX2C0","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\x4e17c13fc90403954bd6c22330630e8279d96cb133e084d2b4fceeabb18d0fed', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"61d6761b435404c3bc977059fe8b76197daf1317b7b13ed255b2cb1538068894"}', '\x338a8dcbc5f1ef8ec6d810d257fb439eb9b3d7c537d3845cbf4ea357d5d1720f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4000"},"table":"household.budgets","valid_from":"2026-11-10"}', '\x8a9ee4c14f115f389c182df3645cc40bb2619d965665ad7acefaca62571f35cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_EAD35JNVPMQ9KQ3C"}', '\x5556da5a4e4e38ed405bff6e3798b63fbb5f768f91a2b54aee3bd1cbf5c93a05', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_6AYBD95GKJBGKZ4T6Z1JTBX2C0","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\xf02c4bc37c973cc9534c22b2b9642512b3099dcdcf1a4c123739e6d11e329832', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.206Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\xb2fcb20256079963e038d8c1c3fa0d822afa37afb31f209982413db18e98a845', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_6AYBD95GKJBGKZ4T6Z1JTBX2C0","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\x40a8670496c660b86bbc5f34b26e51eb0ae367cd9e6e93ec1289c7dd38c872f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"105607aef318c67b5ffe004d370993782443b874c314ea15abe3156b00da0dcb"}', '\xded57651fbb1ad32799db43de1b2ad55348a699413e4c98ab2c0ee19a5f41a05', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4500"},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xad2957d683a9a99425c5260bc7e99c5e94f8967cf5362ab71120c15b1748e8a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WBXKEX76NXH42HFZ"}', '\xcf3cd76a802a521ea33d08fd0201cb434c35a247fa215738a6c444c7d8e62e8e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_6AYBD95GKJBGKZ4T6Z1JTBX2C0","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\xf02c4bc37c973cc9534c22b2b9642512b3099dcdcf1a4c123739e6d11e329832', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\xa0171b6690f146e0789bac541c3aa3c2bcea963db2fd4a5f05318b36afadc0f4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_6AYBD95GKJBGKZ4T6Z1JTBX2C0","item":"pi_3S9QG5BDHDRKZACN","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\x4d1fa8363cd10b7d6a2b28ab090e7b621c2a318a0b3484bf2f1831fef5eef601', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.228Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x5ef4d5858cebd0d256b1549c7453685831f5890f2235dc446ee6857b8b1ec121', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_BG6N42ERHJQGA40WHXCRW6T5DX","table":"t3"}', '\xeb05f6cea88a188b5c394e9f5f5fe3907854d8c77f7f8968211b3fa6c23d955b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_WX2C2EVE207R95YBEF838NAN5J","table":"t3"}', '\xcea3c987ceb971b25c26212dd808d076a637c5d3575f16a43f3d28d2058ae49a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"10"},"table":"household.rides"}', '\x679f1bb2494de733d43b0d2e83fc2e0fc3f7a6786dccd70c6a68dc520357b3f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WADQQS3QAEEAYECK"}', '\xd157a30a24ba20349eada0a2191fab84a24939ef4be8f8d3c6263a265f11e91d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":"21"},"table":"household.rides"}', '\xdb171c4ca4c25003f0bf53ede2a728288bfd70bd0e8efe03d1f569d27462a773', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_SFV5TVFYTKYM0YGS"}', '\xe1ca6eb4ad7e623915dd93ea35e6497ee76c2f841d553498457ccb180ac192c9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_BG6N42ERHJQGA40WHXCRW6T5DX","sv":1,"table":"t3"}', '\x5606f64e279ee56f4e83c3ccc141049c5b28b4648e1faa209f0d6571c9809578', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_WX2C2EVE207R95YBEF838NAN5J","sv":1,"table":"t3"}', '\xfe60637b1474b7a75f940dd393277d051e854e1ae7976adcde20c169ff9e9303', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-25T09:14:00.241Z","policy_version":1,"ruleset_version":1,"today":"2026-12-25"}', '\x27642c23d7ea28e9df1c0a8bb6f4530d60fecb0fe42a833d0724427bde078cd6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_BG6N42ERHJQGA40WHXCRW6T5DX","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\xec5ccb418d7d5322dddb273322585790e36a1ae343cc054bf58314215c0a62d2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"12"},"table":"household.rides"}', '\x78d2e9e44aecdf97b45b5d9dcaacaed0ecfdf6d1d34e22443d9c7809a572570b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HQ2PB35DK9QVK60N"}', '\xba37c7a4bccf729b3a57b0bf0bdc58beb94dfa85c78dc8bcd9e60b5fe2f88a3e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_BG6N42ERHJQGA40WHXCRW6T5DX","sv":1,"table":"t3"}', '\xa6c35539e20a116a747094ce0f414b40ae3e32b55d0f599fb408dc2ceb6f49d4', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.631Z","node_id":"n_RQVCGXBBHRR654KD2Q2GX73A5D","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\x0027a2f9007ea37c33a45bd8d5210e21acc81c11f069b13a2e456ebf0316c5ff', NULL, 'tenant.genesis', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.631Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.933Z","prev_hash":"0027a2f9007ea37c33a45bd8d5210e21acc81c11f069b13a2e456ebf0316c5ff","seq":2,"slot":"sl_9EBBT5HNJHGD1B47","type":"schema.draft_submitted","v":1}', '\x03290231d9bf2149e94893b3e4cda30c8c0c7228fb897c55332e557df587cf9e', NULL, 'schema.draft_submitted', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.933Z', 2, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.933Z","op":2,"prev_hash":"03290231d9bf2149e94893b3e4cda30c8c0c7228fb897c55332e557df587cf9e","seq":3,"slot":"sl_9EBBT5HNJHGD1B47","type":"schema.compiled","v":1}', '\x879276ba427aa84731e8f809f39ac33285787b21df0f902db72bec1d436fad44', NULL, 'schema.compiled', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.933Z', 2, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.933Z","op":2,"prev_hash":"879276ba427aa84731e8f809f39ac33285787b21df0f902db72bec1d436fad44","seq":4,"slot":"sl_9EBBT5HNJHGD1B47","type":"schema.confirmed","v":1}', '\xf7542c6bd78f4ec640446741b98d77cc4f56a883993c4705fe5afd24c8eff6cb', NULL, 'schema.confirmed', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.933Z', 2, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.933Z","op":2,"prev_hash":"f7542c6bd78f4ec640446741b98d77cc4f56a883993c4705fe5afd24c8eff6cb","seq":5,"slot":"sl_9EBBT5HNJHGD1B47","type":"slot.policy_set","v":1}', '\xce05d5ddee2f394db17cfb1470569675c13ec869f811de997eeeaf73ecd19f73', NULL, 'slot.policy_set', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.933Z', 2, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.933Z","op":2,"prev_hash":"ce05d5ddee2f394db17cfb1470569675c13ec869f811de997eeeaf73ecd19f73","seq":6,"slot":"sl_9EBBT5HNJHGD1B47","type":"schema.switched","v":1}', '\x7fd0ef069906536cb9589d57a7ee1dacbaac7a6416f1e00c7f0f79acbac6386e', NULL, 'schema.switched', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.933Z', 2, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.966Z","prev_hash":"7fd0ef069906536cb9589d57a7ee1dacbaac7a6416f1e00c7f0f79acbac6386e","seq":7,"type":"principal.registered","v":1}', '\xd8109944f1481f178b634417fbdf237eff7c22e466fc0b60c294aa6a3427f6d6', NULL, 'principal.registered', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.966Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_XV1SKXBBFTDY6TAG4XW3CBJYQP","at":"2026-12-25T09:13:59.971Z","prev_hash":"d8109944f1481f178b634417fbdf237eff7c22e466fc0b60c294aa6a3427f6d6","seq":8,"type":"principal.registered","v":1}', '\x4480fc2a1aac645e1ff4e39c7249475d5b42e0226711f006e32e64bcc2c67ce7', NULL, 'principal.registered', 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', '2026-12-25T09:13:59.971Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:13:59.975Z","prev_hash":"4480fc2a1aac645e1ff4e39c7249475d5b42e0226711f006e32e64bcc2c67ce7","seq":9,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x1160be0e4ca5ded55672c086548f0d44a5cc3dc860069a36961c35e26de9e32b', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:13:59.975Z', 9, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:13:59.975Z","op":9,"prev_hash":"1160be0e4ca5ded55672c086548f0d44a5cc3dc860069a36961c35e26de9e32b","seq":10,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x749d09da4e19c6e2d1de2202324e5c057a2363ee8fd5531454b67806d7e4280d', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:13:59.975Z', 9, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:13:59.975Z","op":9,"prev_hash":"749d09da4e19c6e2d1de2202324e5c057a2363ee8fd5531454b67806d7e4280d","seq":11,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\xdd60f6e0c4e2ac32642ced4714af28cac2d8784d269c0a45cf12b77160886cec', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:13:59.975Z', 9, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:13:59.975Z","op":9,"prev_hash":"dd60f6e0c4e2ac32642ced4714af28cac2d8784d269c0a45cf12b77160886cec","seq":12,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\x3de654b5548d528e32dca099d64b1bd6ca503177e09ff19c2267df0c6701c12d', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:13:59.975Z', 9, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.000Z","prev_hash":"3de654b5548d528e32dca099d64b1bd6ca503177e09ff19c2267df0c6701c12d","seq":13,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\xbc3a6acd6a801e0178477b987494e468558384d207fbeafcd156a1ceebe207e5', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.000Z', 13, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.000Z","op":13,"prev_hash":"bc3a6acd6a801e0178477b987494e468558384d207fbeafcd156a1ceebe207e5","seq":14,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x34096ad9e09c743f24a45255e8bd2df54b77b1fabcf23fd2e3d03cf0345e69c4', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.000Z', 13, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.000Z","op":13,"prev_hash":"34096ad9e09c743f24a45255e8bd2df54b77b1fabcf23fd2e3d03cf0345e69c4","seq":15,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x51bf885e76ede8169c3fbebe80ec65d63c0d5994ee1f0c4850c01e70b26e14c7', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.000Z', 13, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_QQHSQTAT2733MES55TV3QEPG01', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.000Z","op":13,"prev_hash":"51bf885e76ede8169c3fbebe80ec65d63c0d5994ee1f0c4850c01e70b26e14c7","seq":16,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\x0e90a319b03366e2cffcecab318f4338e6f0e1a492c9c560ec26d58cea48f201', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.000Z', 13, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.015Z","prev_hash":"0e90a319b03366e2cffcecab318f4338e6f0e1a492c9c560ec26d58cea48f201","seq":17,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x00ce49e8365a6e69a9ce6eb30e9c4a533579b0163f90ae535e9e853c6645a578', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.015Z', 17, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.015Z","op":17,"prev_hash":"00ce49e8365a6e69a9ce6eb30e9c4a533579b0163f90ae535e9e853c6645a578","seq":18,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x205c5020287c146dca7efb18639955a2dc010de9ba67bbd5f3139f13abfcaf86', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.015Z', 17, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.015Z","op":17,"prev_hash":"205c5020287c146dca7efb18639955a2dc010de9ba67bbd5f3139f13abfcaf86","seq":19,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x5e0462f37aff926a431a1f7e5b849f3be5034823fa0b4cd8d630eea4c6a93d8e', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.015Z', 17, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_EQTCFWK3C6KHR4FXKG59EAGP6V', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.015Z","op":17,"prev_hash":"5e0462f37aff926a431a1f7e5b849f3be5034823fa0b4cd8d630eea4c6a93d8e","seq":20,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\xe0da7e68b64fbc427b72e6004ea8def5f8cd8badf619ef60d524b5557ecf7cea', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.015Z', 17, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.030Z","prev_hash":"e0da7e68b64fbc427b72e6004ea8def5f8cd8badf619ef60d524b5557ecf7cea","seq":21,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\xf20c20a980334cd65a309ddb4cc8305e9aa9534f876b5fcaa7ec7e0c5667eaa3', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.030Z', 21, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.030Z","op":21,"prev_hash":"f20c20a980334cd65a309ddb4cc8305e9aa9534f876b5fcaa7ec7e0c5667eaa3","seq":22,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x8bb14c2351b05cd84d1ca3fc2986109b7cd964ce645fd841b30f2ab3cba349a6', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.030Z', 21, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.030Z","op":21,"prev_hash":"8bb14c2351b05cd84d1ca3fc2986109b7cd964ce645fd841b30f2ab3cba349a6","seq":23,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x7e7156a799e52ffa9bb350f5ef5867103520118a5ff871957c6aaa28c3d4241b', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.030Z', 21, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.030Z","op":21,"prev_hash":"7e7156a799e52ffa9bb350f5ef5867103520118a5ff871957c6aaa28c3d4241b","seq":24,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\x00101324a5ca518edbb728ebbbac5ddebad889f8a95a7dc691e00e5ead757c9e', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.030Z', 21, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.050Z","prev_hash":"00101324a5ca518edbb728ebbbac5ddebad889f8a95a7dc691e00e5ead757c9e","seq":25,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x9ad4b298ed00afd24f57d2d2f1e9bdd6b56a634a698bbae8dedc0149b9986a13', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.050Z', 25, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.050Z","op":25,"prev_hash":"9ad4b298ed00afd24f57d2d2f1e9bdd6b56a634a698bbae8dedc0149b9986a13","seq":26,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x77d40d727ec007bbe6beddefdbf6f9534b2ea0d8eda89bd094b70f04e1cdbe78', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.050Z', 25, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.050Z","op":25,"prev_hash":"77d40d727ec007bbe6beddefdbf6f9534b2ea0d8eda89bd094b70f04e1cdbe78","seq":27,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x3f2b20781bfc515c80a9f98b8d73e7e54979775caec3fb680ab1df53824d927c', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.050Z', 25, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_EQTCFWK3C6KHR4FXKG59EAGP6V', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.050Z","op":25,"prev_hash":"3f2b20781bfc515c80a9f98b8d73e7e54979775caec3fb680ab1df53824d927c","seq":28,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\xb046a9c5fece22f7d42e87d26765ce7895bc5253ac1fcae80cc999ee627719f2', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.050Z', 25, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.067Z","prev_hash":"b046a9c5fece22f7d42e87d26765ce7895bc5253ac1fcae80cc999ee627719f2","seq":29,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x72ff827cf6b1368b44e1baaffbe8a183fa356a9c2595e1f57a7dbfc246ec8dca', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.067Z', 29, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.067Z","op":29,"prev_hash":"72ff827cf6b1368b44e1baaffbe8a183fa356a9c2595e1f57a7dbfc246ec8dca","seq":30,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x12d25413875c55345a02749a5bdb6ec49827b1648fd380b5278475d4e3dcef1f', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.067Z', 29, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.067Z","op":29,"prev_hash":"12d25413875c55345a02749a5bdb6ec49827b1648fd380b5278475d4e3dcef1f","seq":31,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x5404b9075c17e8eef57d41e11d740a8ebd12bf81374317ad0c6b71c16b51e627', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.067Z', 29, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_ZXNF44DTWFA0QCMZRBVW328JNW', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.067Z","op":29,"prev_hash":"5404b9075c17e8eef57d41e11d740a8ebd12bf81374317ad0c6b71c16b51e627","seq":32,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\x74ca6c8e438a6337c23dc8b1be0e7708d016c959246838ece13c3d5bf5f8c021', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.067Z', 29, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.083Z","prev_hash":"74ca6c8e438a6337c23dc8b1be0e7708d016c959246838ece13c3d5bf5f8c021","seq":33,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x823a34a7eb3dc92083721c82fe2e724dcb794700fb147e6ef31b1306d98cf106', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.083Z', 33, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.083Z","op":33,"prev_hash":"823a34a7eb3dc92083721c82fe2e724dcb794700fb147e6ef31b1306d98cf106","seq":34,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x65b34c4d66cdae12b1ead3caf5e5bd0655e6d4c67c5867bfe1db410e24774936', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.083Z', 33, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.083Z","op":33,"prev_hash":"65b34c4d66cdae12b1ead3caf5e5bd0655e6d4c67c5867bfe1db410e24774936","seq":35,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x173b9b0dd0531cfe33388fba65766931995018bf3409a61e3cdcfb6dba6f459e', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.083Z', 33, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_ZXNF44DTWFA0QCMZRBVW328JNW', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.083Z","op":33,"prev_hash":"173b9b0dd0531cfe33388fba65766931995018bf3409a61e3cdcfb6dba6f459e","seq":36,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\x4702b5a9ca1ddf897c2769880bd29458a2d3e6b2a6c1e69db3944a0069da528f', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.083Z', 33, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.098Z","prev_hash":"4702b5a9ca1ddf897c2769880bd29458a2d3e6b2a6c1e69db3944a0069da528f","seq":37,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x00e364f1968f503646305d314b19845b722aa6444afc7cdd0a0cb24a703ec16b', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.098Z', 37, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.098Z","op":37,"prev_hash":"00e364f1968f503646305d314b19845b722aa6444afc7cdd0a0cb24a703ec16b","seq":38,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x59ffb656d61016acc7d396a1494333a4c64711dc5a9cebe9fcc560ff525b8f62', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.098Z', 37, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.098Z","op":37,"prev_hash":"59ffb656d61016acc7d396a1494333a4c64711dc5a9cebe9fcc560ff525b8f62","seq":39,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x01c7f5acb4cc839786520cf352ea83e4df95241159d3ec785cb7673f64f10c08', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.098Z', 37, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_ZXNF44DTWFA0QCMZRBVW328JNW', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.098Z","op":37,"prev_hash":"01c7f5acb4cc839786520cf352ea83e4df95241159d3ec785cb7673f64f10c08","seq":40,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\x1ade1af27f92f2be5819a268bc53e62e4eeb127750ac7594b0e8677909e52ff9', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.098Z', 37, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.116Z","prev_hash":"1ade1af27f92f2be5819a268bc53e62e4eeb127750ac7594b0e8677909e52ff9","seq":41,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x16a257bc0eb0b6652e388343911de23154cdebd1512eace2c122ed010457a1b1', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.116Z', 41, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.116Z","op":41,"prev_hash":"16a257bc0eb0b6652e388343911de23154cdebd1512eace2c122ed010457a1b1","seq":42,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xc17f1b7ded380336826de18716a02b76d9e9ae1746501762f64914ce0ad37aa8', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.116Z', 41, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.116Z","op":41,"prev_hash":"c17f1b7ded380336826de18716a02b76d9e9ae1746501762f64914ce0ad37aa8","seq":43,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x0da8547b8c22bde92f00acb6b5c36dcb47347923fe11ab0debbc9ccc665d6bae', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.116Z', 41, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_QQHSQTAT2733MES55TV3QEPG01', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.116Z","op":41,"prev_hash":"0da8547b8c22bde92f00acb6b5c36dcb47347923fe11ab0debbc9ccc665d6bae","seq":44,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.derived","v":1}', '\x7e38eed865d7f06c421aba11644f959ee13d18c014d35b63985602853031b792', NULL, 'write.derived', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.116Z', 41, 'sl_9EBBT5HNJHGD1B47', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_0ES41PTXGER5V0JE70PB7CW24A","at":"2026-12-25T09:14:00.132Z","prev_hash":"7e38eed865d7f06c421aba11644f959ee13d18c014d35b63985602853031b792","seq":45,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x5c0fe00109c96927240145df77317bb46cadbae7e317e7c60df9842d9005f4d9', NULL, 'write.head', 'ci_0ES41PTXGER5V0JE70PB7CW24A', '2026-12-25T09:14:00.132Z', 45, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_0ES41PTXGER5V0JE70PB7CW24A","at":"2026-12-25T09:14:00.132Z","op":45,"prev_hash":"5c0fe00109c96927240145df77317bb46cadbae7e317e7c60df9842d9005f4d9","seq":46,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xc4ec9956556489b1aa8a0befe83a410938b5577e83b5811933245827f0d61126', NULL, 'source.recorded', 'ci_0ES41PTXGER5V0JE70PB7CW24A', '2026-12-25T09:14:00.132Z', 45, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_0ES41PTXGER5V0JE70PB7CW24A","at":"2026-12-25T09:14:00.132Z","op":45,"prev_hash":"c4ec9956556489b1aa8a0befe83a410938b5577e83b5811933245827f0d61126","seq":47,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\xc9a246a329c5bf861db77b3f41db92c7c1e53d84e345869d35ae886d87cf1079', NULL, 'write.base', 'ci_0ES41PTXGER5V0JE70PB7CW24A', '2026-12-25T09:14:00.132Z', 45, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_QQHSQTAT2733MES55TV3QEPG01', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_0ES41PTXGER5V0JE70PB7CW24A","at":"2026-12-25T09:14:00.132Z","op":45,"prev_hash":"c9a246a329c5bf861db77b3f41db92c7c1e53d84e345869d35ae886d87cf1079","seq":48,"slot":"sl_9EBBT5HNJHGD1B47","type":"item.created","v":1}', '\x0ea5bf7cfb307001871a1dd3aff8a63a6091b2109a7c32898ae9065ee2140810', NULL, 'item.created', 'ci_0ES41PTXGER5V0JE70PB7CW24A', '2026-12-25T09:14:00.132Z', 45, 'sl_9EBBT5HNJHGD1B47', 't1', 'r_QQHSQTAT2733MES55TV3QEPG01', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.151Z","prev_hash":"0ea5bf7cfb307001871a1dd3aff8a63a6091b2109a7c32898ae9065ee2140810","seq":49,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x557779f378ff353654ddfd046bc7f8ff7aeae12ca0aef530d34882a464c05708', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.151Z', 49, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.151Z","op":49,"prev_hash":"557779f378ff353654ddfd046bc7f8ff7aeae12ca0aef530d34882a464c05708","seq":50,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xdb6362a8b7a7b068458e4e7f89ee1a061ad4008ede79b8096553425eed41b581', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.151Z', 49, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.151Z","op":49,"prev_hash":"db6362a8b7a7b068458e4e7f89ee1a061ad4008ede79b8096553425eed41b581","seq":51,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x6cf647216184e3ebc767ece6b6bcc91d9967d661da10b6218699a968bc465188', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.151Z', 49, 'sl_9EBBT5HNJHGD1B47', 't4', 'r_G835B9QR7377KCKFRQPJ8M2HB7', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.166Z","prev_hash":"6cf647216184e3ebc767ece6b6bcc91d9967d661da10b6218699a968bc465188","seq":52,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x95db6d63c9aa31765f399a0cac92546a0024326e42b0056ab4ea2292ec467671', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.166Z', 52, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.166Z","op":52,"prev_hash":"95db6d63c9aa31765f399a0cac92546a0024326e42b0056ab4ea2292ec467671","seq":53,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xd7e79086c2a4609671d7cb1f077beba3d29d4be21031a65806bc74fee5714309', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.166Z', 52, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.166Z","op":52,"prev_hash":"d7e79086c2a4609671d7cb1f077beba3d29d4be21031a65806bc74fee5714309","seq":54,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\xc07bf3f694104a59d0d95cbc70e25e36963b33ecff9975be07ef7d9352173912', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.166Z', 52, 'sl_9EBBT5HNJHGD1B47', 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.181Z","prev_hash":"c07bf3f694104a59d0d95cbc70e25e36963b33ecff9975be07ef7d9352173912","seq":55,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\xff12e4d5a97380d9bb9da13eb8d889e2d6d400184011cd452b20a7d4d83af490', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.181Z', 55, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.181Z","op":55,"prev_hash":"ff12e4d5a97380d9bb9da13eb8d889e2d6d400184011cd452b20a7d4d83af490","seq":56,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\x1abccc488a5d9dd28a2e8639985c6d615d68168fad6dbdd24cd1541fe2ccbf77', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.181Z', 55, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.181Z","op":55,"prev_hash":"1abccc488a5d9dd28a2e8639985c6d615d68168fad6dbdd24cd1541fe2ccbf77","seq":57,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x4237f6cdd1bdfd3322d2df307726229cdf53f2cb1f3587f64665fb57c63a848a', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.181Z', 55, 'sl_9EBBT5HNJHGD1B47', 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.206Z","prev_hash":"4237f6cdd1bdfd3322d2df307726229cdf53f2cb1f3587f64665fb57c63a848a","seq":58,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\xb75c28b0228832fc0141467c5719821d44d5442c61dc1c3b7b886d6682bff0e0', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.206Z', 58, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.206Z","op":58,"prev_hash":"b75c28b0228832fc0141467c5719821d44d5442c61dc1c3b7b886d6682bff0e0","seq":59,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xef5326218e382c6e104bf9c0a0035817f2d5bbd1b6303ac639966c9de1d96144', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.206Z', 58, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.206Z","op":58,"prev_hash":"ef5326218e382c6e104bf9c0a0035817f2d5bbd1b6303ac639966c9de1d96144","seq":60,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x0dbb32ef48ce66c5b2297791ce79db4cf758f2eeffe31a4d3a23cd2f65cf21eb', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.206Z', 58, 'sl_9EBBT5HNJHGD1B47', 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.206Z","op":58,"prev_hash":"0dbb32ef48ce66c5b2297791ce79db4cf758f2eeffe31a4d3a23cd2f65cf21eb","seq":61,"slot":"sl_9EBBT5HNJHGD1B47","type":"item.created","v":1}', '\xf9b3a9bfc9e3dceb2e412869728b7a076864ab1ad9659a2256f6ed0cbc6f35d9', NULL, 'item.created', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.206Z', 58, 'sl_9EBBT5HNJHGD1B47', 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.228Z","prev_hash":"f9b3a9bfc9e3dceb2e412869728b7a076864ab1ad9659a2256f6ed0cbc6f35d9","seq":62,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\x1301df1aaa214d2e9caf21048ee6b9a007b52f57076e74144d77078760cec16e', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.228Z', 62, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.228Z","op":62,"prev_hash":"1301df1aaa214d2e9caf21048ee6b9a007b52f57076e74144d77078760cec16e","seq":63,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xaa792409a07aa6a6a422fafd982e6d0374854ea9b265a212cab0958b855ea878', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.228Z', 62, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.228Z","op":62,"prev_hash":"aa792409a07aa6a6a422fafd982e6d0374854ea9b265a212cab0958b855ea878","seq":64,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xbf8c2329dd85d8f1aef20a8d5480f9dd1257dae2e635f4594c3f968767be4015', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.228Z', 62, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.228Z","op":62,"prev_hash":"bf8c2329dd85d8f1aef20a8d5480f9dd1257dae2e635f4594c3f968767be4015","seq":65,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\xe91f733c9385fecdfec1b224c89264d4be733da6765ffdad6c7af9689067b150', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.228Z', 62, 'sl_9EBBT5HNJHGD1B47', 't3', 'r_BG6N42ERHJQGA40WHXCRW6T5DX', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.228Z","op":62,"prev_hash":"e91f733c9385fecdfec1b224c89264d4be733da6765ffdad6c7af9689067b150","seq":66,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x5346f06cf37fb404f0948cd54111c7caff0165b746c7459d7363b4de2c3c993f', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.228Z', 62, 'sl_9EBBT5HNJHGD1B47', 't3', 'r_WX2C2EVE207R95YBEF838NAN5J', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.241Z","prev_hash":"5346f06cf37fb404f0948cd54111c7caff0165b746c7459d7363b4de2c3c993f","seq":67,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.head","v":1}', '\xd8a7fcfd4bb5b753aef8cab4ab8ebcd32fd8aa2746b196876151849973f99481', NULL, 'write.head', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.241Z', 67, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.241Z","op":67,"prev_hash":"d8a7fcfd4bb5b753aef8cab4ab8ebcd32fd8aa2746b196876151849973f99481","seq":68,"slot":"sl_9EBBT5HNJHGD1B47","type":"source.recorded","v":1}', '\xc8126a6622f235292826fb8b82143dfa656a6ac60c8324de9fc198aa841abf74', NULL, 'source.recorded', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.241Z', 67, 'sl_9EBBT5HNJHGD1B47', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_057NDYA90SXN00N0X63PWCAW8W","at":"2026-12-25T09:14:00.241Z","op":67,"prev_hash":"c8126a6622f235292826fb8b82143dfa656a6ac60c8324de9fc198aa841abf74","seq":69,"slot":"sl_9EBBT5HNJHGD1B47","type":"write.base","v":1}', '\x0ebda6be060a745de43462f45ae81be60a1b1d4a90fb055ed572693eccb5efe9', NULL, 'write.base', 'ci_057NDYA90SXN00N0X63PWCAW8W', '2026-12-25T09:14:00.241Z', 67, 'sl_9EBBT5HNJHGD1B47', 't3', 'r_BG6N42ERHJQGA40WHXCRW6T5DX', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '8');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_NTSPFTYDQF7PTXF3TKX5DPPN5P');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_C5KMX17GHTT4MEF3', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_6VAX18S2XXJWFV1T', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_6ERQJGKD0875FA20', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_956N9P0JPF6WQZ80', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_956N9P0JPF6WQZ80', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_956N9P0JPF6WQZ80', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_956N9P0JPF6WQZ80', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_3S9QG5BDHDRKZACN', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_3S9QG5BDHDRKZACN', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_3S9QG5BDHDRKZACN', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_3S9QG5BDHDRKZACN', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_3S9QG5BDHDRKZACN', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_3S9QG5BDHDRKZACN', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_956N9P0JPF6WQZ80', 'conflict', 'sl_9EBBT5HNJHGD1B47', 't1', 'r_QQHSQTAT2733MES55TV3QEPG01', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_3S9QG5BDHDRKZACN', 'awaiting_confirmation', 'sl_9EBBT5HNJHGD1B47', 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'open', NULL, 58, false);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_G835B9QR7377KCKFRQPJ8M2HB7', 't1', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_057NDYA90SXN00N0X63PWCAW8W');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_XV1SKXBBFTDY6TAG4XW3CBJYQP', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL);
INSERT INTO public.principals VALUES ('ci_057NDYA90SXN00N0X63PWCAW8W', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7, NULL);
INSERT INTO public.principals VALUES ('ci_0ES41PTXGER5V0JE70PB7CW24A', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8, NULL);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_XD2RKM1SQZ9H14RY', 1, 'ci_057NDYA90SXN00N0X63PWCAW8W', NULL, '2026-12-25T09:14:00.254Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_N4FJG792DDS6KBQA', 2, 'ci_057NDYA90SXN00N0X63PWCAW8W', NULL, '2026-12-25T09:14:00.264Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-25"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_3W5YP7W9AYKB9SQ1', 3, 'ci_057NDYA90SXN00N0X63PWCAW8W', NULL, '2026-12-25T09:14:00.273Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_CQG6ACH6SA41Q7EH', 4, 'ci_057NDYA90SXN00N0X63PWCAW8W', NULL, '2026-12-25T09:14:00.281Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_Z6MR1CXJZR5HV7V7', 5, 'ci_057NDYA90SXN00N0X63PWCAW8W', NULL, '2026-12-25T09:14:00.289Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_C07BBHHJJA5EQ492', 6, 'ci_0ES41PTXGER5V0JE70PB7CW24A', NULL, '2026-12-25T09:14:00.295Z', 67, 'history', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_QT1SMZ9BX175HAEEJAJEYQFPX5"}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_40F6ADRED0RW0R8Z', 7, 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', NULL, '2026-12-25T09:14:00.302Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_XW9MYB6TYGAD9YGF', 8, 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', NULL, '2026-12-25T09:14:00.310Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_362ESCC1H7381CDG', 9, 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', NULL, '2026-12-25T09:14:00.318Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_EDFYEN3YV5AZVH0Y', 10, 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', NULL, '2026-12-25T09:14:00.326Z', 67, 'query', false, false, 'sl_9EBBT5HNJHGD1B47', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_XM2G3W7TXGHWQVJ7', 11, 'u_XV1SKXBBFTDY6TAG4XW3CBJYQP', NULL, '2026-12-25T09:14:00.334Z', 67, 'pending', false, false, 'sl_9EBBT5HNJHGD1B47', 1, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_XD2RKM1SQZ9H14RY', 0, 't1', 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_XD2RKM1SQZ9H14RY', 1, 't1', 'r_QQHSQTAT2733MES55TV3QEPG01', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_XD2RKM1SQZ9H14RY', 2, 't1', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_N4FJG792DDS6KBQA', 0, 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_3W5YP7W9AYKB9SQ1', 0, 't3', 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_3W5YP7W9AYKB9SQ1', 1, 't3', 'r_WX2C2EVE207R95YBEF838NAN5J', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_CQG6ACH6SA41Q7EH', 0, 't4', 'r_G835B9QR7377KCKFRQPJ8M2HB7', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Z6MR1CXJZR5HV7V7', 0, 't5', 'p_C5KMX17GHTT4MEF3', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Z6MR1CXJZR5HV7V7', 1, 't5', 'p_6ERQJGKD0875FA20', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_C07BBHHJJA5EQ492', 0, 't1', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_40F6ADRED0RW0R8Z', 0, 't1', 'r_ZXNF44DTWFA0QCMZRBVW328JNW', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_40F6ADRED0RW0R8Z', 1, 't1', 'r_QQHSQTAT2733MES55TV3QEPG01', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_40F6ADRED0RW0R8Z', 2, 't1', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_XW9MYB6TYGAD9YGF', 0, 't3', 'r_BG6N42ERHJQGA40WHXCRW6T5DX', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_XW9MYB6TYGAD9YGF', 1, 't3', 'r_WX2C2EVE207R95YBEF838NAN5J', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_362ESCC1H7381CDG', 0, 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_EDFYEN3YV5AZVH0Y', 0, 't2', 'e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('a7a3ba4c3a2f39631d7d3afbc7580750183f99ad06d82a67b90f478502c21f9b', 2, '2026-12-25T09:13:59.933Z', NULL);
INSERT INTO public.request_keys VALUES ('a3e644c8f5d52b85f1070d7a390292607ab0dbe92d26eccc6cc3c836777bcd54', 9, '2026-12-25T09:13:59.975Z', NULL);
INSERT INTO public.request_keys VALUES ('4bcfaf5678ebfaa04dba0400eaca4a1e566e4a2a03c71a2564ca81aec6eefcc5', 13, '2026-12-25T09:14:00.000Z', NULL);
INSERT INTO public.request_keys VALUES ('43127ce1481ec0630bba4c83598372576f4ab167ae2a777973eda70837c50419', 17, '2026-12-25T09:14:00.015Z', NULL);
INSERT INTO public.request_keys VALUES ('11ea86a43cccfd615bb65080ab437f3fbe44be22333641e0973c12dcd441eb34', 21, '2026-12-25T09:14:00.030Z', NULL);
INSERT INTO public.request_keys VALUES ('27d7b847cdebd974f1e4f70c91bb248fa639e2a0540e347c68974e5b5ab9f43d', 25, '2026-12-25T09:14:00.050Z', NULL);
INSERT INTO public.request_keys VALUES ('d107478b82d970cff1e36230634e7243d17bab5c9eb9b6a8fa32106260026e22', 29, '2026-12-25T09:14:00.067Z', NULL);
INSERT INTO public.request_keys VALUES ('1264b0f90fe6fca58b30e559d9e57b685889d8e04235a0fa6cc0d0ee16daec02', 33, '2026-12-25T09:14:00.083Z', NULL);
INSERT INTO public.request_keys VALUES ('d09ee79adffd0db507e44ea0911efb259be5c7c90a813fffff89476a90348687', 37, '2026-12-25T09:14:00.098Z', NULL);
INSERT INTO public.request_keys VALUES ('3964bdd030a05897ec1513086711e5cf9c51735d65cf337d7d9bbe19d7981d79', 41, '2026-12-25T09:14:00.116Z', NULL);
INSERT INTO public.request_keys VALUES ('c4b7e7b0494c485e46f192ee91e3fa258d71caaa63d594e9ac8f389ac8ee7e66', 45, '2026-12-25T09:14:00.132Z', NULL);
INSERT INTO public.request_keys VALUES ('a933e69e493d7ac852b05aa543d761ea52e695469b418c1c69de3131768292e5', 49, '2026-12-25T09:14:00.151Z', NULL);
INSERT INTO public.request_keys VALUES ('b666deb3dc15e870cfa4936ae298dc78e1bb476e82c1629e5f1915ae535b929e', 52, '2026-12-25T09:14:00.166Z', NULL);
INSERT INTO public.request_keys VALUES ('61d6761b435404c3bc977059fe8b76197daf1317b7b13ed255b2cb1538068894', 55, '2026-12-25T09:14:00.181Z', NULL);
INSERT INTO public.request_keys VALUES ('105607aef318c67b5ffe004d370993782443b874c314ea15abe3156b00da0dcb', 58, '2026-12-25T09:14:00.206Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_QT1SMZ9BX175HAEEJAJEYQFPX5', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_QQHSQTAT2733MES55TV3QEPG01', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_EQTCFWK3C6KHR4FXKG59EAGP6V', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_ZXNF44DTWFA0QCMZRBVW328JNW', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_G835B9QR7377KCKFRQPJ8M2HB7', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_BG6N42ERHJQGA40WHXCRW6T5DX', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_WX2C2EVE207R95YBEF838NAN5J', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_9EBBT5HNJHGD1B47', 1, 3, 'd_H4BW4H657ZR9RHV1', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_9EBBT5HNJHGD1B47', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_HWV79AS7X7N8EVX4', 'user_message', 'user_stated', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (14, 's_GWPC8M701Y6Y3T45', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (18, 's_XF5MYSG3E0BK85ZV', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (22, 's_0RTET47ZJFHVZ9Y7', 'user_message', 'user_stated', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (26, 's_82168RJQGYRSW3Z7', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (30, 's_TGPKSTFBQD526G7H', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (34, 's_XMX05W7PXQR9NCHY', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (38, 's_AD3TQY3C4RZWE00E', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (42, 's_4TWMABDK9S704QE8', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (46, 's_M5P2FYFQP1X507AB', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (50, 's_38VP0FBWNQVME2AY', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (53, 's_HH7Z9RTD7T50MG2N', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (56, 's_EAD35JNVPMQ9KQ3C', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (59, 's_WBXKEX76NXH42HFZ', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (63, 's_WADQQS3QAEEAYECK', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (64, 's_SFV5TVFYTKYM0YGS', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');
INSERT INTO public.sources VALUES (68, 's_HQ2PB35DK9QVK60N', 'api_call', 'agent_inferred', 'sl_9EBBT5HNJHGD1B47', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_QT1SMZ9BX175HAEEJAJEYQFPX5', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_EQTCFWK3C6KHR4FXKG59EAGP6V', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_ZXNF44DTWFA0QCMZRBVW328JNW', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_QQHSQTAT2733MES55TV3QEPG01', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_QQHSQTAT2733MES55TV3QEPG01', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_QQHSQTAT2733MES55TV3QEPG01', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_QT1SMZ9BX175HAEEJAJEYQFPX5', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EQTCFWK3C6KHR4FXKG59EAGP6V', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZXNF44DTWFA0QCMZRBVW328JNW', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZXNF44DTWFA0QCMZRBVW328JNW', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZXNF44DTWFA0QCMZRBVW328JNW', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZXNF44DTWFA0QCMZRBVW328JNW', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZXNF44DTWFA0QCMZRBVW328JNW', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_QQHSQTAT2733MES55TV3QEPG01', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_QQHSQTAT2733MES55TV3QEPG01', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_6AYBD95GKJBGKZ4T6Z1JTBX2C0', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_WX2C2EVE207R95YBEF838NAN5J', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_BG6N42ERHJQGA40WHXCRW6T5DX', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_WX2C2EVE207R95YBEF838NAN5J', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_WX2C2EVE207R95YBEF838NAN5J', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_WX2C2EVE207R95YBEF838NAN5J', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_BG6N42ERHJQGA40WHXCRW6T5DX', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_G835B9QR7377KCKFRQPJ8M2HB7', false, 'half of lunch', 'r_QT1SMZ9BX175HAEEJAJEYQFPX5', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_G835B9QR7377KCKFRQPJ8M2HB7', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_G835B9QR7377KCKFRQPJ8M2HB7', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_QT1SMZ9BX175HAEEJAJEYQFPX5');


--
-- Data for Name: table_activity; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.table_activity VALUES ('t5', 'sl_9EBBT5HNJHGD1B47', 41, '2026-12-25T09:14:00.116Z', 'ci_057NDYA90SXN00N0X63PWCAW8W');
INSERT INTO public.table_activity VALUES ('t1', 'sl_9EBBT5HNJHGD1B47', 45, '2026-12-25T09:14:00.132Z', 'ci_0ES41PTXGER5V0JE70PB7CW24A');
INSERT INTO public.table_activity VALUES ('t4', 'sl_9EBBT5HNJHGD1B47', 49, '2026-12-25T09:14:00.151Z', 'ci_057NDYA90SXN00N0X63PWCAW8W');
INSERT INTO public.table_activity VALUES ('t2', 'sl_9EBBT5HNJHGD1B47', 58, '2026-12-25T09:14:00.206Z', 'ci_057NDYA90SXN00N0X63PWCAW8W');
INSERT INTO public.table_activity VALUES ('t3', 'sl_9EBBT5HNJHGD1B47', 67, '2026-12-25T09:14:00.241Z', 'ci_057NDYA90SXN00N0X63PWCAW8W');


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

\unrestrict NpuPQzmivbTw670vjNQKgUieYA91KH4IYGgtibQ6nXEBbOJZqP618XnaiE4LHTK

