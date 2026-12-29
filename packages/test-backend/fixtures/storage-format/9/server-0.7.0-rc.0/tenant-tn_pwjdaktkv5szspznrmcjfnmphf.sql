--
-- PostgreSQL database dump
--

\restrict EQhIsC8Wn6uWV2WpHHTSFZzmwBXJH6VU027nW9lSgMTfxxcQWZuNRuriiAdFXJj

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
-- Name: affected_marks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.affected_marks (
    id bigint NOT NULL,
    read_id text COLLATE pg_catalog."C",
    table_id text NOT NULL COLLATE pg_catalog."C",
    target text COLLATE pg_catalog."C",
    reason text NOT NULL COLLATE pg_catalog."C",
    since_op bigint NOT NULL,
    valid_from text COLLATE pg_catalog."C",
    valid_to text COLLATE pg_catalog."C",
    lifted_by text COLLATE pg_catalog."C",
    actor text COLLATE pg_catalog."C",
    read_at text COLLATE pg_catalog."C",
    CONSTRAINT affected_marks_check CHECK (((read_id IS NULL) = (target IS NULL))),
    CONSTRAINT affected_marks_check1 CHECK (((read_id IS NULL) = ((actor IS NOT NULL) AND (read_at IS NOT NULL)))),
    CONSTRAINT affected_marks_check2 CHECK (((read_id IS NOT NULL) OR (lifted_by IS NULL))),
    CONSTRAINT affected_marks_reason_check CHECK ((reason = ANY (ARRAY['revoke'::text, 'correct'::text, 'retroactive'::text, 'plan_changed'::text])))
);


--
-- Name: affected_marks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.affected_marks ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.affected_marks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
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
    issuer text COLLATE pg_catalog."C",
    CONSTRAINT principals_kind_check CHECK ((kind = ANY (ARRAY['user'::text, 'connection'::text, 'member'::text, 'system'::text]))),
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
-- Name: artifact_shares; Type: TABLE; Schema: saveslot_app; Owner: -
--

