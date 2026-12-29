--
-- PostgreSQL database dump
--

\restrict nCL0mrcohag9i3UlKegRKLPr3KUX2d3uPdIf4VuYdey5ggjMzu0zztFy9MCiVVx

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

INSERT INTO public.base_sources VALUES (11, 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_083GHR8YEK5C98NQGWWH6MTDFS', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_083GHR8YEK5C98NQGWWH6MTDFS', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_SE004KDPT4DBJBNP', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_SE004KDPT4DBJBNP', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_SE004KDPT4DBJBNP', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_SE004KDPT4DBJBNP', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_SE004KDPT4DBJBNP', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_7V2SNWD5ZPFXT6YE', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_DQQSDH994MREG6D0', '2026-11-02', 86, 2, 41);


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

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_DQQSDH994MREG6D0', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_DQQSDH994MREG6D0', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_62ZNGA6WYWS4BFG9', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_DQQSDH994MREG6D0', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_62ZNGA6WYWS4BFG9', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_7V2SNWD5ZPFXT6YE', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_7V2SNWD5ZPFXT6YE', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_7V2SNWD5ZPFXT6YE', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_DQQSDH994MREG6D0', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'disputed', 'pi_PYXNSQVKS4RDPR61', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'awaiting', 'pi_SFAC8X4RF2FVBG9T', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'ver', 37, 0, 'rd_SATZEFY092FKTRDE');
INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'ver', 41, 0, 'rd_SATZEFY092FKTRDE');
INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'ver', 21, 0, 'rd_SATZEFY092FKTRDE');
INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'ver', 55, 0, 'rd_QA37BVMV617C2DPX');
INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'ver', 67, 0, 'rd_TM7Y9VVJ65F8NQDQ');
INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'ver', 62, 0, 'rd_TM7Y9VVJ65F8NQDQ');
INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'r_083GHR8YEK5C98NQGWWH6MTDFS', 'ver', 49, 0, 'rd_N6NX580XCASZ7VMZ');
INSERT INTO public.last_read VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', '', 'sl_SE004KDPT4DBJBNP', 'sv', 1, 0, 'rd_DBT9FQY2CP04ZXT1');
INSERT INTO public.last_read VALUES ('ci_EMNWDXWFHV7ATGGDPY7318Q825', '', 'sl_SE004KDPT4DBJBNP', 'sv', 1, 0, 'rd_01XEW4NKZ3ESJGGS');
INSERT INTO public.last_read VALUES ('ci_EMNWDXWFHV7ATGGDPY7318Q825', '', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'ver', 21, 0, 'rd_01XEW4NKZ3ESJGGS');
INSERT INTO public.last_read VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '', 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'ver', 37, 0, 'rd_QS28A1E5NTDQ98N4');
INSERT INTO public.last_read VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'ver', 41, 0, 'rd_QS28A1E5NTDQ98N4');
INSERT INTO public.last_read VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'ver', 21, 0, 'rd_QS28A1E5NTDQ98N4');
INSERT INTO public.last_read VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '', 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'ver', 67, 0, 'rd_MF2JN7EEVD7TG2T4');
INSERT INTO public.last_read VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '', 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'ver', 62, 0, 'rd_MF2JN7EEVD7TG2T4');
INSERT INTO public.last_read VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '', 'sl_SE004KDPT4DBJBNP', 'sv', 1, 0, 'rd_8BY31K0X42YXF63R');
INSERT INTO public.last_read VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'ver', 55, 0, 'rd_8BY31K0X42YXF63R');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":9,"tenant_id":"tn_6WYAC5JXVDXXQVQ4DT61AVW3BF"}', '\x7d947b2a7541a2fb7ee87db2a9dd5bbc594f25b70eb5af0f6c46e79358d11012', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8"}', '\x05d3c1ba650074859bfe4d850fd81731a4c7222503a5dbfbaa5cd28704143f20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-29T13:28:08.676Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x69a402da5b5d93f043bc9acc6f01f11093f9340144543526f669c58bcef2bb49', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"820b9c965cbae943005ac4ca0698386db41345acbd73dc5df0fdd915f20dcbe0"}', '\xdb691974fd4ad0e8790aa22be629d2ffce0412b2d7e5f7076c7105bd05b6d3f8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_QCQ5EQSRDM917AFP"}', '\xf3030eeee38922aa59f5ca11303ee8bf70ef0aef6a349f8c631ac83182a19aff', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_SE004KDPT4DBJBNP","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\xa25296e27d6a131da54623dc8e191f3d2adac744cf00c1c28ef0a5b9b6120576', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_QCQ5EQSRDM917AFP","outcome":"applied","target_version":1}', '\x2e39e4d0b8e721af9a73523bedf482f27eed2b475c868c828c3d7ba03a73f48f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_QCQ5EQSRDM917AFP","target_version":1}', '\xf0ae85eb3f1d1068ff345b09d80fb4d3530968377831693b735efe0c42ae3377', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_QCQ5EQSRDM917AFP","rebuilt_tables":[],"to_version":1}', '\xeb6eab3d6684f751fcf76f8d2da6d79636d867fe392fd8dcd4dac76c0240fcaf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-29T13:28:08.761Z","ruleset_version":1}', '\x21163fea21f3f40d40ff220eb809baeaa8fabf036fc18134fe63e171e0d7f799', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_JHQK85Z2F6080T681040KBV7QA","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\xc8cc0a9fb34e9445c35597324e315b4fdc2c1968c9d13b2c8ac3f1243cda9453', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-29T13:28:08.769Z","ruleset_version":1}', '\x14556fcdceb31612012df53e5aeef1bae49d783c9781287b897b389f4fe3cf60', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_EMNWDXWFHV7ATGGDPY7318Q825","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\xd3276e6d5b1798901de53dec10286839aa3f1016623f3784f87d31f985183cc6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:08.777Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x2eecd571edb581445ce065dd39c5839e30c75e9969cc92933686a47fac3a380b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5","table":"t1"}', '\xd23f7622a35cd66f127510f47f7ea5adb01b040bd4ac3df111df0942c8d14e94', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"0d6962d362d87a75eb0b6ccae165a146b9d4b78aca13b2d89ddf29757d1dec94"}', '\x5919978793a7846d2c47d5b392602af07b0fb602a7145e54bde4ddd2db29ff5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_32TMHNKKYCSGDRVE"}', '\xe6c80dfc475acc56340ed03a69bfa412e35d1e2f403888e15c50705871262b4f', NULL, NULL, NULL, NULL);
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
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5","sv":1,"table":"t1"}', '\xe37bd0b00aeba2a3c096a1a06bb43dc5903c6f1a907fd47cc2dd18b91ae2be92', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_DQQSDH994MREG6D0","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xea50ae9ae0c00e37c9967b72ecad0302f637eeaadb5ff7925cef6d233f1a9042', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:08.867Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x84b4718edcf895d19f7d1e2165657f73811aa9c1bbfe6c12d88ae5ecd3364ac8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","table":"t1"}', '\x5cf9bf08326ce2a68507d779ad0ced61c7dad8c372177bcac0d2998d84943f8b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"8597fbcc260e1c0256c25a21e4d23e05230401e5e500334ae83b455ac3db63c2"}', '\x502a65c5de45c937a18eafa4e6ae9ae0a8b71a1ba3b5b9dba42391e348b03cbf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":"30","date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xe4116e23f72496002d2300f41dfdee5275bf900c83f75a551ee01b86c9c1e31b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4X83PFRPS85AMA40"}', '\xe6f2320bbd1107b8a8b54fa9aea4b0e60fc184e6af3436987970a79ccafe0ba3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","sv":1,"table":"t1"}', '\xac7aa90768ee5daae78f3333a32c8d257b1f6fd86c25bdaed7bd24ddcf96a63b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_DQQSDH994MREG6D0","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x98eda251333aa6a48e54cf724d0ca08c19009c79006508892cc308389af98a3f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:08.901Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\xbac71d787303028efcf94f6460e99a49e842b91925f8f9bf4f1bfa35eb574872', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_9KTVKYKDPVAAGMJTXSK3DV00X5","table":"t1"}', '\x008bd7ed7273445c8dcf036e3a8e9e674264b7409124e48060e003a6c799eefe', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"6f8dc21e5997570d6f768bfd7d158c11e6c80eb6ee9da5ed3b01962817e046b2"}', '\x1c2bf995993c38343c4912474f94acc7815f0eaeaa00dfd0fa3f5bf4b84e9ff1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":"18","date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x0e55fc88b3910ba8a49656dea290a3a318cd78900d13f5a16318006749c04b26', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WJKFKQH645Y39VXK"}', '\x949fca2c38c2c9380866b1db9aebd50d7a54f61e9cc63e94125eb9c045291912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_9KTVKYKDPVAAGMJTXSK3DV00X5","sv":1,"table":"t1"}', '\xa4a4eb38640da13662813ef8c28715c501ccc3666b96059458edc5eabaa04ae5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_62ZNGA6WYWS4BFG9","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x3c6f05668f773558ec86dc48e712d54b9be60f5abe63e3cb74fb7ada54172a2e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:08.967Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x0ca53513546125227ffc6a1be5e427dc3cf5b1e2bb09f03817fbc7db772f1971', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\x2c692372f3255696a49831f69ab634147233c340b25f99be2da85fea93bae011', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"f167f89dc1162c69a24b6247dc49fc7ee1e880c8e0a5026e274ec7b029b3ed70"}', '\x3ae16a028d5416ee8aab3fd9ca4e9d2b5780fa77f97008d23d4e2837aebb40c4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_GZJ9ATDVAC48VXH0"}', '\xb41f2b9546fe0ac9cf8448b3cb1834426aa0b47ed6bde85a90c8ccd5f13dfcf7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5","sv":1,"table":"t1"}', '\x636a4acc990b5ee28af30c782297418d41b20c2e712ff2b67a3a22125741fc50', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_DQQSDH994MREG6D0","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xe0a6bec3b506d4e98c9c5a3c078be580ffd0b221f6b519a653c6a8e8b24629d5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.016Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x24cc2b310ede85bb0299c44e8dcdbc20eb81c180eb6860b3c6b5099ac8b7739f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_9KTVKYKDPVAAGMJTXSK3DV00X5","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\xf00ecab7e4bfc64005c1676adf43ccb37157b91d30c4d8eded85aaa38f884c8b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"e15ad09ceaa989eb728dec6143473111f0e94f9c56e0445192ed6b9aafa82bf8"}', '\x6220349a669eaa143a5072842acdba4c626b36b11c37c71452d7983a5d70ff6d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_9KTVKYKDPVAAGMJTXSK3DV00X5","table":"household.expenses","ver":"v17.0"}', '\xbd8b6ba982fd0d6294eb689633189fe9fdd41bb6b714024d4a36dd520c51eb0a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_JZQT0MG78E4Q3X4P"}', '\x6a92ffcec91d0a7e5ad9c7f4a256b228ace7f0475850389549e6596c543ad958', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_9KTVKYKDPVAAGMJTXSK3DV00X5","sv":1,"table":"t1"}', '\x49431030a3a8a278ae655d3946bc7ec37d71b0ff0380e95e41fee628c15f38ac', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_62ZNGA6WYWS4BFG9","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xcca08d3b8041a619d3af71ff8dbc1fbccd7598bf5c25c798b4b2c9a1f969bebe', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.044Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x2960ac90edb4679313ee31d0f8e9f2fffb128afa50d1132ea54306b432be4075', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","table":"t1"}', '\x1cab7522994d50446d7007fc0ea845763943c4bffe41cdc1f2e67a1a83320033', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"3325edc3d040635b668bdf082589cc368ea6bdfa4d3c66e60537f6df146bea72"}', '\x3c144bf6981706d9cff1196ef0ebacfa6d55e81e75d12195eb4cdb0c0def6e42', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":"9","date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x009ccdda3b9466c35783de235fa438df7d5c6832043c7a5279f8ca7acca1aa9e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_408RB7BQ95Z4F1WE"}', '\x255afd4711e67bff73f04b43e5300fb5462bb1c50f6fdcdc11fc0f912285ba32', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","sv":1,"table":"t1"}', '\xdae82a66718b52ad556645eb5967f497a52370eb96c426f07fcd4f3f76f2abee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_7V2SNWD5ZPFXT6YE","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x091da9cc836e83645beb22cf61a56ddbb55c8c5b76048206cdb87f01de9eff71', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.063Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\xb4cc0489229667dbbb6258d3ec8963b77f10980fd145a3fa983b9c302d3ee7fc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\x33f32998748894fd9591b261bbce5ba0b36c66b396bfee6bb3703894d7a3b184', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"5a9eb09ef3e38d82e9108ccee48879d69c64391b087fbf872e9b3d8faa06a7a6"}', '\xba048518de0b85e59f10c6feedfaacfa96b341f5fe607cd51ae98fe63d7a3e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","table":"household.expenses","ver":"v29.0"}', '\x1c79389203e32a213cf7f343cf1fed42f36dd06079ae8b056a4219ade9cd0b19', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_TV4D6QSRT0QGB4NM"}', '\xbfb7e264eaa72c1f2f2de5cd98f50f83313935dce4b04057b1331363269d40ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","sv":1,"table":"t1"}', '\xfe8440f53c0e0b89aea087e8b2a19269679e7515a540d764af733357267585c8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_7V2SNWD5ZPFXT6YE","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x0cbebd28b3c272edc8c32b441655be0318a6939e1b34742eb43edd0f69bfe3b2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.089Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x3978c86425ac51962d2d9fb7b451cd73cc9f0644cc63e6e945c64b2d74cb2e35', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","table":"t1"}', '\x4b1d7ab6c4f0f89ed55993448ab75b460d18b4687ed73def138cb85150d3a5b7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"007cf5fbafc7860ad8ddc4c33d0eee3d8d7f14617713b447bc13d9ba949fc830"}', '\xd603966cf9005550f5c0d2ed525defe2fbb590976413987fd42587a04ae4289c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","table":"household.expenses"}', '\x20a5c38ebe17734456dd46c119b5335c8957e664adcc139cf79eb3cd6bcbd09c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_EYHFRHJXH2QDAYAP"}', '\x33573e8542d6ce53bf2c1d8ca38102feebf95047b8e0d9a4b50a37a704ec23ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_8CZPBWR81RSRVGP2B0KYPJ9RJW","sv":1,"table":"t1"}', '\xfe8440f53c0e0b89aea087e8b2a19269679e7515a540d764af733357267585c8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_7V2SNWD5ZPFXT6YE","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xfd7bd4077a5a75403a3f9799f49f18d5fe4fbe70ec6a081ff3cb2c7ea060fac8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.124Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x20940a287db809c0fa0dba315a71d77bd50aa2a9cdb6767835e1746e8b4059e0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\x6dcdea4a8f7ce126382e0b2d20f7ea8bcb89ccc816e3a7fda883ef44d54fb95f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"32ce85391395fc00d9c98fa70dcb7896e91b81ba73827427f211531543921071"}', '\x8eeeca91a43373e3b3e6e987c89173f16dd6ec5dc20f2feb36db2ed08453a96c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","set":{"amount":"32"},"table":"household.expenses","ver":"v13.0"}', '\x709ff666c5e2091ad910e405a5e4198f339fff3eaf2803e51b96d537a309ed66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_628X4H7FSDC3S0ZJ"}', '\x9864f1359eb568cf6a8e0da4fa14e8faa5024062d53ee3ecd7c2e862676e12da', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","sv":1,"table":"t1"}', '\x858185ca08189e54106476d02b2242487a543b8cc8c4a2ddb69da334bb2b3a99', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_DQQSDH994MREG6D0","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xf639d23dbbf894fbca386434fb5a98917d30a7a837c8588d683c5dc3502e87cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.154Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\xcbc2b427f9e20260816e4a6ef4aea148899b26951ab2dd3b0a6dd84adfdb1dab', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\x3bf8918368369fe9040c5ea47ddec1693ce45db24f39ad94917a88350d793afa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"511dac9ea040f95956d9dfe905dcd9ad06c3d8c73443b583a4a2155096057c2b"}', '\xea01aa51f1afe815b6ebeecbf28e8e10943dd16612c866b3730de89f8516e4fa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","set":{"amount":"35"},"table":"household.expenses","ver":"v13.0"}', '\xb9348208e2b67cd56464dcb0d2b735fb822667ee3d17e692501a1e6388f16bc2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_T229EBSDBPX2Q5ED"}', '\xbb4b220ae005b09d48eefb0033b25bc5210fb86e3d111b55b0a5f088c0ccd20e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","sv":1,"table":"t1"}', '\x858185ca08189e54106476d02b2242487a543b8cc8c4a2ddb69da334bb2b3a99', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_PYXNSQVKS4RDPR61","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_EYFB4HNEQ1WEGABYKF0WARAE7S","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x2a7eedf4f2e53c31a96b91877276997b4ea7a881fa800ab1dd2f3c8508a87a75', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.179Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\xfdc246997880b59965a144944eeb9d920f3c7c4a9f810191751583f0115c3f03', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\xc1e40a7c89221b6dd535be87fd9f21bd216c210111a65b45284d9812e6095677', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_V187XRRSEZ2YE8Y6RFPJSDFCA5"', '\xd3f0d8fe8536dc18c0f8e8bbd6cdf86a00fad034444c39c6b56676d10df8caf6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_083GHR8YEK5C98NQGWWH6MTDFS","table":"t4"}', '\x3e974f8eeec374b0e6d6fcc9a2a4073bd347a74d1ee645e61009fba2a0a4df87', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"9ea69ada3675d1d78dd63138b6e87acdfbcb5ac9513fbd67bc07457d81d127ec"}', '\xcbd9c349051549dc78e5031710a2fa9c0b6c368c1bd1ad0563e2c65a10ca3378', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5","note":"half of lunch"},"table":"household.refunds"}', '\x24debe5659599f75958b63d97d7f8d46139a1f7685ea491293a96ca9a40ee452', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_H4TA2TKQEFN52SX5"}', '\x64cacd662b63be24ca5917788f19df454a8352dba467e2360187a8554a348014', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5"}', '\x961e29e48bf62fd855a4caee51525e79fbfb854cc5b414bc58f29256b9be7164', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_083GHR8YEK5C98NQGWWH6MTDFS","sv":1,"table":"t4"}', '\x4a3559ab0031d1be197e028c5075ef3e3ec3d4e5d45e1a0a87c99b6e9f51c173', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.202Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x04163d61cb0bfcda321e5b698ebdd24414568f28abbe9c3aa2ce89a840192b68', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_8VTMXX8163P7QVXCTWQK7BQEZ3","intent":"update","table":"t2"}', '\x3fd48f345a8d8ef7c45e39acf5ded5255fa8ed66a053ac500eee2c82368c3d12', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"529db8c777811703364c2a02d17a5d33e2e9853ca4020a52d4fea84db69821dd"}', '\x75a3ffc7bf0eb831cbc935982b712b600940905b0f4fb0d56c4df8b56b083695', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"5000"},"table":"household.budgets","valid_from":"2026-10-01"}', '\x27b8ce9518219104e26a362b10a1431843d94fda9f6690df7acd07573eefc1b4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_YS6ZF7T8NSJ9WB80"}', '\xb3aa2033644cf057e8399fd3d99f6f2785354c26703d045c4c03d48d45cb3ca6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_8VTMXX8163P7QVXCTWQK7BQEZ3","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\xfc190396d59fa22b5c8f5b191aa764b37507c1397a7cae03b1c833a017f9f3a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.227Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x6b09a70d59ed6d486e86ec0997a9611c8c1310ffcbaf0e4cdbd787f602fc6a3b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_8VTMXX8163P7QVXCTWQK7BQEZ3","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\x8c7ba887c212242ec5cda2698db58f99d0a4b28ee69a03707c422301c9b67512', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"ae38399ff68e21ab0593b8c7a49fb09add3298948c739a5e9ccb84470ba807c6"}', '\x0523d77dcb5ef8a0e54b6a2282431d0d0515a963307859b929d75ff64dccf182', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4000"},"table":"household.budgets","valid_from":"2026-11-10"}', '\x8a9ee4c14f115f389c182df3645cc40bb2619d965665ad7acefaca62571f35cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_EZ6X066MNR7W2F9W"}', '\xbd1c623103b7775e716086b56a175bcec60cfae9eed7bf9b337ee4e16886bd28', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_8VTMXX8163P7QVXCTWQK7BQEZ3","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x5dd9f439603f8a6e7dd8736923b14c5c790a750ae0c9d28654f895ab343b78b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.251Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x37e77b398776d4815ffdb0ad9947cb07fdd8323b8e73452f7bc133469f36ddf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_8VTMXX8163P7QVXCTWQK7BQEZ3","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\x4c56c072f7223161403bd6e06f51c6ee4edfc404910a14c646caf1f740ff3707', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"3ea577c51245d4ecb4978ba202545061f23593f584cfda6c216453471b100afe"}', '\x9e6453186fa3ba1f25b502b95e0b21ca0e011b4db77127b8f4338da5cb0a9c11', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4500"},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xad2957d683a9a99425c5260bc7e99c5e94f8967cf5362ab71120c15b1748e8a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_VQKS6517TGYMV9BQ"}', '\x788d80f06a7404b5e42b30ea3c11c994428ab910db473196372b493884cd7e0d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_8VTMXX8163P7QVXCTWQK7BQEZ3","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x5dd9f439603f8a6e7dd8736923b14c5c790a750ae0c9d28654f895ab343b78b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\xa0171b6690f146e0789bac541c3aa3c2bcea963db2fd4a5f05318b36afadc0f4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_8VTMXX8163P7QVXCTWQK7BQEZ3","item":"pi_SFAC8X4RF2FVBG9T","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\x1e02169567094f70b38f8a7de3d207c73bba73b1a722638fbf3ba32cf09712e3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.278Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x2005a16f94a17d8222d490d4d5dca18212e1af7c5dd79054642d2aabb1ab4da8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_ETV8VRV4QQA4F1HCKSS0N0BRJ3","table":"t3"}', '\x9cf2d8d21d98c692d422c36d810c275104aff098e03a24f7a50948f18ae27eec', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_ZY9214JM1KVGQQBDZBS0N4ZE22","table":"t3"}', '\xb97eda1cff7277f9a85476237f14657c26c32f214c7a76782c81c8426b04a8e1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"10"},"table":"household.rides"}', '\x679f1bb2494de733d43b0d2e83fc2e0fc3f7a6786dccd70c6a68dc520357b3f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ADGDG0FYEPB3BRDP"}', '\xc1bb0b53996f52698dbea3bb857db5938e7eb4f9cdc4729e118da38b48fd098f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":"21"},"table":"household.rides"}', '\xdb171c4ca4c25003f0bf53ede2a728288bfd70bd0e8efe03d1f569d27462a773', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_KD4ES5MYKVFZTCRP"}', '\xe077a188d2e1f8787ea8f74e55598af3b054dc748d84dab3be189e6e49226e31', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_ETV8VRV4QQA4F1HCKSS0N0BRJ3","sv":1,"table":"t3"}', '\x6f7502f627a23f1ccb8944a1f3160a0562afcaa79c58769346e688bb0e180274', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_ZY9214JM1KVGQQBDZBS0N4ZE22","sv":1,"table":"t3"}', '\x41fc57f151ea9343e5a0dabd3bfe0a5a4f5459cb9aebe3000bed911ebaf8df64', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-29T13:28:09.295Z","policy_version":1,"ruleset_version":1,"today":"2026-12-29"}', '\x078c154a411529a9685034551bf119e3b4a8405d431bce704969b9949bf9c7f9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_ETV8VRV4QQA4F1HCKSS0N0BRJ3","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\x95633d40f9d47b380b68c1a4a203b57b16cce4fd0dbffaca1886a298b4ad2e26', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"12"},"table":"household.rides"}', '\x78d2e9e44aecdf97b45b5d9dcaacaed0ecfdf6d1d34e22443d9c7809a572570b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_2KPT13A91M66RHAR"}', '\x9fc22b2563f77f5589a06b58fc6f7a39213716081e42bfe9d4a5f75487abfe20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_ETV8VRV4QQA4F1HCKSS0N0BRJ3","sv":1,"table":"t3"}', '\x20b62a7429b2cd6db44ff9edf6ac8013f0fc19b8fbfe02cc39faa84bcbf791e6', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.372Z","node_id":"n_HHB6SR0H3ZD1ZDFHQ21NZ7S2RW","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\xe2db350cfe350233c66fda644bcb9bf1caeecb7aa409a7b88e98dedd6fe6c99a', NULL, 'tenant.genesis', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.372Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.676Z","prev_hash":"e2db350cfe350233c66fda644bcb9bf1caeecb7aa409a7b88e98dedd6fe6c99a","seq":2,"slot":"sl_SE004KDPT4DBJBNP","type":"schema.draft_submitted","v":1}', '\x5c092d7e6ca57e01aef5e6230a48d7cdf7a467c1dd01dac61a2d58c93ec08439', NULL, 'schema.draft_submitted', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.676Z', 2, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.676Z","op":2,"prev_hash":"5c092d7e6ca57e01aef5e6230a48d7cdf7a467c1dd01dac61a2d58c93ec08439","seq":3,"slot":"sl_SE004KDPT4DBJBNP","type":"schema.compiled","v":1}', '\x8ea8c6fa050531d5d7b92dae45bbef27d1e58c1673a7ce557bbafaee064cbdb4', NULL, 'schema.compiled', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.676Z', 2, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.676Z","op":2,"prev_hash":"8ea8c6fa050531d5d7b92dae45bbef27d1e58c1673a7ce557bbafaee064cbdb4","seq":4,"slot":"sl_SE004KDPT4DBJBNP","type":"schema.confirmed","v":1}', '\x266d42b4f5fff2581894c56dc3de37c970464b301eef7dafb4207908e9f5e054', NULL, 'schema.confirmed', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.676Z', 2, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.676Z","op":2,"prev_hash":"266d42b4f5fff2581894c56dc3de37c970464b301eef7dafb4207908e9f5e054","seq":5,"slot":"sl_SE004KDPT4DBJBNP","type":"slot.policy_set","v":1}', '\x45486a6a7e4756a1f23a9c37c2ad2d556f6ccaf48f7f6c729ce886b7fda73f80', NULL, 'slot.policy_set', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.676Z', 2, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.676Z","op":2,"prev_hash":"45486a6a7e4756a1f23a9c37c2ad2d556f6ccaf48f7f6c729ce886b7fda73f80","seq":6,"slot":"sl_SE004KDPT4DBJBNP","type":"schema.switched","v":1}', '\x3adac686c35f09aafc47c8b835bd4ce5cd9998f3178b9f89cead4c6509e68fda', NULL, 'schema.switched', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.676Z', 2, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.761Z","prev_hash":"3adac686c35f09aafc47c8b835bd4ce5cd9998f3178b9f89cead4c6509e68fda","seq":7,"type":"principal.registered","v":1}', '\xc8d190ceadf3fb82f45e11079eb3fd24716740824df7d49a7331bc0188ccacf5', NULL, 'principal.registered', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.761Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_QPHPQ7GVM8VYG74G7SYDM4F1T8","at":"2026-12-29T13:28:08.769Z","prev_hash":"c8d190ceadf3fb82f45e11079eb3fd24716740824df7d49a7331bc0188ccacf5","seq":8,"type":"principal.registered","v":1}', '\xbbe2ad1a6ab9cff4afed408b29d2ee0add7b972958a66879e3d5875d9ca98b5c', NULL, 'principal.registered', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', '2026-12-29T13:28:08.769Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.777Z","prev_hash":"bbe2ad1a6ab9cff4afed408b29d2ee0add7b972958a66879e3d5875d9ca98b5c","seq":9,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\xf74f38ac41bf172ddbc1d97e8f5dad47c8941fa0bcb460aa34f46278f2dd9fec', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.777Z', 9, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.777Z","op":9,"prev_hash":"f74f38ac41bf172ddbc1d97e8f5dad47c8941fa0bcb460aa34f46278f2dd9fec","seq":10,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x9eb4b254ef29944370dfba28592ace9ce240491d1ee60c268bf9ee0c6eeed70f', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.777Z', 9, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.777Z","op":9,"prev_hash":"9eb4b254ef29944370dfba28592ace9ce240491d1ee60c268bf9ee0c6eeed70f","seq":11,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x02fee918f5236409ba1a6cff4c8bd22f123c6a560525e7c2ebe73636cfef0307', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.777Z', 9, 'sl_SE004KDPT4DBJBNP', 't1', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.777Z","op":9,"prev_hash":"02fee918f5236409ba1a6cff4c8bd22f123c6a560525e7c2ebe73636cfef0307","seq":12,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\x9783bfb9dc0636bb1857c628679c3be90fd9db37b3fa4b389b97ed94bc6aa361', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.777Z', 9, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.867Z","prev_hash":"9783bfb9dc0636bb1857c628679c3be90fd9db37b3fa4b389b97ed94bc6aa361","seq":13,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\xb94fdbdf7f9c2946ddf61fd974c936590a0bb5e1b12c2564a4a2e5b59920e2cc', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.867Z', 13, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.867Z","op":13,"prev_hash":"b94fdbdf7f9c2946ddf61fd974c936590a0bb5e1b12c2564a4a2e5b59920e2cc","seq":14,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xe94439400e35b883209173853bae48d027eda96c678e2c6eff8cb41349f8214b', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.867Z', 13, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.867Z","op":13,"prev_hash":"e94439400e35b883209173853bae48d027eda96c678e2c6eff8cb41349f8214b","seq":15,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x01994c168f64f6ff8ebca22981c9cc7ac82d5f820c74ccf9c24d3774d9e147c1', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.867Z', 13, 'sl_SE004KDPT4DBJBNP', 't1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.867Z","op":13,"prev_hash":"01994c168f64f6ff8ebca22981c9cc7ac82d5f820c74ccf9c24d3774d9e147c1","seq":16,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\xe7073e2c76b200b74371bedc1352d452376e2328d71daefb215bf8fb7206147b', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.867Z', 13, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.901Z","prev_hash":"e7073e2c76b200b74371bedc1352d452376e2328d71daefb215bf8fb7206147b","seq":17,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x0492672d2bba43cb32904f3b9877f893fbbe8a0487654afeff400b52cddbad39', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.901Z', 17, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.901Z","op":17,"prev_hash":"0492672d2bba43cb32904f3b9877f893fbbe8a0487654afeff400b52cddbad39","seq":18,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xe909af10357e50c0cafa0f0e3e232495b6776205eb36b6b6356d963203edec6d', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.901Z', 17, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.901Z","op":17,"prev_hash":"e909af10357e50c0cafa0f0e3e232495b6776205eb36b6b6356d963203edec6d","seq":19,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\xeea17c18b84bfaec564281043392abb053586e10d4761bdfa73322407f784cbe', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.901Z', 17, 'sl_SE004KDPT4DBJBNP', 't1', 'r_9KTVKYKDPVAAGMJTXSK3DV00X5', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.901Z","op":17,"prev_hash":"eea17c18b84bfaec564281043392abb053586e10d4761bdfa73322407f784cbe","seq":20,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\x85a8efa2e2f9e9f4f3204b84bc59ce9191654741e2bac3a8558b7accd228b898', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.901Z', 17, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.967Z","prev_hash":"85a8efa2e2f9e9f4f3204b84bc59ce9191654741e2bac3a8558b7accd228b898","seq":21,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\xe437112a0e076a7b662b7e24a21d30a74b5b831e2d254c48e9e1d9066ab7f93a', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.967Z', 21, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.967Z","op":21,"prev_hash":"e437112a0e076a7b662b7e24a21d30a74b5b831e2d254c48e9e1d9066ab7f93a","seq":22,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x9e2c3af3f7562286c568ec97638562df3c9aeb39b412c5ee234b39287b467827', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.967Z', 21, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.967Z","op":21,"prev_hash":"9e2c3af3f7562286c568ec97638562df3c9aeb39b412c5ee234b39287b467827","seq":23,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x7255707bc69062668f7c11b00273643617a364727ffe025002bfdf2e826fc075', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.967Z', 21, 'sl_SE004KDPT4DBJBNP', 't1', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:08.967Z","op":21,"prev_hash":"7255707bc69062668f7c11b00273643617a364727ffe025002bfdf2e826fc075","seq":24,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\x61a43cae550c2f2f1d34ec8d2c8a11a1e32963d40e0f25fc73caa0f3760d5c6b', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:08.967Z', 21, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.016Z","prev_hash":"61a43cae550c2f2f1d34ec8d2c8a11a1e32963d40e0f25fc73caa0f3760d5c6b","seq":25,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x2814f8d51ad1447d8e5c64cbd55fcb402be38469112c2a66b52c44b550de26f5', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.016Z', 25, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.016Z","op":25,"prev_hash":"2814f8d51ad1447d8e5c64cbd55fcb402be38469112c2a66b52c44b550de26f5","seq":26,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xa33327eb66c9190d05dcb29cc394a37bbc5c690e622186ecf4515f6918c91388', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.016Z', 25, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.016Z","op":25,"prev_hash":"a33327eb66c9190d05dcb29cc394a37bbc5c690e622186ecf4515f6918c91388","seq":27,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\xa82e0515f19439edfd592fd4af2065a81a1a41708da9dc3a4868881e5c26cd3f', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.016Z', 25, 'sl_SE004KDPT4DBJBNP', 't1', 'r_9KTVKYKDPVAAGMJTXSK3DV00X5', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.016Z","op":25,"prev_hash":"a82e0515f19439edfd592fd4af2065a81a1a41708da9dc3a4868881e5c26cd3f","seq":28,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\x97d6e10d473b077f666706d31041ac0cbaf530dd154386d8cb30219cde4fb56f', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.016Z', 25, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.044Z","prev_hash":"97d6e10d473b077f666706d31041ac0cbaf530dd154386d8cb30219cde4fb56f","seq":29,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\xe60f809aa646e95bfbe48149bb6da0907088de835bad42fe79c51336417feb58', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.044Z', 29, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.044Z","op":29,"prev_hash":"e60f809aa646e95bfbe48149bb6da0907088de835bad42fe79c51336417feb58","seq":30,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x18a063173e411253c78ae85baf8b2bd3aba798072d23f0b111b9377769706ca3', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.044Z', 29, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.044Z","op":29,"prev_hash":"18a063173e411253c78ae85baf8b2bd3aba798072d23f0b111b9377769706ca3","seq":31,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x1700b63a6b5ca7c2d37561887ec49b0e9e5a37471475bba92c74dfddd8a103df', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.044Z', 29, 'sl_SE004KDPT4DBJBNP', 't1', 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.044Z","op":29,"prev_hash":"1700b63a6b5ca7c2d37561887ec49b0e9e5a37471475bba92c74dfddd8a103df","seq":32,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\xfde24e1f26506798b0b417d9d0f6ca4cb507d40af82d5a8f15cfef7d8d249b08', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.044Z', 29, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.063Z","prev_hash":"fde24e1f26506798b0b417d9d0f6ca4cb507d40af82d5a8f15cfef7d8d249b08","seq":33,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x0e27d5f5e3874a9755547302092a15e24ab2ba33078a0a6ae8c73eb750850e99', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.063Z', 33, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.063Z","op":33,"prev_hash":"0e27d5f5e3874a9755547302092a15e24ab2ba33078a0a6ae8c73eb750850e99","seq":34,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xdf68a051beb673ba07e203edaae126e5fc6c5f2a51c275805f6fa2e14f8d129b', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.063Z', 33, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.063Z","op":33,"prev_hash":"df68a051beb673ba07e203edaae126e5fc6c5f2a51c275805f6fa2e14f8d129b","seq":35,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\xbfcf97c9b41e1aed1ea7604bbcb764e1af4e55fe37eb8282cef4973325bbf46e', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.063Z', 33, 'sl_SE004KDPT4DBJBNP', 't1', 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.063Z","op":33,"prev_hash":"bfcf97c9b41e1aed1ea7604bbcb764e1af4e55fe37eb8282cef4973325bbf46e","seq":36,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\xfc2c09fa4fb6a3e650b123f0273a98475b6b7669ddde58a75fe278cd026f1198', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.063Z', 33, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.089Z","prev_hash":"fc2c09fa4fb6a3e650b123f0273a98475b6b7669ddde58a75fe278cd026f1198","seq":37,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x7edcf071e0d8c398ec39d1f95cf556b4b035928eb064e1031bc9600525dce8fe', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.089Z', 37, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.089Z","op":37,"prev_hash":"7edcf071e0d8c398ec39d1f95cf556b4b035928eb064e1031bc9600525dce8fe","seq":38,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x9e3a9341f3b8a83c576d84f9d7b5af557c7fdf3510edcb5aa6024e6d91da80b6', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.089Z', 37, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.089Z","op":37,"prev_hash":"9e3a9341f3b8a83c576d84f9d7b5af557c7fdf3510edcb5aa6024e6d91da80b6","seq":39,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\xd8280a6f83d6a50cb6fdb8698bcbe27d2ef9138616582b4bbe6b75f8a7629197', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.089Z', 37, 'sl_SE004KDPT4DBJBNP', 't1', 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.089Z","op":37,"prev_hash":"d8280a6f83d6a50cb6fdb8698bcbe27d2ef9138616582b4bbe6b75f8a7629197","seq":40,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\x4c18d9303fa7c227c69e3caf60aa11754e4245fdfea63019d49670016ad279ec', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.089Z', 37, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.124Z","prev_hash":"4c18d9303fa7c227c69e3caf60aa11754e4245fdfea63019d49670016ad279ec","seq":41,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\xb99316720fb1e970b747cd7ca783e68e04b28eeade16329d1bc29c6062e28ec9', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.124Z', 41, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.124Z","op":41,"prev_hash":"b99316720fb1e970b747cd7ca783e68e04b28eeade16329d1bc29c6062e28ec9","seq":42,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x7f8c0d8fe1e946d68f28ce748240cbe9012823c54d3f3d71d22f6ebcf0b03362', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.124Z', 41, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.124Z","op":41,"prev_hash":"7f8c0d8fe1e946d68f28ce748240cbe9012823c54d3f3d71d22f6ebcf0b03362","seq":43,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x6ba02bea1aff5be70ff75557f4d4d31b9878260902201a4fd37e9ad59fb1f00d', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.124Z', 41, 'sl_SE004KDPT4DBJBNP', 't1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.124Z","op":41,"prev_hash":"6ba02bea1aff5be70ff75557f4d4d31b9878260902201a4fd37e9ad59fb1f00d","seq":44,"slot":"sl_SE004KDPT4DBJBNP","type":"write.derived","v":1}', '\x586867647d523d4a0d360fbea14d66db0c9f6ba0c13e42e2b02c97f2a261cae6', NULL, 'write.derived', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.124Z', 41, 'sl_SE004KDPT4DBJBNP', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_EMNWDXWFHV7ATGGDPY7318Q825","at":"2026-12-29T13:28:09.154Z","prev_hash":"586867647d523d4a0d360fbea14d66db0c9f6ba0c13e42e2b02c97f2a261cae6","seq":45,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x91484c1b5374ea4b877a9aa311e441578a89ced25c7afb710f4a218a43826918', NULL, 'write.head', 'ci_EMNWDXWFHV7ATGGDPY7318Q825', '2026-12-29T13:28:09.154Z', 45, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_EMNWDXWFHV7ATGGDPY7318Q825","at":"2026-12-29T13:28:09.154Z","op":45,"prev_hash":"91484c1b5374ea4b877a9aa311e441578a89ced25c7afb710f4a218a43826918","seq":46,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xd8415f22e56fea88c50a6acd24a049c40fe5d6e1a9cacb55a703cca17b5ee113', NULL, 'source.recorded', 'ci_EMNWDXWFHV7ATGGDPY7318Q825', '2026-12-29T13:28:09.154Z', 45, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_EMNWDXWFHV7ATGGDPY7318Q825","at":"2026-12-29T13:28:09.154Z","op":45,"prev_hash":"d8415f22e56fea88c50a6acd24a049c40fe5d6e1a9cacb55a703cca17b5ee113","seq":47,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x01c696244c05c5af81587df3227870424eabc6d52f433ca0c5f8e3bc780da6e3', NULL, 'write.base', 'ci_EMNWDXWFHV7ATGGDPY7318Q825', '2026-12-29T13:28:09.154Z', 45, 'sl_SE004KDPT4DBJBNP', 't1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_EMNWDXWFHV7ATGGDPY7318Q825","at":"2026-12-29T13:28:09.154Z","op":45,"prev_hash":"01c696244c05c5af81587df3227870424eabc6d52f433ca0c5f8e3bc780da6e3","seq":48,"slot":"sl_SE004KDPT4DBJBNP","type":"item.created","v":1}', '\x40fee04348f0fe3f347a1faa316ebd5f9539fc3b5ed19fbf75db903299853692', NULL, 'item.created', 'ci_EMNWDXWFHV7ATGGDPY7318Q825', '2026-12-29T13:28:09.154Z', 45, 'sl_SE004KDPT4DBJBNP', 't1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.179Z","prev_hash":"40fee04348f0fe3f347a1faa316ebd5f9539fc3b5ed19fbf75db903299853692","seq":49,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\xbc05ca5172fbece59ce6aed67a0f8a8e7aaa5d6a1a0c85b3d7018a83df9dd6e4', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.179Z', 49, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.179Z","op":49,"prev_hash":"bc05ca5172fbece59ce6aed67a0f8a8e7aaa5d6a1a0c85b3d7018a83df9dd6e4","seq":50,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x1e5016814cd100f85bad56d78a0f505a93d371fdb83c6e53c3e042db3ba62865', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.179Z', 49, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.179Z","op":49,"prev_hash":"1e5016814cd100f85bad56d78a0f505a93d371fdb83c6e53c3e042db3ba62865","seq":51,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x93a18928e770c6b90b3580e58146274f493e2bf30d3ce36deb79e69da5545e30', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.179Z', 49, 'sl_SE004KDPT4DBJBNP', 't4', 'r_083GHR8YEK5C98NQGWWH6MTDFS', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.202Z","prev_hash":"93a18928e770c6b90b3580e58146274f493e2bf30d3ce36deb79e69da5545e30","seq":52,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x268360ae4104a0112611131be97dbf389fe6cd1ac2a6ffb4053122e2b7b7ba59', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.202Z', 52, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.202Z","op":52,"prev_hash":"268360ae4104a0112611131be97dbf389fe6cd1ac2a6ffb4053122e2b7b7ba59","seq":53,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xe566957db576c6fd31232bf34c0dab201519aca59d030c891412e52eda587325', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.202Z', 52, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.202Z","op":52,"prev_hash":"e566957db576c6fd31232bf34c0dab201519aca59d030c891412e52eda587325","seq":54,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x3586e99fd353df224a3d31ba4c5c136779bcd0ecfcb9704f773e1a1e8c5070b2', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.202Z', 52, 'sl_SE004KDPT4DBJBNP', 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.227Z","prev_hash":"3586e99fd353df224a3d31ba4c5c136779bcd0ecfcb9704f773e1a1e8c5070b2","seq":55,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x5d223f108f7799d7c74b931163e867822b8af089bc5e5be7675d06b08f51e075', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.227Z', 55, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.227Z","op":55,"prev_hash":"5d223f108f7799d7c74b931163e867822b8af089bc5e5be7675d06b08f51e075","seq":56,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x1a97def2437db17bb69a63037e46d97734d18abebb0debbf167db86f5d26d028', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.227Z', 55, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.227Z","op":55,"prev_hash":"1a97def2437db17bb69a63037e46d97734d18abebb0debbf167db86f5d26d028","seq":57,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\xfab5ddceec31d3a9551743b2d84c3a78d0a23790d71cbb518d5a3d639f35860e', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.227Z', 55, 'sl_SE004KDPT4DBJBNP', 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.251Z","prev_hash":"fab5ddceec31d3a9551743b2d84c3a78d0a23790d71cbb518d5a3d639f35860e","seq":58,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x94bcaad65bccb2e6fc96fd3f733730309bfc0f1012c40ef5adb4e08cefcc6967', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.251Z', 58, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.251Z","op":58,"prev_hash":"94bcaad65bccb2e6fc96fd3f733730309bfc0f1012c40ef5adb4e08cefcc6967","seq":59,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xc65d2e68a808b520b2093521f478b4f77a5474303b2ec945aec0660074a57c48', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.251Z', 58, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.251Z","op":58,"prev_hash":"c65d2e68a808b520b2093521f478b4f77a5474303b2ec945aec0660074a57c48","seq":60,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x3d71e449038a98d4b469f17dac92c01e0c2bf3356b799ec8f941ccfbcd5fca29', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.251Z', 58, 'sl_SE004KDPT4DBJBNP', 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.251Z","op":58,"prev_hash":"3d71e449038a98d4b469f17dac92c01e0c2bf3356b799ec8f941ccfbcd5fca29","seq":61,"slot":"sl_SE004KDPT4DBJBNP","type":"item.created","v":1}', '\x9fec4f5a2516fc5d1700a21b3372903b56840d86fab8337bfcf2590eaee44444', NULL, 'item.created', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.251Z', 58, 'sl_SE004KDPT4DBJBNP', 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.278Z","prev_hash":"9fec4f5a2516fc5d1700a21b3372903b56840d86fab8337bfcf2590eaee44444","seq":62,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\x149c07e8ad9b9f452a44cde4acf7bae0910b74c4ce24aa94bc60b8c840a071b2', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.278Z', 62, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.278Z","op":62,"prev_hash":"149c07e8ad9b9f452a44cde4acf7bae0910b74c4ce24aa94bc60b8c840a071b2","seq":63,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x7e5e07e2faa106609c141ad03ab8213b178a94f9d37a6b0741cf3c6bab3587ee', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.278Z', 62, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.278Z","op":62,"prev_hash":"7e5e07e2faa106609c141ad03ab8213b178a94f9d37a6b0741cf3c6bab3587ee","seq":64,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\xfccfe434c7e19c76e9921efd315a46eeaface257cf9a79e84e7ec37ed91376f2', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.278Z', 62, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.278Z","op":62,"prev_hash":"fccfe434c7e19c76e9921efd315a46eeaface257cf9a79e84e7ec37ed91376f2","seq":65,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x9020f311c2b3f50a8f097d4a76efdbab42357a156b1f2eee942fa4e9d4c43c2d', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.278Z', 62, 'sl_SE004KDPT4DBJBNP', 't3', 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.278Z","op":62,"prev_hash":"9020f311c2b3f50a8f097d4a76efdbab42357a156b1f2eee942fa4e9d4c43c2d","seq":66,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x37cd99d89b3153824cf74b8df0b03eb074d8ebd700c6ea07ad6b1a00b12a5de1', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.278Z', 62, 'sl_SE004KDPT4DBJBNP', 't3', 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.295Z","prev_hash":"37cd99d89b3153824cf74b8df0b03eb074d8ebd700c6ea07ad6b1a00b12a5de1","seq":67,"slot":"sl_SE004KDPT4DBJBNP","type":"write.head","v":1}', '\xe9c0c9d2798d73f7375673538f7c4343b3320eda5a0e43388dc46dde6d371810', NULL, 'write.head', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.295Z', 67, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.295Z","op":67,"prev_hash":"e9c0c9d2798d73f7375673538f7c4343b3320eda5a0e43388dc46dde6d371810","seq":68,"slot":"sl_SE004KDPT4DBJBNP","type":"source.recorded","v":1}', '\x538cb3de31ec856b3900e987ba75eca60d191455a62365af36164b6be912bab0', NULL, 'source.recorded', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.295Z', 67, 'sl_SE004KDPT4DBJBNP', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_JHQK85Z2F6080T681040KBV7QA","at":"2026-12-29T13:28:09.295Z","op":67,"prev_hash":"538cb3de31ec856b3900e987ba75eca60d191455a62365af36164b6be912bab0","seq":69,"slot":"sl_SE004KDPT4DBJBNP","type":"write.base","v":1}', '\x9285f2c8faa155a89953f75b87b5546af8b6e25466388dd0a65a075d0b1349fd', NULL, 'write.base', 'ci_JHQK85Z2F6080T681040KBV7QA', '2026-12-29T13:28:09.295Z', 67, 'sl_SE004KDPT4DBJBNP', 't3', 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '9');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_6WYAC5JXVDXXQVQ4DT61AVW3BF');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_DQQSDH994MREG6D0', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_62ZNGA6WYWS4BFG9', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_7V2SNWD5ZPFXT6YE', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_PYXNSQVKS4RDPR61', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_PYXNSQVKS4RDPR61', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_PYXNSQVKS4RDPR61', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_PYXNSQVKS4RDPR61', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_SFAC8X4RF2FVBG9T', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_SFAC8X4RF2FVBG9T', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_SFAC8X4RF2FVBG9T', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_SFAC8X4RF2FVBG9T', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_SFAC8X4RF2FVBG9T', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_SFAC8X4RF2FVBG9T', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_PYXNSQVKS4RDPR61', 'conflict', 'sl_SE004KDPT4DBJBNP', 't1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_SFAC8X4RF2FVBG9T', 'awaiting_confirmation', 'sl_SE004KDPT4DBJBNP', 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'open', NULL, 58, false);