CREATE TABLE saveslot_app.artifact_shares (
    id text NOT NULL COLLATE pg_catalog."C",
    artifact_id text NOT NULL COLLATE pg_catalog."C",
    kind text NOT NULL COLLATE pg_catalog."C",
    viewer text NOT NULL COLLATE pg_catalog."C",
    confirmed_by text NOT NULL COLLATE pg_catalog."C",
    confirmed_at text NOT NULL COLLATE pg_catalog."C",
    hash text NOT NULL COLLATE pg_catalog."C",
    content text COLLATE pg_catalog."C",
    restore_count integer NOT NULL,
    withdrawn_at text COLLATE pg_catalog."C",
    options jsonb DEFAULT '{"v": 1}'::jsonb NOT NULL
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
-- Data for Name: affected_marks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: base_sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.base_sources VALUES (11, 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_K9AJKHBPM0516SV59PH22S58DH', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_K9AJKHBPM0516SV59PH22S58DH', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_K9AJKHBPM0516SV59PH22S58DH', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_K9AJKHBPM0516SV59PH22S58DH', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_M2K7BTR5H3DGESXJQ8X28HZFDH', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_M2K7BTR5H3DGESXJQ8X28HZFDH', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_QPNV9XNNA1M3Z4ZR', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_QPNV9XNNA1M3Z4ZR', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_QPNV9XNNA1M3Z4ZR', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_QPNV9XNNA1M3Z4ZR', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_QPNV9XNNA1M3Z4ZR', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_GH3BCNW9ZJ70RECE', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_7Z8W89M9MPAX8QEM', '2026-11-02', 86, 2, 41);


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

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_7Z8W89M9MPAX8QEM', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_7Z8W89M9MPAX8QEM', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_TKZRQMWJN9QDX8M8', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_7Z8W89M9MPAX8QEM', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_TKZRQMWJN9QDX8M8', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_GH3BCNW9ZJ70RECE', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_GH3BCNW9ZJ70RECE', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_GH3BCNW9ZJ70RECE', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_7Z8W89M9MPAX8QEM', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'disputed', 'pi_C9F8H36MZSNC75M2', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'awaiting', 'pi_D90QWXH2H4VP22CP', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'ver', 41, 0, 'rd_PQ4Y5PYZGNSY63Z0');
INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'ver', 21, 0, 'rd_PQ4Y5PYZGNSY63Z0');
INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 'ver', 37, 0, 'rd_PQ4Y5PYZGNSY63Z0');
INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'ver', 55, 0, 'rd_8QQVGZMDH5F9ASJ5');
INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'ver', 67, 0, 'rd_K2MY4KWMZRTZHVCG');
INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'ver', 62, 0, 'rd_K2MY4KWMZRTZHVCG');
INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'r_M2K7BTR5H3DGESXJQ8X28HZFDH', 'ver', 49, 0, 'rd_R9X7YQFJTXRHR57C');
INSERT INTO public.last_read VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '', 'sl_QPNV9XNNA1M3Z4ZR', 'sv', 1, 0, 'rd_9Q0R0JWVSF99MEQ9');
INSERT INTO public.last_read VALUES ('ci_61AAYE1DK0NVGZF8DXB49V9PSS', '', 'sl_QPNV9XNNA1M3Z4ZR', 'sv', 1, 0, 'rd_HQ1WQBWGQCYJRBDZ');
INSERT INTO public.last_read VALUES ('ci_61AAYE1DK0NVGZF8DXB49V9PSS', '', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'ver', 21, 0, 'rd_HQ1WQBWGQCYJRBDZ');
INSERT INTO public.last_read VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', '', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'ver', 41, 0, 'rd_9ESTBGKHMH5231P6');
INSERT INTO public.last_read VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', '', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'ver', 21, 0, 'rd_9ESTBGKHMH5231P6');
INSERT INTO public.last_read VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', '', 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 'ver', 37, 0, 'rd_9ESTBGKHMH5231P6');
INSERT INTO public.last_read VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', '', 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'ver', 67, 0, 'rd_8MDB47934FFZ0P61');
INSERT INTO public.last_read VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', '', 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'ver', 62, 0, 'rd_8MDB47934FFZ0P61');
INSERT INTO public.last_read VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', '', 'sl_QPNV9XNNA1M3Z4ZR', 'sv', 1, 0, 'rd_JT8HNGD4DRH4C7YG');
INSERT INTO public.last_read VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', '', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'ver', 55, 0, 'rd_JT8HNGD4DRH4C7YG');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":9,"tenant_id":"tn_PWJDAKTKV5SZSPZNRMCJFNMPHF"}', '\x651869cefac8b51a6f1e5bf35ac7acf59c0edcd69d18f6f7a48045496aadf75f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_6NHMK0S7NGVASCV5M9KTH5SQMG"}', '\x1bcbc2ddccb10a62974b9e4694690da47265ffda9d97a17b22ecd5db26a06e79', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-29T13:28:10.129Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\xf4ade8285b51f6969d096300c438c752a9fc4467c37fe101a56e8a98aa1ec93d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"fef15ad3feb230c438ec8cc4d6956894e6266ba95f03611db5c585eac6dcbd37"}', '\x0abcf14dec6ab21b85d521fba0180e173d67a58074b6c80dcb0c740fec6bceee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_05F4MHK863PT4DG8"}', '\x5fb81312b83feb9a049e85dccfffee4374a7b2543865d5719f3d535924c89845', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_QPNV9XNNA1M3Z4ZR","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\x3d47f9226410cf72c390e24be4481fb0dce29c2125d6eeec055914eb0731a2ce', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_05F4MHK863PT4DG8","outcome":"applied","target_version":1}', '\xd58478c65a0b9f0c63b2515a94ac70d0297447d6b8065f89172f41a2afa26e9d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_05F4MHK863PT4DG8","target_version":1}', '\x37fb259dc0e41bc484689c194a9b0bb3760b1e05b4b8daf2ed1e55861e6400f4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_05F4MHK863PT4DG8","rebuilt_tables":[],"to_version":1}', '\xa76a00700a4bc108f03948e4a45d91348170d55c74080b2036152b6c71439321', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-29T13:28:10.225Z","ruleset_version":1}', '\x8325b898062b0d7ac5a5a7a25650a65ce7763832f80d733b27303496f7b8b1bc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\xb172e395a8a1ebdaec159cab60ebc76190dbd17e43996a47de097d6bf80b1d80', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-29T13:28:10.230Z","ruleset_version":1}', '\x395335fbdbabdd84e5a2be287262a2e8ed7e1a584a7685f4bf7b46467ba8a06d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_61AAYE1DK0NVGZF8DXB49V9PSS","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x19231a47c7c124f8ddf20394dcc408d4e413018a43f89904ecdbe67d6388540e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.235Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x33091eda2e8d571eb3b756163b22a295252e7011ae5b4c72257f0151cbba07f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C","table":"t1"}', '\xb57a5a8c73df9933b20fff50a73fe62fc2bdd8d3b541870da0b434557b20b362', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"daa25217d76e4a83773cc412ddee902a1038c32a15f3ce2299960bb57302c680"}', '\x4d4940bde607f2c07fe5b593c804dfa54aa6abcaffd6a0ee89b4ecb9d74aad5e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_8E5T71MDMYNB8DEK"}', '\x5e662ae5192ea5801cec939d72186bb2a9ed44622e42233a9291061d866b1394', NULL, NULL, NULL, NULL);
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
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C","sv":1,"table":"t1"}', '\xe6377e18486fc415505ca3979dc0b7cb4a06320a0180e5487d945c642910507c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_7Z8W89M9MPAX8QEM","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x3403f65f3e69f111b76f93ed6473e03c8015d1ce08e4c764a5ca735775b6980c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.265Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x887bb53a91d11b378734d88864b1fce7db1b0914db65144be3015724fd97a648', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","table":"t1"}', '\xf0d270e4cc423468335b51794403fdf8137974fded34f46375872c92017b0ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"ea22fa4a10fcf77930654705dff31dd0b51c2a8a491473ce4f05a32f3661bf46"}', '\xf493b9de2a5d5f8200b1dab789c7b0f3b4acc26d63c63297f38e8b43c08c8b2a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":"30","date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xe4116e23f72496002d2300f41dfdee5275bf900c83f75a551ee01b86c9c1e31b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_QJTZA7851H0MAWN5"}', '\xe22ffe7155dee00313a5db4a13e1bd5396acdecf144ada9c3a443de245eefc58', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","sv":1,"table":"t1"}', '\x1f1cc4cdd790150ba95061dd4e02683f15a8450e1da8185a8357075ba5560a21', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_7Z8W89M9MPAX8QEM","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x4d24d7d79780f3a993f44254aa932870ee275c0dc3eb3e92230d79dd1a720549', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.279Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x4e9973ee6d63ac50be013220131c129ffc67451b4402689faa7153c6e8c2e73e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_K9AJKHBPM0516SV59PH22S58DH","table":"t1"}', '\xcde6e323f678db0614538eb0ba9e1b90f80a90b36f1a7c1e11c78a7aa9adb2d6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"adff876e5fdba10e7fae896c0f75240b9b88d4d28a42812ba023ed1fb3f3a25a"}', '\x62ee1151d81d85905e552b5f09c2274912e9a74e59864d984f744f8a9fea1261', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":"18","date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x0e55fc88b3910ba8a49656dea290a3a318cd78900d13f5a16318006749c04b26', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_JD0FXZTNM9103G2B"}', '\x7a1c68bc2d66c504cd1d0da4eedfe073ca7ad8b30bd78b043d7abd2e87defbc2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_K9AJKHBPM0516SV59PH22S58DH","sv":1,"table":"t1"}', '\xe80e00fdaca350629341963d43579f49d070cd6e53b3a0cf85a5bddb77ed9846', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_TKZRQMWJN9QDX8M8","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xc5029f738ed284bfa03ea501f0ea8e1f3dd8058065d89cd72cdb2d4970d67e4a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.292Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x2eb2a0bbeb3d510606ce9d19f0761fd874579df7e86352a5d9e7bc309710312b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\x3bf0ad7d6fb84b17998025672b26ab2f1c5e4723028928bb42b45eb22d98525c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"d772a4cad9a446c15575bcd6dd7070cafe1045e82b04a42c6b97df2af8871fe8"}', '\x34c8b7749b6dc1b0f091e4bc7c0cdaa8823b41750ba089f354490c996bf9c015', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_8TD7D430XMZQCF4P"}', '\xb7040c9bfd3e848d985ea256b1d7479e88b7f1ad0a25a61d1845c32e34f9796c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C","sv":1,"table":"t1"}', '\xa5e4b4110af41d6254d658496d15647a4dad41578f2eb07dad9c88089210f754', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_7Z8W89M9MPAX8QEM","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x06d30e14c5e413f795d2a07a7129e3fa9b1091961a154881e1585dbe24b75006', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.311Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x56fefd2955ae5d4f7b07a73eb5c73559646cac4a8e7ee852881d1a003bad7b94', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_K9AJKHBPM0516SV59PH22S58DH","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\x97525e9ff161ca90b0df86e1f341ae8750451ce23bfccf60bf81c48f81d75530', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"c4a38ec4317fd590efd11d8b21ad1ee3b48012a675e52a963ee7a67846164d63"}', '\x2bd37eaf4c3519e35932e10a0a98d3057a56981e97ffa3b7a9061dd51d211b94', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_K9AJKHBPM0516SV59PH22S58DH","table":"household.expenses","ver":"v17.0"}', '\x5d1c6c626bad073c99c58e5c18b5af9640252c4d9e8602bcfba1b6e60fd3ad8a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HKCHKGT39DE9YZ0P"}', '\x766baf149a3968f5851a23095f7180c00b76f2dd708f11ca302db1f08efc8214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_K9AJKHBPM0516SV59PH22S58DH","sv":1,"table":"t1"}', '\x5df43a18ab22dc822d79e7ffeadb4760a99cba942de4a75daa604841a6957d53', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_TKZRQMWJN9QDX8M8","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x0c6a1824bf137164591be793035fc0c69e7fa32b4c068ad230b1afa060b9e401', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.328Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\xfd01ac8c2a38c020c02521433382894e76f71baccc24373964b1dae461bd91f2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","table":"t1"}', '\xa58e42509b181947e7f79b3deb400f32cc92881ba1593790424c7ab86141058d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"c0d74dbaefec225b7233c4673f87acbacb0263a4a6df913a61c96aa03c4a56a5"}', '\x07583258e6ddb47c6389023a078f0567cc055e23fb6474417e22a1913d2edac6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":"9","date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x009ccdda3b9466c35783de235fa438df7d5c6832043c7a5279f8ca7acca1aa9e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_5AHQ48BVHN82E24V"}', '\xc3f9e4a5d14376023e20ef11d9c2da3448c76c342bfec70cfa130e87daab4fac', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","sv":1,"table":"t1"}', '\x1db30da7d6218ed8fe004a1e504977a19f3d556592f8e872fc37a13161d12107', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_GH3BCNW9ZJ70RECE","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xd5b6835e884eecfe08ebc82350405f0c52ecb54051cda64cc68097dc9fbf0777', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.341Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x2a0d9b9cd628adabcc74b20c86c5031a628bdbcae713bdf11bdbe561d372c95c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\xc35574ebdb2df4184596986feeec80b623630640a38fbfbfa89e9afea4814625', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"c2fa5c5ac23f09cbbb59b35ad14dcf9580492a026cfead7e0f0aa6e2d5c72226"}', '\x9cf698cc17819a0dad137acc66646b2f1f1a4f194eb60d8fb2cb5f28a0368fd3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","table":"household.expenses","ver":"v29.0"}', '\xed349b2eabaf0adbac8bf215a9dab084cbfeb785aec241dee4ba6285c8c2d23f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_3TW97T7AS5GNX51B"}', '\x766dadb1a4d9dab61fbf0636dd0878d1bdbb7925f147dea3cd080dad3e4dc25d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","sv":1,"table":"t1"}', '\xd62919d93ef6ded4d64618b75e5b2459e30c06c97ee6bb04b3a4cf6031793131', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_GH3BCNW9ZJ70RECE","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x1a4617097396533bd9e0c26fbddc38fc09b3028eb022db98b7a4fcff7d3acfda', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.359Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x820c9fd8334321fd4ed05e194f8b41675c2cc4225b80a6e516add282384f3db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","table":"t1"}', '\x1392361fc33b5d2aa0642896f20d5766274e125cd76fa983804e57ad88c0e394', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"924179e2be0796333dffe1a3f4fafa1d2ba56b932066921a0aff8a553a7381db"}', '\x9718165be9af9c391d9f32083cbb6d0668c101b381a047bd13b32c463abdc317', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","table":"household.expenses"}', '\xa66a8ac79eb17e9122d50fe7cee60bc2fd188dd6d42e32aa404b78066c6fe693', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HV1RPJ9K5YFMXX0Q"}', '\xb67662acf45ccd83e915759f83eb80e1ee046e09051db4e977577caa14084668', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_SRN3EPT3MQ6JTTC90JN940G9FP","sv":1,"table":"t1"}', '\xd62919d93ef6ded4d64618b75e5b2459e30c06c97ee6bb04b3a4cf6031793131', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_GH3BCNW9ZJ70RECE","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xeb7adb6cf11a6995bb83dc5da2a0e0b7a363cda6587e431fe7a3c097d5fa280f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.382Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x565d22eecf8cfcbcb9fecd51ab2542322e6bcc7b1ba3eef0795c6b3ed7f5eed8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\x08ce87507c2773e6dad5c4887fb41067139ce93af3369d76638a5138845694a9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"e5e0c4d658aef4f8906c7ab7d79a2e54806b3c2710ba7af322bc821a149dc3c9"}', '\x19ae81484948a6fda4080e5eb31fcec594e91ac372a5a458c7b02c5881bd8bb6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","set":{"amount":"32"},"table":"household.expenses","ver":"v13.0"}', '\xe4afb13a926d9ab0e45e1abe4d13f1f74f323ba471c6c866bd504b057f764a54', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_72EKS5YHH9PX88V5"}', '\x9f6f688487ac7f204011e0ff8334ec8637e72ebc0d4d19ee4efe1c258113b2ba', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","sv":1,"table":"t1"}', '\x7181577178fe4693575438f2214964a40e48000ff626b94b692797e97cc013a0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_7Z8W89M9MPAX8QEM","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x0aaade191618384e7ff5581852cd4d67e05379eedf9c75ea8f1dd308669e3e9f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.401Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\xcc2a01dec01355bc1bb4eb1c11ffa660ebd2496292509a04e260a901c4f4a331', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\x4f3f35632df0dffb95d9aed37e8c1444cd21f09fd6f88cb07d1b64e17955888d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"aeda8bc57709b21d355eb6981b93fc8ae1ebd9e16d946379ef70fc8d3e6b67d2"}', '\x3f39d392862075179f521f7a9298bc2f4007ce4b5a492c551cef428d02b725ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","set":{"amount":"35"},"table":"household.expenses","ver":"v13.0"}', '\x690bdd0717d6369bc9707532ca5a71d8e5e28fb3b3c125e72ce2b6260908b774', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ZG27FNQ912DYX8ME"}', '\x94aabb35a0bb43634c4fc2433adc34d1b8496cdeb899ee75a3c940e4cbdbf8d9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","sv":1,"table":"t1"}', '\x7181577178fe4693575438f2214964a40e48000ff626b94b692797e97cc013a0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_C9F8H36MZSNC75M2","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_C7VKNDK5VNBM7EX446P8DDDHEA","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x6fcf6db95165bfa72afae0e3f0878e327831e5e438364a2ed50ab834846413a6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.431Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x80c73c76c974ee15c5ee6461a63a0ff643135515507b67beb224f2667bd10564', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\x26babcf953bb4c3cf628c540244805322a65f80a55795c4d768410e53e1a2880', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_GJ27QGEC9NJJE3NY9B6K1XNC2C"', '\x5d286138aeb402aa0d304d3161da09b7240d9c3a564bc391647a490783ed73af', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_M2K7BTR5H3DGESXJQ8X28HZFDH","table":"t4"}', '\x7374b05c0585a77e69e25b71089eec1514db1676c394da7e991ac15a3fc735ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"a3d5ed95c4923e89f67b2fd9f16dd620825876435ad0473fd6b45e6fa94e283a"}', '\x1d7068f214063b7a3e97759938077b1db2145430ef2f4f08265e534300c70768', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C","note":"half of lunch"},"table":"household.refunds"}', '\xeef34d71b0c12d7eaf922079a31a7cbf7ebca11509d60ee34db2a066bc3d5024', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_DDR666RGZPTQAVAR"}', '\x9579a4585f66b7a6a679f98306ea7480c9f0854d6b392f28b45649bac112fb5c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C"}', '\x0f1fa1925dec59053f8a60103bd61f5ae76db5035b11a39b8fff301919f6fb2d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_M2K7BTR5H3DGESXJQ8X28HZFDH","sv":1,"table":"t4"}', '\xf2d5645d9e5bcbb91fdb13d994ca9cd142c261bae474c654cb3e29a3b0022eae', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.458Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x2bd02b900e39110f79579c674970c3221de864af6205d87c4a48cc75b97a9c00', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_NQ63EQ0WHKG44EZVKY7278T6JF","intent":"update","table":"t2"}', '\x0deb6523328d66cb9d2bd6fab5262deb00dcde81d24b82df849f3aa7ebbd5b37', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"d638281e62c9e7fa410f6d431a3a686229aa2e1bfacc0dab90efc36b9c4f83aa"}', '\xfe389fc85f2c42e9c2f4dccf9ee5153cba5c22e59d4b022757bd0b53b6763536', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"5000"},"table":"household.budgets","valid_from":"2026-10-01"}', '\x27b8ce9518219104e26a362b10a1431843d94fda9f6690df7acd07573eefc1b4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_5TT03KSS8PWZGRBM"}', '\xaa0f00e5d455d4653bf2b9c1315eb79cda348029f71442d572f9009a5b2825dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_NQ63EQ0WHKG44EZVKY7278T6JF","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x84505b0f562ef9c2cd1823e781cab5a0395e3d825a8b954a9d2f69c6b358f7e1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.481Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x16830c2027fed77fcffacd27592b208d7baab76272d41e92f98022d913c449f3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_NQ63EQ0WHKG44EZVKY7278T6JF","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\x9d40811588191861920cf08361efcd83fd6a9f8ef3826485b2fc5fb320ee1e01', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"fdde633d740b2d0a2861da4370160c717bbad078ee9f97a34de94d54985ca4cd"}', '\xb83e951cb0c76ab224fc29fa8ad77c1b610235c2dea0502467cbb6ba6ec0272b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4000"},"table":"household.budgets","valid_from":"2026-11-10"}', '\x8a9ee4c14f115f389c182df3645cc40bb2619d965665ad7acefaca62571f35cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_KXZ70B07XRCSB065"}', '\x1f4e7ebc850a06a5a44886b43434d9ace0cb2853e281217d6674d6cfb1062838', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_NQ63EQ0WHKG44EZVKY7278T6JF","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x52bff330b49bdeed02c653d67ef2397f1c93adc1635ced6538f9daa2d5f53ee6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.499Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x6b624fdb2889709c8a75f76e2a8d614512bffa3c743cccf741dc20dde972eec7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_NQ63EQ0WHKG44EZVKY7278T6JF","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\xb9e1c8300eae0fe93c3bf90376e11b00c5ebe49c15497ddf497af5661dcbc326', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"76112574ba5e2d80e8425b395f0d28b86d3d0fa420001f15062a152f9bd453fa"}', '\x37c7dc9badae0627e4cffaf0fbb7e810b70ffd116734d39b330d0635127132b2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4500"},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xad2957d683a9a99425c5260bc7e99c5e94f8967cf5362ab71120c15b1748e8a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Z80D3Q6K7MHB9JY4"}', '\x69fb8f21634ff3d32cb26f116126f6c6cd1e9a86226f3752ed25eea5b34815d8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_NQ63EQ0WHKG44EZVKY7278T6JF","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x52bff330b49bdeed02c653d67ef2397f1c93adc1635ced6538f9daa2d5f53ee6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\xa0171b6690f146e0789bac541c3aa3c2bcea963db2fd4a5f05318b36afadc0f4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_NQ63EQ0WHKG44EZVKY7278T6JF","item":"pi_D90QWXH2H4VP22CP","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\xb3be3226c2f78e504519776a5c8b283245bc8a6a3c614eff5717c92b9a75231e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.519Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x68b106e1f82f76ebde1bd25e499dc0e55cf07186c55e18fe5e587406a1e8af33', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_53VP2VDNVP2QVH2RBV8GDYJT4C","table":"t3"}', '\x95825a505603a7ca656857327391f2d36eaee9b78482ea3c4921b1c8b731f7e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF","table":"t3"}', '\x2e2749d60279811e50b40c9e26d9215702c7ce446da071a7d74e6c0a38bde8e6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"10"},"table":"household.rides"}', '\x679f1bb2494de733d43b0d2e83fc2e0fc3f7a6786dccd70c6a68dc520357b3f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_7C8P41SGFVS294G7"}', '\x3e41bb17fc90b652799d007f41e96b85e46f2bdc66b134070d503c00a181d37d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":"21"},"table":"household.rides"}', '\xdb171c4ca4c25003f0bf53ede2a728288bfd70bd0e8efe03d1f569d27462a773', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_KMQ9ZG5NT5NQS6S9"}', '\x4a0b9534447b2dcb75bb784985d878365b58a66ae55d790668e1b25292c2e20c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_53VP2VDNVP2QVH2RBV8GDYJT4C","sv":1,"table":"t3"}', '\x22624c7df5bbaae0575da91343be8073fa8644002372377932d00ae3f56276e7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF","sv":1,"table":"t3"}', '\x8a67666ea4af1fbe3f4388cac6fbf1ee9262411d4c9f72e4696df3563c67309d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:10.539Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x6fe6ffd3743f70d9f1cf79afed170b9482858ef84955ab9873069220cb6a5eb5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_53VP2VDNVP2QVH2RBV8GDYJT4C","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\x346261399cb30673a1fcb2d97f60d6f01f6849237e4e517bcf9a1c2502790127', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"12"},"table":"household.rides"}', '\x78d2e9e44aecdf97b45b5d9dcaacaed0ecfdf6d1d34e22443d9c7809a572570b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ZY6X5103Q2BJPPQX"}', '\xb858e6cfd78160a5f53892779bde358134346052bbce65374ff98db90fa7caf2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_53VP2VDNVP2QVH2RBV8GDYJT4C","sv":1,"table":"t3"}', '\x068fd8bc93579470176cee520fafdd1cceef7a61c1d5180cca37c2e17d4ec8d6', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:09.439Z","node_id":"n_XQ2S86NHZTSFZY083YNG1BXYQR","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\xbbc7b319f2041d25dd79a2d5b33d54a9a3a49c20a36112fc56aa16d295b7d3cc', NULL, 'tenant.genesis', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:09.439Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:10.129Z","prev_hash":"bbc7b319f2041d25dd79a2d5b33d54a9a3a49c20a36112fc56aa16d295b7d3cc","seq":2,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"schema.draft_submitted","v":1}', '\x289ca40ca91deb8d839bb29cc7a7ed30152a4f33a995f4a516216393d7ea6cfe', NULL, 'schema.draft_submitted', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:10.129Z', 2, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:10.129Z","op":2,"prev_hash":"289ca40ca91deb8d839bb29cc7a7ed30152a4f33a995f4a516216393d7ea6cfe","seq":3,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"schema.compiled","v":1}', '\x2b6fa6ae62de7d16bdaae192ba85e6ae65def8247ad399a85d3a3b1ae954005e', NULL, 'schema.compiled', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:10.129Z', 2, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:10.129Z","op":2,"prev_hash":"2b6fa6ae62de7d16bdaae192ba85e6ae65def8247ad399a85d3a3b1ae954005e","seq":4,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"schema.confirmed","v":1}', '\xdc0fb15641fc65c713308dc7894706a484f9a5a0af6882ef4e935c5ac592ad4e', NULL, 'schema.confirmed', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:10.129Z', 2, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:10.129Z","op":2,"prev_hash":"dc0fb15641fc65c713308dc7894706a484f9a5a0af6882ef4e935c5ac592ad4e","seq":5,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"slot.policy_set","v":1}', '\x575342f9d3d71078fb26f7d46a5954bff5906486c58150afd2ac5444a322a6e2', NULL, 'slot.policy_set', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:10.129Z', 2, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:10.129Z","op":2,"prev_hash":"575342f9d3d71078fb26f7d46a5954bff5906486c58150afd2ac5444a322a6e2","seq":6,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"schema.switched","v":1}', '\x9dcd649eac77190df1f1694d62c12e4fb086233520265e19ca2d53766cee0319', NULL, 'schema.switched', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:10.129Z', 2, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:10.225Z","prev_hash":"9dcd649eac77190df1f1694d62c12e4fb086233520265e19ca2d53766cee0319","seq":7,"type":"principal.registered","v":1}', '\x5f2a51332f77a62521d2c8a5919b236104902dcf9f8b4a0060e318faa3d29ef7', NULL, 'principal.registered', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:10.225Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_6NHMK0S7NGVASCV5M9KTH5SQMG","at":"2026-12-29T13:28:10.230Z","prev_hash":"5f2a51332f77a62521d2c8a5919b236104902dcf9f8b4a0060e318faa3d29ef7","seq":8,"type":"principal.registered","v":1}', '\xb49b4db049ef81e458721b0751a47f34f0e8ef38ddb5f49e8f0d3665399a0993', NULL, 'principal.registered', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', '2026-12-29T13:28:10.230Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.235Z","prev_hash":"b49b4db049ef81e458721b0751a47f34f0e8ef38ddb5f49e8f0d3665399a0993","seq":9,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\xf6f9ba4b097668981df86f22e1b6ac0cb7b48cb222d5b202c77fce7af1997eeb', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.235Z', 9, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.235Z","op":9,"prev_hash":"f6f9ba4b097668981df86f22e1b6ac0cb7b48cb222d5b202c77fce7af1997eeb","seq":10,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xdcd431675869eba830098d278fc734838ca4ff91affe123d585a9b230fc7ea9b', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.235Z', 9, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.235Z","op":9,"prev_hash":"dcd431675869eba830098d278fc734838ca4ff91affe123d585a9b230fc7ea9b","seq":11,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\xd799329a40c4899ec3c3b4f9f5c1aea005d8b5155a93606dddc59372bfea6a84', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.235Z', 9, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.235Z","op":9,"prev_hash":"d799329a40c4899ec3c3b4f9f5c1aea005d8b5155a93606dddc59372bfea6a84","seq":12,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\x7c69d44dccd05cc88e9b1d1bd2bcec623aecfdc2fb571c02e2c977c4f45419d8', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.235Z', 9, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.265Z","prev_hash":"7c69d44dccd05cc88e9b1d1bd2bcec623aecfdc2fb571c02e2c977c4f45419d8","seq":13,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x22510eaaf2832e2fa6b88253f504ddcd9ca511e20a904f373932bc4b2e29e978', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.265Z', 13, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.265Z","op":13,"prev_hash":"22510eaaf2832e2fa6b88253f504ddcd9ca511e20a904f373932bc4b2e29e978","seq":14,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x48788de6a3615e44f11429daaf14156da6e85f65074372bf033ccf8ccc330393', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.265Z', 13, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.265Z","op":13,"prev_hash":"48788de6a3615e44f11429daaf14156da6e85f65074372bf033ccf8ccc330393","seq":15,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x2a6de2ce5932f4b820216b9eb96bb0b27013217a99addbc0204d4ae75b764828', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.265Z', 13, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.265Z","op":13,"prev_hash":"2a6de2ce5932f4b820216b9eb96bb0b27013217a99addbc0204d4ae75b764828","seq":16,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\xb730b7881de22b8cc3df0fa3a38fe0a4d4a55fca10fc76bedb1e2810b3f754b7', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.265Z', 13, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.279Z","prev_hash":"b730b7881de22b8cc3df0fa3a38fe0a4d4a55fca10fc76bedb1e2810b3f754b7","seq":17,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x5c08bf9061b3630dfec1502b6ec6c0d3d73b2c3d8afe4487bd2a1578fa95fc25', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.279Z', 17, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.279Z","op":17,"prev_hash":"5c08bf9061b3630dfec1502b6ec6c0d3d73b2c3d8afe4487bd2a1578fa95fc25","seq":18,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x923deb495eeace4797916a98249564a10b35b59df64fec2d959e4acbf7db3d7b', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.279Z', 17, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.279Z","op":17,"prev_hash":"923deb495eeace4797916a98249564a10b35b59df64fec2d959e4acbf7db3d7b","seq":19,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\xc9f175dfd1957dda2e92f630d5c2f845c37ae5d65d2b82d6bf0b8682b704e0ca', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.279Z', 17, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_K9AJKHBPM0516SV59PH22S58DH', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.279Z","op":17,"prev_hash":"c9f175dfd1957dda2e92f630d5c2f845c37ae5d65d2b82d6bf0b8682b704e0ca","seq":20,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\x8d39eb01191e0c62c11a34b0463be28291e967212725ac0f6b94784459a813f2', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.279Z', 17, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.292Z","prev_hash":"8d39eb01191e0c62c11a34b0463be28291e967212725ac0f6b94784459a813f2","seq":21,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\xf4ffd80bc7aa46076696e8452823ea0376004170de3d8e4bfeca007f5fe5c496', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.292Z', 21, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.292Z","op":21,"prev_hash":"f4ffd80bc7aa46076696e8452823ea0376004170de3d8e4bfeca007f5fe5c496","seq":22,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xf42d6a259db9fa9b14fc8cf76979982d1dde92b66a5dfb2d0e18ebe0ab882a27', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.292Z', 21, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.292Z","op":21,"prev_hash":"f42d6a259db9fa9b14fc8cf76979982d1dde92b66a5dfb2d0e18ebe0ab882a27","seq":23,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\xf4c617257b7096af9f9d5c19c3010a7b17efa4a3e43822d895f119b8f85953b0', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.292Z', 21, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.292Z","op":21,"prev_hash":"f4c617257b7096af9f9d5c19c3010a7b17efa4a3e43822d895f119b8f85953b0","seq":24,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\xa7df780308d702f460c9bafbd063997ce5aef2592f5719a06e50cdeeac5cabfb', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.292Z', 21, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.311Z","prev_hash":"a7df780308d702f460c9bafbd063997ce5aef2592f5719a06e50cdeeac5cabfb","seq":25,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x0e4195cd8b7972fe1f0be962388d38f66a78fd3501e972be45e7fcfd130d67b9', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.311Z', 25, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.311Z","op":25,"prev_hash":"0e4195cd8b7972fe1f0be962388d38f66a78fd3501e972be45e7fcfd130d67b9","seq":26,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x82f1c992da7abc0c05cb12ae57656494e402720d8788ad730915cf90b69cf2c4', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.311Z', 25, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.311Z","op":25,"prev_hash":"82f1c992da7abc0c05cb12ae57656494e402720d8788ad730915cf90b69cf2c4","seq":27,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x4da8454ad3d2757140cab3f6284e553e0fa3d79eed69286d8f8a525f84814101', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.311Z', 25, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_K9AJKHBPM0516SV59PH22S58DH', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.311Z","op":25,"prev_hash":"4da8454ad3d2757140cab3f6284e553e0fa3d79eed69286d8f8a525f84814101","seq":28,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\x9b4f06e6ca6f36cdb6f1fab38eeeecdbaf7f18632c241262f5501abe685904c8', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.311Z', 25, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.328Z","prev_hash":"9b4f06e6ca6f36cdb6f1fab38eeeecdbaf7f18632c241262f5501abe685904c8","seq":29,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x5fe27b7ba485db4ef7c2a7d2e4439392c15d23c0fef6af0f7aad092d26dae0bb', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.328Z', 29, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.328Z","op":29,"prev_hash":"5fe27b7ba485db4ef7c2a7d2e4439392c15d23c0fef6af0f7aad092d26dae0bb","seq":30,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xcbc2204fd4e5660cf6a1cd480f5bce650f65ccc665bde3e90974dc3edc3ebf31', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.328Z', 29, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.328Z","op":29,"prev_hash":"cbc2204fd4e5660cf6a1cd480f5bce650f65ccc665bde3e90974dc3edc3ebf31","seq":31,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x28d769a3b7a6d72238cc788c6c9c5c921adee8353aa7ee9769dff3583761db08', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.328Z', 29, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_SRN3EPT3MQ6JTTC90JN940G9FP', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.328Z","op":29,"prev_hash":"28d769a3b7a6d72238cc788c6c9c5c921adee8353aa7ee9769dff3583761db08","seq":32,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\xcd81ca147d4bf0295f9913a9e700a1b85610cf7d5b75c56b7687305c5cb18afb', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.328Z', 29, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.341Z","prev_hash":"cd81ca147d4bf0295f9913a9e700a1b85610cf7d5b75c56b7687305c5cb18afb","seq":33,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x0083e6eecec16fb1a165386860cf3ad3431eca6608c804f04ae7401ee118e938', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.341Z', 33, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.341Z","op":33,"prev_hash":"0083e6eecec16fb1a165386860cf3ad3431eca6608c804f04ae7401ee118e938","seq":34,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xce11d57be15c34e6264e3be3912e92a72e74a7b2c5525f91e06f4a15ee3f1b9c', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.341Z', 33, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.341Z","op":33,"prev_hash":"ce11d57be15c34e6264e3be3912e92a72e74a7b2c5525f91e06f4a15ee3f1b9c","seq":35,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x7cf545a69ed85abc7d37c7b940d6960b5d59c0ea5b186b8ca1024d6768149dab', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.341Z', 33, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_SRN3EPT3MQ6JTTC90JN940G9FP', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.341Z","op":33,"prev_hash":"7cf545a69ed85abc7d37c7b940d6960b5d59c0ea5b186b8ca1024d6768149dab","seq":36,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\x4f8ba329b11b3cf6a1daaf6be93c8cf9a0aab1cbadeb73fcabe5f1eb13f61587', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.341Z', 33, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.359Z","prev_hash":"4f8ba329b11b3cf6a1daaf6be93c8cf9a0aab1cbadeb73fcabe5f1eb13f61587","seq":37,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\xa8bcaf8900509c941d523089b5b6c4c6f738f26e36e8eab79d30b8394cc70de8', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.359Z', 37, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.359Z","op":37,"prev_hash":"a8bcaf8900509c941d523089b5b6c4c6f738f26e36e8eab79d30b8394cc70de8","seq":38,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xe28d8731313403174dbd97ff8274c96decc9cdc21960006e4568f6cbdb97004b', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.359Z', 37, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.359Z","op":37,"prev_hash":"e28d8731313403174dbd97ff8274c96decc9cdc21960006e4568f6cbdb97004b","seq":39,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\xed3369f54c2683d1da2c70abdb4308baad406464df04e6ffbec02d2ff428b360', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.359Z', 37, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_SRN3EPT3MQ6JTTC90JN940G9FP', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.359Z","op":37,"prev_hash":"ed3369f54c2683d1da2c70abdb4308baad406464df04e6ffbec02d2ff428b360","seq":40,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\xf21b59d7e523fac914b32a268b11e6ff84834e6ec94ef1239708665557e52f07', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.359Z', 37, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.382Z","prev_hash":"f21b59d7e523fac914b32a268b11e6ff84834e6ec94ef1239708665557e52f07","seq":41,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x697d58b82f29cf9600ecb6e33b7fccaf2766973581bdfbc59e861c2564606b25', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.382Z', 41, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.382Z","op":41,"prev_hash":"697d58b82f29cf9600ecb6e33b7fccaf2766973581bdfbc59e861c2564606b25","seq":42,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xcb79c7df9619d08aff109ec7c24d6cad629be36259a60a6b448c373913966706', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.382Z', 41, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.382Z","op":41,"prev_hash":"cb79c7df9619d08aff109ec7c24d6cad629be36259a60a6b448c373913966706","seq":43,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\xf1b1f11bf9c761ec4672ce3458133ef1c85397909a60af2b01230f7449a504a5', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.382Z', 41, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.382Z","op":41,"prev_hash":"f1b1f11bf9c761ec4672ce3458133ef1c85397909a60af2b01230f7449a504a5","seq":44,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.derived","v":1}', '\x7bd129e368ccc289bb1645cde4002437868cee97ec525266d37eb0bd96bb0fc2', NULL, 'write.derived', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.382Z', 41, 'sl_QPNV9XNNA1M3Z4ZR', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_61AAYE1DK0NVGZF8DXB49V9PSS","at":"2026-12-29T13:28:10.401Z","prev_hash":"7bd129e368ccc289bb1645cde4002437868cee97ec525266d37eb0bd96bb0fc2","seq":45,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x141341c17b9eb011fa2210da17ed98b38812344bce7f2e3f9009139c59a64490', NULL, 'write.head', 'ci_61AAYE1DK0NVGZF8DXB49V9PSS', '2026-12-29T13:28:10.401Z', 45, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_61AAYE1DK0NVGZF8DXB49V9PSS","at":"2026-12-29T13:28:10.401Z","op":45,"prev_hash":"141341c17b9eb011fa2210da17ed98b38812344bce7f2e3f9009139c59a64490","seq":46,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x6623de46a439e9d4fef9bc866f1ddbf7f344505b5524dd2563e220e59a3762ac', NULL, 'source.recorded', 'ci_61AAYE1DK0NVGZF8DXB49V9PSS', '2026-12-29T13:28:10.401Z', 45, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_61AAYE1DK0NVGZF8DXB49V9PSS","at":"2026-12-29T13:28:10.401Z","op":45,"prev_hash":"6623de46a439e9d4fef9bc866f1ddbf7f344505b5524dd2563e220e59a3762ac","seq":47,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x1663c6aff5876e422df5e043c5b3bdae30b466cf4757c65e6136b26cf1521eb7', NULL, 'write.base', 'ci_61AAYE1DK0NVGZF8DXB49V9PSS', '2026-12-29T13:28:10.401Z', 45, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_61AAYE1DK0NVGZF8DXB49V9PSS","at":"2026-12-29T13:28:10.401Z","op":45,"prev_hash":"1663c6aff5876e422df5e043c5b3bdae30b466cf4757c65e6136b26cf1521eb7","seq":48,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"item.created","v":1}', '\xe9ecf0e59218d1030beff6f42d8a08d07c9cf9ef3ab41cd9045eae0a72649d93', NULL, 'item.created', 'ci_61AAYE1DK0NVGZF8DXB49V9PSS', '2026-12-29T13:28:10.401Z', 45, 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.431Z","prev_hash":"e9ecf0e59218d1030beff6f42d8a08d07c9cf9ef3ab41cd9045eae0a72649d93","seq":49,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x89a808550ac5d6d4ed28a1cd2ff0dc3a901568d73dbcbd6ad46f3cd654e84d0c', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.431Z', 49, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.431Z","op":49,"prev_hash":"89a808550ac5d6d4ed28a1cd2ff0dc3a901568d73dbcbd6ad46f3cd654e84d0c","seq":50,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x0dc8158ab7b2aba74bfc9d626a10841c25dfdbf3a160b3fa1b3a4f806e69ee1e', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.431Z', 49, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.431Z","op":49,"prev_hash":"0dc8158ab7b2aba74bfc9d626a10841c25dfdbf3a160b3fa1b3a4f806e69ee1e","seq":51,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x767bc48934a8d5f1300875a741413b8ae8aa7496e3b69b2b8aa7c7c0f60fbd49', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.431Z', 49, 'sl_QPNV9XNNA1M3Z4ZR', 't4', 'r_M2K7BTR5H3DGESXJQ8X28HZFDH', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.458Z","prev_hash":"767bc48934a8d5f1300875a741413b8ae8aa7496e3b69b2b8aa7c7c0f60fbd49","seq":52,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x509658bd0668c2488ad07dad4e10d3ff2188632c1437125f99de32aa701140b7', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.458Z', 52, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.458Z","op":52,"prev_hash":"509658bd0668c2488ad07dad4e10d3ff2188632c1437125f99de32aa701140b7","seq":53,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xe67bbce9946648184c5dc18bcb7ad36fada24f29d06f563a28c6b1e7864c7d0b', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.458Z', 52, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.458Z","op":52,"prev_hash":"e67bbce9946648184c5dc18bcb7ad36fada24f29d06f563a28c6b1e7864c7d0b","seq":54,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x0d84c07d9a09b0ca5c4b04142a79f09f680cf1702d729b7343680aff60e4d9f8', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.458Z', 52, 'sl_QPNV9XNNA1M3Z4ZR', 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.481Z","prev_hash":"0d84c07d9a09b0ca5c4b04142a79f09f680cf1702d729b7343680aff60e4d9f8","seq":55,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\xe6c38f520a29474811ed88d0d1222663c26ccb1d0a1e54f3a0960bd19e4440b7', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.481Z', 55, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.481Z","op":55,"prev_hash":"e6c38f520a29474811ed88d0d1222663c26ccb1d0a1e54f3a0960bd19e4440b7","seq":56,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x7d4dfa28d01f9d2824c99b8ec89024a0b1575fd6ca12195596130eef2cbfe55c', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.481Z', 55, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.481Z","op":55,"prev_hash":"7d4dfa28d01f9d2824c99b8ec89024a0b1575fd6ca12195596130eef2cbfe55c","seq":57,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x7a3a5d74a3fada55e6ac6ca94dacc9de8fc3c4e9218afd850fd2f92469c3d92c', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.481Z', 55, 'sl_QPNV9XNNA1M3Z4ZR', 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.499Z","prev_hash":"7a3a5d74a3fada55e6ac6ca94dacc9de8fc3c4e9218afd850fd2f92469c3d92c","seq":58,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x47e0ae1beebc565c7418c27407fa2474b4dacca7d0582ba4b1e12e42add9fb88', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.499Z', 58, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.499Z","op":58,"prev_hash":"47e0ae1beebc565c7418c27407fa2474b4dacca7d0582ba4b1e12e42add9fb88","seq":59,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\xfa2c82de30af2a1e9cec47edf20b0d060ed80fb80c4b4e4ffb94906434f92838', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.499Z', 58, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.499Z","op":58,"prev_hash":"fa2c82de30af2a1e9cec47edf20b0d060ed80fb80c4b4e4ffb94906434f92838","seq":60,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\xc8bb002ed3dd2441d0109249a9fe54713ef90e5247c8e6d7ec135d454a3ee5f3', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.499Z', 58, 'sl_QPNV9XNNA1M3Z4ZR', 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.499Z","op":58,"prev_hash":"c8bb002ed3dd2441d0109249a9fe54713ef90e5247c8e6d7ec135d454a3ee5f3","seq":61,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"item.created","v":1}', '\x7d443c9f946ae60d3cf9530db326d8b8d55cdfcedece4a55bc47ba6beacca42c', NULL, 'item.created', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.499Z', 58, 'sl_QPNV9XNNA1M3Z4ZR', 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.519Z","prev_hash":"7d443c9f946ae60d3cf9530db326d8b8d55cdfcedece4a55bc47ba6beacca42c","seq":62,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x434d272f9186bc745b5aa4e90876e100e433a0b3506d3d14e59549e25ddbe776', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.519Z', 62, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.519Z","op":62,"prev_hash":"434d272f9186bc745b5aa4e90876e100e433a0b3506d3d14e59549e25ddbe776","seq":63,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x30d36cb9590ce3dc36b74c856383587c49347bc897d49ba10e3a168555c3e61a', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.519Z', 62, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.519Z","op":62,"prev_hash":"30d36cb9590ce3dc36b74c856383587c49347bc897d49ba10e3a168555c3e61a","seq":64,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x08c0538d83ee6ce2fc28449103fa239440d17c7248de2494bbc9645f2ebbfd05', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.519Z', 62, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.519Z","op":62,"prev_hash":"08c0538d83ee6ce2fc28449103fa239440d17c7248de2494bbc9645f2ebbfd05","seq":65,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x71f7537ae5e25afdd2c71446734fe9ac529e2aa2d02082bd7c1ee1df36e0453c', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.519Z', 62, 'sl_QPNV9XNNA1M3Z4ZR', 't3', 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.519Z","op":62,"prev_hash":"71f7537ae5e25afdd2c71446734fe9ac529e2aa2d02082bd7c1ee1df36e0453c","seq":66,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x2b138fd224906bd8c63e8b7309650dae284076817227b617522ffd7cf4e07c6c', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.519Z', 62, 'sl_QPNV9XNNA1M3Z4ZR', 't3', 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.539Z","prev_hash":"2b138fd224906bd8c63e8b7309650dae284076817227b617522ffd7cf4e07c6c","seq":67,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.head","v":1}', '\x6be008967937313232cf22f8d52ad47133b85276ae54d06836b7cdbd4466e016', NULL, 'write.head', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.539Z', 67, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.539Z","op":67,"prev_hash":"6be008967937313232cf22f8d52ad47133b85276ae54d06836b7cdbd4466e016","seq":68,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"source.recorded","v":1}', '\x308286da8cc7f361dd1459a4e7ea34628b4d2be134f56c07e598cce4ae9824a8', NULL, 'source.recorded', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.539Z', 67, 'sl_QPNV9XNNA1M3Z4ZR', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_3VA2KXWWYZHWYD9PE01E4CFG9H","at":"2026-12-29T13:28:10.539Z","op":67,"prev_hash":"308286da8cc7f361dd1459a4e7ea34628b4d2be134f56c07e598cce4ae9824a8","seq":69,"slot":"sl_QPNV9XNNA1M3Z4ZR","type":"write.base","v":1}', '\x1b47fae6ea6f594ea12b247d92ddb522336ca1056a90acdf9beb23bc2074cd9f', NULL, 'write.base', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', '2026-12-29T13:28:10.539Z', 67, 'sl_QPNV9XNNA1M3Z4ZR', 't3', 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '9');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_PWJDAKTKV5SZSPZNRMCJFNMPHF');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_7Z8W89M9MPAX8QEM', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_TKZRQMWJN9QDX8M8', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_GH3BCNW9ZJ70RECE', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_C9F8H36MZSNC75M2', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_C9F8H36MZSNC75M2', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_C9F8H36MZSNC75M2', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_C9F8H36MZSNC75M2', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_D90QWXH2H4VP22CP', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_D90QWXH2H4VP22CP', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_D90QWXH2H4VP22CP', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_D90QWXH2H4VP22CP', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_D90QWXH2H4VP22CP', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_D90QWXH2H4VP22CP', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_C9F8H36MZSNC75M2', 'conflict', 'sl_QPNV9XNNA1M3Z4ZR', 't1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_D90QWXH2H4VP22CP', 'awaiting_confirmation', 'sl_QPNV9XNNA1M3Z4ZR', 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 'open', NULL, 58, false);


--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_M2K7BTR5H3DGESXJQ8X28HZFDH', 't1', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL, NULL);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL, NULL);
INSERT INTO public.principals VALUES ('ci_3VA2KXWWYZHWYD9PE01E4CFG9H', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7, NULL, 'u_6NHMK0S7NGVASCV5M9KTH5SQMG');
INSERT INTO public.principals VALUES ('ci_61AAYE1DK0NVGZF8DXB49V9PSS', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8, NULL, 'u_6NHMK0S7NGVASCV5M9KTH5SQMG');


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_PQ4Y5PYZGNSY63Z0', 1, 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', NULL, '2026-12-29T13:28:10.554Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_8QQVGZMDH5F9ASJ5', 2, 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', NULL, '2026-12-29T13:28:10.569Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-29"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_K2MY4KWMZRTZHVCG', 3, 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', NULL, '2026-12-29T13:28:10.580Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_R9X7YQFJTXRHR57C', 4, 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', NULL, '2026-12-29T13:28:10.590Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_9Q0R0JWVSF99MEQ9', 5, 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', NULL, '2026-12-29T13:28:10.601Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_HQ1WQBWGQCYJRBDZ', 6, 'ci_61AAYE1DK0NVGZF8DXB49V9PSS', NULL, '2026-12-29T13:28:10.609Z', 67, 'history', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_GJ27QGEC9NJJE3NY9B6K1XNC2C"}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_9ESTBGKHMH5231P6', 7, 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', NULL, '2026-12-29T13:28:10.620Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_8MDB47934FFZ0P61', 8, 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', NULL, '2026-12-29T13:28:10.629Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_9Y67PG5RM5EZFN1V', 9, 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', NULL, '2026-12-29T13:28:10.638Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_JT8HNGD4DRH4C7YG', 10, 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', NULL, '2026-12-29T13:28:10.646Z', 67, 'query', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_78HE2G1ANX0HBKHR', 11, 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', NULL, '2026-12-29T13:28:10.655Z', 67, 'pending', false, false, 'sl_QPNV9XNNA1M3Z4ZR', 1, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_PQ4Y5PYZGNSY63Z0', 0, 't1', 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_PQ4Y5PYZGNSY63Z0', 1, 't1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_PQ4Y5PYZGNSY63Z0', 2, 't1', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_8QQVGZMDH5F9ASJ5', 0, 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_K2MY4KWMZRTZHVCG', 0, 't3', 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_K2MY4KWMZRTZHVCG', 1, 't3', 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_R9X7YQFJTXRHR57C', 0, 't4', 'r_M2K7BTR5H3DGESXJQ8X28HZFDH', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9Q0R0JWVSF99MEQ9', 0, 't5', 'p_7Z8W89M9MPAX8QEM', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9Q0R0JWVSF99MEQ9', 1, 't5', 'p_GH3BCNW9ZJ70RECE', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HQ1WQBWGQCYJRBDZ', 0, 't1', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9ESTBGKHMH5231P6', 0, 't1', 'r_SRN3EPT3MQ6JTTC90JN940G9FP', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9ESTBGKHMH5231P6', 1, 't1', 'r_C7VKNDK5VNBM7EX446P8DDDHEA', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9ESTBGKHMH5231P6', 2, 't1', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_8MDB47934FFZ0P61', 0, 't3', 'r_53VP2VDNVP2QVH2RBV8GDYJT4C', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_8MDB47934FFZ0P61', 1, 't3', 'r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9Y67PG5RM5EZFN1V', 0, 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JT8HNGD4DRH4C7YG', 0, 't2', 'e_NQ63EQ0WHKG44EZVKY7278T6JF', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('fef15ad3feb230c438ec8cc4d6956894e6266ba95f03611db5c585eac6dcbd37', 2, '2026-12-29T13:28:10.129Z', NULL);
INSERT INTO public.request_keys VALUES ('daa25217d76e4a83773cc412ddee902a1038c32a15f3ce2299960bb57302c680', 9, '2026-12-29T13:28:10.235Z', NULL);
INSERT INTO public.request_keys VALUES ('ea22fa4a10fcf77930654705dff31dd0b51c2a8a491473ce4f05a32f3661bf46', 13, '2026-12-29T13:28:10.265Z', NULL);
INSERT INTO public.request_keys VALUES ('adff876e5fdba10e7fae896c0f75240b9b88d4d28a42812ba023ed1fb3f3a25a', 17, '2026-12-29T13:28:10.279Z', NULL);
INSERT INTO public.request_keys VALUES ('d772a4cad9a446c15575bcd6dd7070cafe1045e82b04a42c6b97df2af8871fe8', 21, '2026-12-29T13:28:10.292Z', NULL);
INSERT INTO public.request_keys VALUES ('c4a38ec4317fd590efd11d8b21ad1ee3b48012a675e52a963ee7a67846164d63', 25, '2026-12-29T13:28:10.311Z', NULL);
INSERT INTO public.request_keys VALUES ('c0d74dbaefec225b7233c4673f87acbacb0263a4a6df913a61c96aa03c4a56a5', 29, '2026-12-29T13:28:10.328Z', NULL);
INSERT INTO public.request_keys VALUES ('c2fa5c5ac23f09cbbb59b35ad14dcf9580492a026cfead7e0f0aa6e2d5c72226', 33, '2026-12-29T13:28:10.341Z', NULL);
INSERT INTO public.request_keys VALUES ('924179e2be0796333dffe1a3f4fafa1d2ba56b932066921a0aff8a553a7381db', 37, '2026-12-29T13:28:10.359Z', NULL);
INSERT INTO public.request_keys VALUES ('e5e0c4d658aef4f8906c7ab7d79a2e54806b3c2710ba7af322bc821a149dc3c9', 41, '2026-12-29T13:28:10.382Z', NULL);
INSERT INTO public.request_keys VALUES ('aeda8bc57709b21d355eb6981b93fc8ae1ebd9e16d946379ef70fc8d3e6b67d2', 45, '2026-12-29T13:28:10.401Z', NULL);
INSERT INTO public.request_keys VALUES ('a3d5ed95c4923e89f67b2fd9f16dd620825876435ad0473fd6b45e6fa94e283a', 49, '2026-12-29T13:28:10.431Z', NULL);
INSERT INTO public.request_keys VALUES ('d638281e62c9e7fa410f6d431a3a686229aa2e1bfacc0dab90efc36b9c4f83aa', 52, '2026-12-29T13:28:10.458Z', NULL);
INSERT INTO public.request_keys VALUES ('fdde633d740b2d0a2861da4370160c717bbad078ee9f97a34de94d54985ca4cd', 55, '2026-12-29T13:28:10.481Z', NULL);
INSERT INTO public.request_keys VALUES ('76112574ba5e2d80e8425b395f0d28b86d3d0fa420001f15062a152f9bd453fa', 58, '2026-12-29T13:28:10.499Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_C7VKNDK5VNBM7EX446P8DDDHEA', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_K9AJKHBPM0516SV59PH22S58DH', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_SRN3EPT3MQ6JTTC90JN940G9FP', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_M2K7BTR5H3DGESXJQ8X28HZFDH', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_53VP2VDNVP2QVH2RBV8GDYJT4C', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_QPNV9XNNA1M3Z4ZR', 1, 3, 'd_05F4MHK863PT4DG8', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_QPNV9XNNA1M3Z4ZR', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_8E5T71MDMYNB8DEK', 'user_message', 'user_stated', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (14, 's_QJTZA7851H0MAWN5', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (18, 's_JD0FXZTNM9103G2B', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (22, 's_8TD7D430XMZQCF4P', 'user_message', 'user_stated', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (26, 's_HKCHKGT39DE9YZ0P', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (30, 's_5AHQ48BVHN82E24V', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (34, 's_3TW97T7AS5GNX51B', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (38, 's_HV1RPJ9K5YFMXX0Q', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (42, 's_72EKS5YHH9PX88V5', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (46, 's_ZG27FNQ912DYX8ME', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (50, 's_DDR666RGZPTQAVAR', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (53, 's_5TT03KSS8PWZGRBM', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (56, 's_KXZ70B07XRCSB065', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (59, 's_Z80D3Q6K7MHB9JY4', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (63, 's_7C8P41SGFVS294G7', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (64, 's_KMQ9ZG5NT5NQS6S9', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');
INSERT INTO public.sources VALUES (68, 's_ZY6X5103Q2BJPPQX', 'api_call', 'agent_inferred', 'sl_QPNV9XNNA1M3Z4ZR', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_GJ27QGEC9NJJE3NY9B6K1XNC2C', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_K9AJKHBPM0516SV59PH22S58DH', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_SRN3EPT3MQ6JTTC90JN940G9FP', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_C7VKNDK5VNBM7EX446P8DDDHEA', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_K9AJKHBPM0516SV59PH22S58DH', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_K9AJKHBPM0516SV59PH22S58DH', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_K9AJKHBPM0516SV59PH22S58DH', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_K9AJKHBPM0516SV59PH22S58DH', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SRN3EPT3MQ6JTTC90JN940G9FP', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SRN3EPT3MQ6JTTC90JN940G9FP', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SRN3EPT3MQ6JTTC90JN940G9FP', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_SRN3EPT3MQ6JTTC90JN940G9FP', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SRN3EPT3MQ6JTTC90JN940G9FP', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_C7VKNDK5VNBM7EX446P8DDDHEA', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NQ63EQ0WHKG44EZVKY7278T6JF', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_53VP2VDNVP2QVH2RBV8GDYJT4C', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_NKSHRWQRJ8RGJ4KXV9GYJAT7HF', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_53VP2VDNVP2QVH2RBV8GDYJT4C', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_M2K7BTR5H3DGESXJQ8X28HZFDH', false, 'half of lunch', 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_M2K7BTR5H3DGESXJQ8X28HZFDH', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_M2K7BTR5H3DGESXJQ8X28HZFDH', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_GJ27QGEC9NJJE3NY9B6K1XNC2C');