--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_083GHR8YEK5C98NQGWWH6MTDFS', 't1', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_JHQK85Z2F6080T681040KBV7QA');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL, NULL);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1, NULL, NULL);
INSERT INTO public.principals VALUES ('ci_JHQK85Z2F6080T681040KBV7QA', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7, NULL, 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8');
INSERT INTO public.principals VALUES ('ci_EMNWDXWFHV7ATGGDPY7318Q825', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8, NULL, 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8');


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_SATZEFY092FKTRDE', 1, 'ci_JHQK85Z2F6080T681040KBV7QA', NULL, '2026-12-29T13:28:09.314Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_QA37BVMV617C2DPX', 2, 'ci_JHQK85Z2F6080T681040KBV7QA', NULL, '2026-12-29T13:28:09.332Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-29"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_TM7Y9VVJ65F8NQDQ', 3, 'ci_JHQK85Z2F6080T681040KBV7QA', NULL, '2026-12-29T13:28:09.346Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_N6NX580XCASZ7VMZ', 4, 'ci_JHQK85Z2F6080T681040KBV7QA', NULL, '2026-12-29T13:28:09.361Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_DBT9FQY2CP04ZXT1', 5, 'ci_JHQK85Z2F6080T681040KBV7QA', NULL, '2026-12-29T13:28:09.376Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_01XEW4NKZ3ESJGGS', 6, 'ci_EMNWDXWFHV7ATGGDPY7318Q825', NULL, '2026-12-29T13:28:09.386Z', 67, 'history', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_V187XRRSEZ2YE8Y6RFPJSDFCA5"}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_QS28A1E5NTDQ98N4', 7, 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', NULL, '2026-12-29T13:28:09.397Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_MF2JN7EEVD7TG2T4', 8, 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', NULL, '2026-12-29T13:28:09.405Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_N62AD2CY3SWWKXAD', 9, 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', NULL, '2026-12-29T13:28:09.412Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_8BY31K0X42YXF63R', 10, 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', NULL, '2026-12-29T13:28:09.420Z', 67, 'query', false, false, 'sl_SE004KDPT4DBJBNP', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_F1NDFP55DBWH8C8J', 11, 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', NULL, '2026-12-29T13:28:09.429Z', 67, 'pending', false, false, 'sl_SE004KDPT4DBJBNP', 1, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_SATZEFY092FKTRDE', 0, 't1', 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_SATZEFY092FKTRDE', 1, 't1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_SATZEFY092FKTRDE', 2, 't1', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_QA37BVMV617C2DPX', 0, 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TM7Y9VVJ65F8NQDQ', 0, 't3', 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TM7Y9VVJ65F8NQDQ', 1, 't3', 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_N6NX580XCASZ7VMZ', 0, 't4', 'r_083GHR8YEK5C98NQGWWH6MTDFS', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DBT9FQY2CP04ZXT1', 0, 't5', 'p_DQQSDH994MREG6D0', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DBT9FQY2CP04ZXT1', 1, 't5', 'p_7V2SNWD5ZPFXT6YE', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_01XEW4NKZ3ESJGGS', 0, 't1', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_QS28A1E5NTDQ98N4', 0, 't1', 'r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_QS28A1E5NTDQ98N4', 1, 't1', 'r_EYFB4HNEQ1WEGABYKF0WARAE7S', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_QS28A1E5NTDQ98N4', 2, 't1', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_MF2JN7EEVD7TG2T4', 0, 't3', 'r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_MF2JN7EEVD7TG2T4', 1, 't3', 'r_ZY9214JM1KVGQQBDZBS0N4ZE22', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_N62AD2CY3SWWKXAD', 0, 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_8BY31K0X42YXF63R', 0, 't2', 'e_8VTMXX8163P7QVXCTWQK7BQEZ3', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('820b9c965cbae943005ac4ca0698386db41345acbd73dc5df0fdd915f20dcbe0', 2, '2026-12-29T13:28:08.676Z', NULL);
INSERT INTO public.request_keys VALUES ('0d6962d362d87a75eb0b6ccae165a146b9d4b78aca13b2d89ddf29757d1dec94', 9, '2026-12-29T13:28:08.777Z', NULL);
INSERT INTO public.request_keys VALUES ('8597fbcc260e1c0256c25a21e4d23e05230401e5e500334ae83b455ac3db63c2', 13, '2026-12-29T13:28:08.867Z', NULL);
INSERT INTO public.request_keys VALUES ('6f8dc21e5997570d6f768bfd7d158c11e6c80eb6ee9da5ed3b01962817e046b2', 17, '2026-12-29T13:28:08.901Z', NULL);
INSERT INTO public.request_keys VALUES ('f167f89dc1162c69a24b6247dc49fc7ee1e880c8e0a5026e274ec7b029b3ed70', 21, '2026-12-29T13:28:08.967Z', NULL);
INSERT INTO public.request_keys VALUES ('e15ad09ceaa989eb728dec6143473111f0e94f9c56e0445192ed6b9aafa82bf8', 25, '2026-12-29T13:28:09.016Z', NULL);
INSERT INTO public.request_keys VALUES ('3325edc3d040635b668bdf082589cc368ea6bdfa4d3c66e60537f6df146bea72', 29, '2026-12-29T13:28:09.044Z', NULL);
INSERT INTO public.request_keys VALUES ('5a9eb09ef3e38d82e9108ccee48879d69c64391b087fbf872e9b3d8faa06a7a6', 33, '2026-12-29T13:28:09.063Z', NULL);
INSERT INTO public.request_keys VALUES ('007cf5fbafc7860ad8ddc4c33d0eee3d8d7f14617713b447bc13d9ba949fc830', 37, '2026-12-29T13:28:09.089Z', NULL);
INSERT INTO public.request_keys VALUES ('32ce85391395fc00d9c98fa70dcb7896e91b81ba73827427f211531543921071', 41, '2026-12-29T13:28:09.124Z', NULL);
INSERT INTO public.request_keys VALUES ('511dac9ea040f95956d9dfe905dcd9ad06c3d8c73443b583a4a2155096057c2b', 45, '2026-12-29T13:28:09.154Z', NULL);
INSERT INTO public.request_keys VALUES ('9ea69ada3675d1d78dd63138b6e87acdfbcb5ac9513fbd67bc07457d81d127ec', 49, '2026-12-29T13:28:09.179Z', NULL);
INSERT INTO public.request_keys VALUES ('529db8c777811703364c2a02d17a5d33e2e9853ca4020a52d4fea84db69821dd', 52, '2026-12-29T13:28:09.202Z', NULL);
INSERT INTO public.request_keys VALUES ('ae38399ff68e21ab0593b8c7a49fb09add3298948c739a5e9ccb84470ba807c6', 55, '2026-12-29T13:28:09.227Z', NULL);
INSERT INTO public.request_keys VALUES ('3ea577c51245d4ecb4978ba202545061f23593f584cfda6c216453471b100afe', 58, '2026-12-29T13:28:09.251Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_EYFB4HNEQ1WEGABYKF0WARAE7S', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_9KTVKYKDPVAAGMJTXSK3DV00X5', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_083GHR8YEK5C98NQGWWH6MTDFS', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_ZY9214JM1KVGQQBDZBS0N4ZE22', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_SE004KDPT4DBJBNP', 1, 3, 'd_QCQ5EQSRDM917AFP', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_SE004KDPT4DBJBNP', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_32TMHNKKYCSGDRVE', 'user_message', 'user_stated', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (14, 's_4X83PFRPS85AMA40', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (18, 's_WJKFKQH645Y39VXK', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (22, 's_GZJ9ATDVAC48VXH0', 'user_message', 'user_stated', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (26, 's_JZQT0MG78E4Q3X4P', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (30, 's_408RB7BQ95Z4F1WE', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (34, 's_TV4D6QSRT0QGB4NM', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (38, 's_EYHFRHJXH2QDAYAP', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (42, 's_628X4H7FSDC3S0ZJ', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (46, 's_T229EBSDBPX2Q5ED', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (50, 's_H4TA2TKQEFN52SX5', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (53, 's_YS6ZF7T8NSJ9WB80', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (56, 's_EZ6X066MNR7W2F9W', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (59, 's_VQKS6517TGYMV9BQ', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (63, 's_ADGDG0FYEPB3BRDP', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (64, 's_KD4ES5MYKVFZTCRP', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');
INSERT INTO public.sources VALUES (68, 's_2KPT13A91M66RHAR', 'api_call', 'agent_inferred', 'sl_SE004KDPT4DBJBNP', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_V187XRRSEZ2YE8Y6RFPJSDFCA5', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_9KTVKYKDPVAAGMJTXSK3DV00X5', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_8CZPBWR81RSRVGP2B0KYPJ9RJW', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_EYFB4HNEQ1WEGABYKF0WARAE7S', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_9KTVKYKDPVAAGMJTXSK3DV00X5', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_8CZPBWR81RSRVGP2B0KYPJ9RJW', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYFB4HNEQ1WEGABYKF0WARAE7S', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_8VTMXX8163P7QVXCTWQK7BQEZ3', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_ZY9214JM1KVGQQBDZBS0N4ZE22', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZY9214JM1KVGQQBDZBS0N4ZE22', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ETV8VRV4QQA4F1HCKSS0N0BRJ3', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_083GHR8YEK5C98NQGWWH6MTDFS', false, 'half of lunch', 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_083GHR8YEK5C98NQGWWH6MTDFS', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_083GHR8YEK5C98NQGWWH6MTDFS', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_V187XRRSEZ2YE8Y6RFPJSDFCA5');


--
-- Data for Name: table_activity; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.table_activity VALUES ('t5', 'sl_SE004KDPT4DBJBNP', 41, '2026-12-29T13:28:09.124Z', 'ci_JHQK85Z2F6080T681040KBV7QA');
INSERT INTO public.table_activity VALUES ('t1', 'sl_SE004KDPT4DBJBNP', 45, '2026-12-29T13:28:09.154Z', 'ci_EMNWDXWFHV7ATGGDPY7318Q825');
INSERT INTO public.table_activity VALUES ('t4', 'sl_SE004KDPT4DBJBNP', 49, '2026-12-29T13:28:09.179Z', 'ci_JHQK85Z2F6080T681040KBV7QA');
INSERT INTO public.table_activity VALUES ('t2', 'sl_SE004KDPT4DBJBNP', 58, '2026-12-29T13:28:09.251Z', 'ci_JHQK85Z2F6080T681040KBV7QA');
INSERT INTO public.table_activity VALUES ('t3', 'sl_SE004KDPT4DBJBNP', 67, '2026-12-29T13:28:09.295Z', 'ci_JHQK85Z2F6080T681040KBV7QA');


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

\unrestrict nCL0mrcohag9i3UlKegRKLPr3KUX2d3uPdIf4VuYdey5ggjMzu0zztFy9MCiVVx