--
-- Data for Name: table_activity; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.table_activity VALUES ('t5', 'sl_QPNV9XNNA1M3Z4ZR', 41, '2026-12-29T13:28:10.382Z', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H');
INSERT INTO public.table_activity VALUES ('t1', 'sl_QPNV9XNNA1M3Z4ZR', 45, '2026-12-29T13:28:10.401Z', 'ci_61AAYE1DK0NVGZF8DXB49V9PSS');
INSERT INTO public.table_activity VALUES ('t4', 'sl_QPNV9XNNA1M3Z4ZR', 49, '2026-12-29T13:28:10.431Z', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H');
INSERT INTO public.table_activity VALUES ('t2', 'sl_QPNV9XNNA1M3Z4ZR', 58, '2026-12-29T13:28:10.499Z', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H');
INSERT INTO public.table_activity VALUES ('t3', 'sl_QPNV9XNNA1M3Z4ZR', 67, '2026-12-29T13:28:10.539Z', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H');


--
-- Data for Name: task_cursors; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: app_meta; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--

INSERT INTO saveslot_app.app_meta VALUES ('format', '2');


--
-- Data for Name: artifact_requests; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--



--
-- Data for Name: artifact_revisions; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--



--
-- Data for Name: artifact_shares; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--



--
-- Data for Name: artifacts; Type: TABLE DATA; Schema: saveslot_app; Owner: -
--



--
-- Name: affected_marks_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.affected_marks_id_seq', 1, false);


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
-- Name: affected_marks affected_marks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.affected_marks
    ADD CONSTRAINT affected_marks_pkey PRIMARY KEY (id);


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
-- Name: artifact_shares artifact_shares_pkey; Type: CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.artifact_shares
    ADD CONSTRAINT artifact_shares_pkey PRIMARY KEY (id);


--
-- Name: artifacts artifacts_pkey; Type: CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.artifacts
    ADD CONSTRAINT artifacts_pkey PRIMARY KEY (id);


--
-- Name: affected_marks_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_actor ON public.affected_marks USING btree (actor, table_id) WHERE (actor IS NOT NULL);


--
-- Name: affected_marks_lifted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_lifted ON public.affected_marks USING btree (lifted_by) WHERE (lifted_by IS NOT NULL);


--
-- Name: affected_marks_read; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_read ON public.affected_marks USING btree (read_id);


--
-- Name: affected_marks_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_target ON public.affected_marks USING btree (table_id, target);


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
-- Name: external_keys_yielded; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_keys_yielded ON public.external_keys USING btree (yielded_row) WHERE (yielded_row IS NOT NULL);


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
-- Name: artifact_shares_viewer; Type: INDEX; Schema: saveslot_app; Owner: -
--

CREATE UNIQUE INDEX artifact_shares_viewer ON saveslot_app.artifact_shares USING btree (artifact_id, viewer) WHERE (withdrawn_at IS NULL);


--
-- Name: artifact_shares_withdrawn; Type: INDEX; Schema: saveslot_app; Owner: -
--

CREATE INDEX artifact_shares_withdrawn ON saveslot_app.artifact_shares USING btree (withdrawn_at) WHERE (withdrawn_at IS NOT NULL);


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
-- Name: artifact_shares artifact_shares_artifact_id_fkey; Type: FK CONSTRAINT; Schema: saveslot_app; Owner: -
--

ALTER TABLE ONLY saveslot_app.artifact_shares
    ADD CONSTRAINT artifact_shares_artifact_id_fkey FOREIGN KEY (artifact_id) REFERENCES saveslot_app.artifacts(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict EQhIsC8Wn6uWV2WpHHTSFZzmwBXJH6VU027nW9lSgMTfxxcQWZuNRuriiAdFXJj

