--
-- PostgreSQL database dump
--

\restrict fnsdtptSLlagaiMhef8ZCZlXEtjeguTm54gTuNnB6REMQZSXDkUOC5dBfHhtRlW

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
-- Data for Name: base_sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.base_sources VALUES (11, 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_7QZMG8VXQTK51NJ97QS7S75PDT', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_7QZMG8VXQTK51NJ97QS7S75PDT', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_7QZMG8VXQTK51NJ97QS7S75PDT', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_7QZMG8VXQTK51NJ97QS7S75PDT', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_XP04SCENGS42AJ67XGH2MPW3C6', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_XP04SCENGS42AJ67XGH2MPW3C6', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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
INSERT INTO public.block_deps VALUES (61, 'impact/1', 0, 57, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'proposed/0', 0, 60, 'f2', 0, 'deps');
INSERT INTO public.block_deps VALUES (61, 'scope_valid', 0, 60, 'f2', 0, 'deps');


--
-- Data for Name: catalog; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_8QW83YBYM0SYENFG', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_8QW83YBYM0SYENFG', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_8QW83YBYM0SYENFG', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_8QW83YBYM0SYENFG', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_8QW83YBYM0SYENFG', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_JVGJVJYNQADRXBCV', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_CZRB1C711E1M5EFY', '2026-11-02', 86, 2, 41);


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

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_CZRB1C711E1M5EFY', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_CZRB1C711E1M5EFY', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_K1R5DWB8C0XS05Q6', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_CZRB1C711E1M5EFY', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_K1R5DWB8C0XS05Q6', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_JVGJVJYNQADRXBCV', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_JVGJVJYNQADRXBCV', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_JVGJVJYNQADRXBCV', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_CZRB1C711E1M5EFY', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'disputed', 'pi_MFR19E2JDS627MF7', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'awaiting', 'pi_JJNMATMK6H4VACT3', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'ver', 21, 0, 'rd_HHQS31VBQGTVYRD8');
INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'ver', 41, 0, 'rd_HHQS31VBQGTVYRD8');
INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'ver', 37, 0, 'rd_HHQS31VBQGTVYRD8');
INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'ver', 55, 0, 'rd_ZHZ8K2V174X3M1SB');
INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'ver', 67, 0, 'rd_JDSRJYTNZP63CW0H');
INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'ver', 62, 0, 'rd_JDSRJYTNZP63CW0H');
INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'r_XP04SCENGS42AJ67XGH2MPW3C6', 'ver', 49, 0, 'rd_GYJK8Z5Y4HA0PZ7Q');
INSERT INTO public.last_read VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '', 'sl_8QW83YBYM0SYENFG', 'sv', 1, 0, 'rd_AQ7SQ7WS3WEV2GA1');
INSERT INTO public.last_read VALUES ('ci_X96EW0VRE142MPHXYHKGE61Q9J', '', 'sl_8QW83YBYM0SYENFG', 'sv', 1, 0, 'rd_7XEFZ61X15TDFBZV');
INSERT INTO public.last_read VALUES ('ci_X96EW0VRE142MPHXYHKGE61Q9J', '', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'ver', 21, 0, 'rd_7XEFZ61X15TDFBZV');
INSERT INTO public.last_read VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', '', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'ver', 21, 0, 'rd_B9TH7CQ683950R2P');
INSERT INTO public.last_read VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', '', 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'ver', 41, 0, 'rd_B9TH7CQ683950R2P');
INSERT INTO public.last_read VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', '', 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'ver', 37, 0, 'rd_B9TH7CQ683950R2P');
INSERT INTO public.last_read VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', '', 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'ver', 67, 0, 'rd_B83QC5VTCW9WS20X');
INSERT INTO public.last_read VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', '', 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'ver', 62, 0, 'rd_B83QC5VTCW9WS20X');
INSERT INTO public.last_read VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', '', 'sl_8QW83YBYM0SYENFG', 'sv', 1, 0, 'rd_B4NF0TZX1C3CXHJM');
INSERT INTO public.last_read VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', '', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'ver', 55, 0, 'rd_B4NF0TZX1C3CXHJM');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":7,"tenant_id":"tn_QNNQ7FPA4HDM4FNTDGZ8HSFGAD"}', '\xca0203492734090c4f98f9b90fa0a9458e6c10600d96a7797bf248e8989b6086', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_ASG4Q7V5W19RP1K3PX25WPXAQY"}', '\x933e2569fc4d6d1ae88a62dd52a1db98256704a403e89c9553bf3fd8f717a68b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-18T12:12:34.184Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xc9e0f2882f48f9ea2d7ebb1b069197960d4c9bc6f0628b1f034856b45871df1a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"0d4edd8ab704d289d47446f664c01fde22276bd6d8cad4f02e5e2f4f70b28b6f"}', '\x1954775ddef0f87816a5f9f6cdef7d334ccd2ee947a2135046edb24ae4ef8afa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_2415KBJPERZ6VGNG"}', '\x2cd15d3b87fe4a3b050c5d97f6ca0142cca331fc239d808aedeeae37566b27bd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_8QW83YBYM0SYENFG","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\xcbc0ac0af9e13b34be7fb5723f0713d22e07302d85927f2354bb0396f6d28bfb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_2415KBJPERZ6VGNG","outcome":"applied","target_version":1}', '\x5a8ac0cb0dea5c75fc2c655f526e980c848651afe574c565d7b17edf0b861ee7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_2415KBJPERZ6VGNG","target_version":1}', '\x81f4b4a58797223118f3227c132c3d536dfec4c823762d2234b7736ef4a80456', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_2415KBJPERZ6VGNG","rebuilt_tables":[],"to_version":1}', '\x725e1d944cde354fcff40ee4fd5901817e4fbc1c840ed5fcb09ba124ade0b0f8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-18T12:12:34.250Z","ruleset_version":1}', '\x8f6f7f16c82b0f6cb7eba989b6044fe0a79e6a8bb344802c9b20b23c165b5bc1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x5e5d251529bfc3bebf821e4f824c08e0137844f9555f4fc9b012f60948dc57dc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-18T12:12:34.256Z","ruleset_version":1}', '\x92a2870c5580bcc24228c0d51afa0106d3d3bc34a89a7cb035cd58d421f40ac5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_X96EW0VRE142MPHXYHKGE61Q9J","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x061303f5e14a7e4a97acc47a53b8ba6ecde3c2a8e054aaca91b86b434846ead5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.261Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x6a1d6f0f81b79d21dc1b227731043c47d8d0d544684516eb714f06514e182cfe', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C","table":"t1"}', '\x9feab15f6e93e8ebbf7f8f6f25d6221e20857f3734feeccdd9dcc92171f25f22', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"ea77728b9605297b82d021fed2a43cda588a5a60c156cb9aac21ab54a13823c3"}', '\xbc7f47bfc0672e8b105f3786b8fa8a9c834da19bb9eb12d4c5098194781fb1d9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_3RBCC196BZK4Y4WP"}', '\x89bca6bef8252af934c9c39d7f5a5f4dee46f71abd93ccc056807a400b59c00e', NULL, NULL, NULL, NULL);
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
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C","sv":1,"table":"t1"}', '\x46b322b0d464b1fe086b9a7502c3b0486cc0e3742b7946e8c00c0c67e490f9cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_CZRB1C711E1M5EFY","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x3529f3de1b27fcdea6ffe118f68f179fba69c4cbc3b1ec9737112a006547e149', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.293Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x216af31a3ec6ae9a9368afb3d9e41228461aac32e395b7c9e4be8fd185c61609', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_RJDG7489FWE3M7XTXWH51B7R7T","table":"t1"}', '\xe2f9f9860075e374b4276c618bc4427cb3c9132c03b5fa1ab3e71d7a5a7c051c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"4c236fea0c55ac0fed43d020a208ed9065baf2d0417407a8c2bd27f8dfda4d63"}', '\x543f522aa91a08bf8e6152a92ba32f8e675c21fcc832db6417cea5c7ff2bc4a4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":"30","date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xe4116e23f72496002d2300f41dfdee5275bf900c83f75a551ee01b86c9c1e31b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_MVMFNH130FAHCQC8"}', '\x4574543ab3106a29369c5f38ddf9cf6c71669627eee0134c0d8ec5787bdc7bef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_RJDG7489FWE3M7XTXWH51B7R7T","sv":1,"table":"t1"}', '\xf182a006c109fa296b2404e8c59c37248cef47b2601d1bfbb489d47570900f0e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_CZRB1C711E1M5EFY","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xe808aabcb9ee2c20051ca6a455e99b463a02e804e6fba393914e903e08643623', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.310Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x0552b0726f9ac2299a780330869ce867433463f509abe0f93611274c10a9ba03', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_7QZMG8VXQTK51NJ97QS7S75PDT","table":"t1"}', '\x10dbce57714df5d7532112af86dc2493b68c77e2b92f18846d117a50c9809ede', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"c1b819d1fd29aa95e61ce92b148e24c44720e1ec2d5f62e90eb4886022c821ef"}', '\x58ec334f302e580507dc4b99833ad9e36a43a5432969ddf71728bc31e2d5b98d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":"18","date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x0e55fc88b3910ba8a49656dea290a3a318cd78900d13f5a16318006749c04b26', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_N8FGER62GJ1J609X"}', '\xb6fc7885f797660fdab507e232e7a445c5fc7731f6e82a1be062c4aff5cc4bbf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_7QZMG8VXQTK51NJ97QS7S75PDT","sv":1,"table":"t1"}', '\x0ce833fb4070543f3ecfb99a32da4d0337d28685d98d1a606d662e5aed9caf2f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_K1R5DWB8C0XS05Q6","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x1350783d00e534061aa29346058802093e31edc464f8ddc71c8313c3bbdc5044', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.330Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xebedb8936ed768f81214df019d7e81592c23a740234784d111a3ab51ba4e7dbb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\xc092063bf053213e7b264d4120666b88f8f617edda57bc7f131fd4734135181f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"1e928e5a2b96aa1b52f3903458398196b7a122c0ad8743a1879fe8504851e158"}', '\xa6058ec2a8b00a79815a70e977ad6e5fad8163ac0c351d71299692f53ef49c8a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_X3K7QHBXBQE9HH4R"}', '\x5f9806a27cee6c80545a7d0d63a660287017e531276fb751bb13455df37c5a49', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C","sv":1,"table":"t1"}', '\xae0c84cff862aab68ebcf67c0bcbe9cb5e29392ab65142c1e2a6c2f2c1086a04', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_CZRB1C711E1M5EFY","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xd80ae2070da620fa9dc98f27914b035f6f17e54061a7ea3ca6c35c04fc882f84', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.353Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x2c9e2ee21eb7e78f49863a3d03bc276ee5798b155bca8635fd33e02d47cc2b24', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_7QZMG8VXQTK51NJ97QS7S75PDT","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\x29eb016e44ca3e3a2004c106fa39367c377cfae8b0f67ee72fb75c270354c43e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"8e861bbd25b713aca39bf1d16e400986860baf18a55a93044647f3eb96f9d514"}', '\xa464cf7a075dce3bc8f2c7dc07e462cb34ac6429ffa7fcd169970e24313e612a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_7QZMG8VXQTK51NJ97QS7S75PDT","table":"household.expenses","ver":"v17.0"}', '\xc78037b6e8aa13819e749f62a287bdec962d11f0ad239ba2b98da4d39d12d8a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M9ZFF06AMR2TN51B"}', '\xfaab04e00e782ac3e3698090ac62506110efdb1e0961eed4894a53cf3f80d69d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_7QZMG8VXQTK51NJ97QS7S75PDT","sv":1,"table":"t1"}', '\x25bcdac6b012b8c30ecefab15ccc8a2e765e3bfbaea6b78b6989cbedddb2e164', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_K1R5DWB8C0XS05Q6","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xcb94e3f4e959c4a57df58934081527383c581f90f3a17167b4385d8ff07711be', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.379Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xdfb588693c33ad0ce07219d6d4dcef7a2ea9860fe448e86b9be5dc6290a1f64c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","table":"t1"}', '\x968a9902dea5274cc488c479e1367a63f7ac91d14a0b3844d8eab8d5200b0d5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"f5e41ce2db17edc7fe3f3845dcb9c3050942d9aa88d7dbadd61cee959f964138"}', '\xfd4522a14dbd5f85d49f6d9962fb2dee469264054ec823a144e85139c6e90c8e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":"9","date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x009ccdda3b9466c35783de235fa438df7d5c6832043c7a5279f8ca7acca1aa9e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_6SZ4JTXDEK2GW68C"}', '\x3f3096831367c43ee199051e5182cb1f7c7972ff29b46c73dfbfa31d243a4592', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","sv":1,"table":"t1"}', '\x4c9696cc201a500c63485b15f19af406d91172990a6140faf89a94849d5281ac', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_JVGJVJYNQADRXBCV","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xa3d908bc7e083c08a996280296d64ef43e01925324be7d8679531b2b9ee05e39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.392Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x479e3a3009a8f516f58dfc3c901c8719b049da93d2e0a947b07d459c361e0a5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\x3e6b84a71b801f7d67f7e734af04f4334ecc99953fe535cd89c62f259a95ce37', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"de6707460d009db9204a5e82d004c45874812ab6ad2c463a4a40846cbe596044"}', '\x3be5c807a083d004f69ea5c617ecd7754cebc51c6b572f5fb2f33af9ce977143', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","table":"household.expenses","ver":"v29.0"}', '\x6f1112af97af19bb213f4187c918c6c522dcca6b702cddc5a0da94dfbdb32016', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_7YR739Q2JG50ANB1"}', '\x48a17e577252fb83b6e507a1a00e246d921f3be63eddd04bd4437cbc9e5dd61a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","sv":1,"table":"t1"}', '\x01176ccf6bb84bbc5807966d5b2edd293ae4df111c002096ade414d40acaa5f1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_JVGJVJYNQADRXBCV","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x3793308122c2880023fcf89487a7122679656b36b959456dca75933c33dab121', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.410Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x6d7527a450994f95ed5f6d43ac3437d1ba4698f6e01cf2d4f420dfa3bbc64f70', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","table":"t1"}', '\x5c23573d069d886a76a594024eb4de011400d542ad2a336559c074526e8122ce', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"82b652bebbbb6473b780b1a923aaf54bc14a1873b09afbea6e18a69e420ea506"}', '\x22e494448c1ec1965a645afad36a8a66936546405367734d67ba8109a0e7eb8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","table":"household.expenses"}', '\xfbb727d00a85afda2eb46e56a28af87dc0b8c69ea7e2079d1ce023598a95e72a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_B229ZTSW05GXP87S"}', '\xde8db46d8fe2fdc988ebd842ed9b2f1afebc255e8f559b8864d99ba8ededae8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_SJ3HSN6SFFR57GC56QN0EXGDVM","sv":1,"table":"t1"}', '\x01176ccf6bb84bbc5807966d5b2edd293ae4df111c002096ade414d40acaa5f1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_JVGJVJYNQADRXBCV","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x807c4fabdac604784397468df371adc4de23739cf3bd635d5ca4562c1867e099', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.430Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x10380362bc09b27043a50150021bef9bc9fc2d50110f70915bcac297c40a7416', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_RJDG7489FWE3M7XTXWH51B7R7T","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\xbd9f4e7ad4d0e38f6e7c6a234b23df777c641cd40b241aaaeb6727b0941ed3f6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"87fe97b62dc02f56a06f814948cb716cd91d2adc0f5b14e96b629c2d67b34e36"}', '\x322154732547718e89b62ea5acf3da17ab5c897adc25280f50a7b24d535d5474', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_RJDG7489FWE3M7XTXWH51B7R7T","set":{"amount":"32"},"table":"household.expenses","ver":"v13.0"}', '\x6d8aa86881f5275f2f8fb35d5604752cd43497dbd61b227e8efd26e7bf6a4ccc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_5N856R8M0J72S60S"}', '\x209a8e2c52ced2a46d52fa6b69e8e72273ac91fbff5aa42b03d196397dc8849a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_RJDG7489FWE3M7XTXWH51B7R7T","sv":1,"table":"t1"}', '\xbbbd89d7ac8d20f1efedd3cf06ac87313b1a67a8747e6442754604a6e28f8ee8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_CZRB1C711E1M5EFY","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x5bf9a4d5bdd2a6f3e56c86fac98f4b1b42e0632fe8d2d1a88bf992950aa31034', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.448Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xcbadb09330cd0caafa33039e85f40a5c6487d9fbcfa47f2dd5260562c261654a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_RJDG7489FWE3M7XTXWH51B7R7T","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\x51c484a6f6fb3cb2f51b3cfeca5e30602149b1274ac538f2323505c5a268dca7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"fadbda4f5a4dee32dc232383880c362e8e1459961489ba277b85fb21210bb8f0"}', '\xba1b1d3425c90f47952dfc1cbdb3477d9e4a475f46f98880a8661863b84b06b2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_RJDG7489FWE3M7XTXWH51B7R7T","set":{"amount":"35"},"table":"household.expenses","ver":"v13.0"}', '\x0aabfd4a45cff38d1fd4484908ad9dcf378e70cc9d889f91f3624de71bf72643', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_9YJZ44ZGNV9C24XN"}', '\xb8d8562f3c55db178c2aeede72e14b4c91009634e2f05db03b898a0ff7fde17c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_RJDG7489FWE3M7XTXWH51B7R7T","sv":1,"table":"t1"}', '\xbbbd89d7ac8d20f1efedd3cf06ac87313b1a67a8747e6442754604a6e28f8ee8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_MFR19E2JDS627MF7","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_RJDG7489FWE3M7XTXWH51B7R7T","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x6c79ac4de9a554909dc059206fe03ef7018fb8866f2cdc359f715b80555f69ce', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.529Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x432284eed4e66429e0ca856efc9039af28f877016de39be0ec37ae1d3f18baad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\x5c8a7b6883a556b745f7050a764cc0d00c9c427fb38fe81c2352fd556dfdb5bd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_PTDZKKW6FMWEDTRT4YKZ22PS8C"', '\x3c44ebad63ececbab9bd740474416843c618f92e09046ab68d56f42c0884be3a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_XP04SCENGS42AJ67XGH2MPW3C6","table":"t4"}', '\x31cfc196543575b53cc761f7f02572f657953033033feeed71fa5d21f6fc09ba', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"05c6ef7f9d406d8f86f14c3b29619be9ee4f337181bdb243615bb39588b3e3e6"}', '\x030cdc301a56c6dc6b263cd7395bd8c2c6af14455a3f938dc38b384404962228', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C","note":"half of lunch"},"table":"household.refunds"}', '\xaa0bff38de567b679f24030da04c9b9ab30238d32a4adecbd143e6da864f9cdc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RQJN92AJG8R1FBJP"}', '\xa6376760aa59a54bbd1864a3cedb148851e1446c0002587d996806dc4dbf0d8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C"}', '\xf9d69973cdf71ec8f5628d877115fd17828bdb3b748641d5d12cf6ba9f08ea70', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_XP04SCENGS42AJ67XGH2MPW3C6","sv":1,"table":"t4"}', '\x5ce89fd0f9d8927baa73e5ac67b2d48572de313f6bceb99a6c2b9098835c3596', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.555Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x287ac8f1a0e2a21f15a43edd1ecf80ca1039465b015fc25be48da7ba586f5a18', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_Q6Q2NZ0DYDVFM2M05VWC49DN9M","intent":"update","table":"t2"}', '\xc9b202b548565133857eaa1eb4c533c3d639b60f562559f7c81857479c6d8bef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"751045c0b1e70ebd026d5fb9805f53669e8465468465b990cc22343b79adabe7"}', '\x4e5b9a0043a65c2a8f7775777cc00ba413e36cfd8bea8347f402dca6c1451524', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"5000"},"table":"household.budgets","valid_from":"2026-10-01"}', '\x27b8ce9518219104e26a362b10a1431843d94fda9f6690df7acd07573eefc1b4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Z4NJKKR6HKHJZSQC"}', '\xc3d3100d2333f4deee8735d857e263b597738178ea76081b1696f3b22511846c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_Q6Q2NZ0DYDVFM2M05VWC49DN9M","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x4cea3200cf48dd7639014601a145831068acfe838f5153e252951bb352840095', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.571Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x4519645ab7e07fa6b740da98e2de620ebc83869b45b8c3924d81b7e40ca60b09', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_Q6Q2NZ0DYDVFM2M05VWC49DN9M","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\xc79bfda160e5b5eef6e7bb247343e15a067374f2b334b01eadcfc5912f3c5dc8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"a97ecf01254a679ca63a7a2829cd5508b3cc0c25430882b37d60b24999a2d27f"}', '\x5634d8176c2f8bd6acffbc5adbfe1c84437a75980101e45ea2b509a0f8b2c9db', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4000"},"table":"household.budgets","valid_from":"2026-11-10"}', '\x8a9ee4c14f115f389c182df3645cc40bb2619d965665ad7acefaca62571f35cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_DD5TXK88X2F6H27P"}', '\xdd290bf6872048edb934d7eae979c71b46a14db2980a6c6aa9f7adab989d36ff', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_Q6Q2NZ0DYDVFM2M05VWC49DN9M","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x8935694e5e16d03036d90b3a66b97d91cc783b7bb7852392602eb88ee7bffb67', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.590Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x65faaa46bfce2d55d644e6c8a0e5df010f4d38ce85e501cd587e579cb681e43d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_Q6Q2NZ0DYDVFM2M05VWC49DN9M","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\xe3705693f0a5a8277a9367c9a496f6597f9748c5d511c11285df746683c2f451', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"138b85d02d187d90902af06bc0747c2c3c4e20db8b633a79933538f0fe6f1b87"}', '\x2d15db3c8314e78c81629d4b12c0bcdffca448bb33276e4fa4d34991f66070a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4500"},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xad2957d683a9a99425c5260bc7e99c5e94f8967cf5362ab71120c15b1748e8a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_EXP6W2WRJEGVW28E"}', '\xaadbb7eff345dc70e115e5521ceb3bb92db6bb200870c63ca5ba347db248a633', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_Q6Q2NZ0DYDVFM2M05VWC49DN9M","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x8935694e5e16d03036d90b3a66b97d91cc783b7bb7852392602eb88ee7bffb67', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_Q6Q2NZ0DYDVFM2M05VWC49DN9M","item":"pi_JJNMATMK6H4VACT3","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\x72cead3827fedcb5b5b0f16df20ece4f55d1e71e21cfecfc202e6bd818391344', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.622Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x3635a9309b9268e5f78fb509cee074868b1924aa152a1fd46b7a8aa2116bb865', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_854VBC43EPSAHWJXPMQ9V8Z5ZH","table":"t3"}', '\xaea638359c7158024a2593ec081652e876be7cc9fef46f9b80b08fb1dfaecabe', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH","table":"t3"}', '\xebac919bb3e880f15757f3bffd3ccf38d7c57c7bdf4793bac1f804720da9b4e1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"10"},"table":"household.rides"}', '\x679f1bb2494de733d43b0d2e83fc2e0fc3f7a6786dccd70c6a68dc520357b3f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RPAP7YSMH21KVE3B"}', '\x1a95a533a510d8a07561544b7d558626549c06d85fa632b449c1e01fff640fc5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":"21"},"table":"household.rides"}', '\xdb171c4ca4c25003f0bf53ede2a728288bfd70bd0e8efe03d1f569d27462a773', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_BXBS137QK0D9W9E3"}', '\x9f6bafac4e00fc633fecbcacc95bdf0357e873449638391d279c782053b06479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_854VBC43EPSAHWJXPMQ9V8Z5ZH","sv":1,"table":"t3"}', '\xbf7147ec9c6702bba18deaed534fe7499bb877f0e5c9d3a2118f194bab4d9195', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH","sv":1,"table":"t3"}', '\xebefec977f330862317c08b9e14804a20379b305a0f7397d3beb85cd418f1bb5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:34.637Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x5e51beff616305790924aa1f0c3bad8bee6270472fd84afbfb4b698328b1764e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_854VBC43EPSAHWJXPMQ9V8Z5ZH","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\x8388f32d8b50df3bb454afe9c9754526bee64252c999abdc20f98e9d198a3eda', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"12"},"table":"household.rides"}', '\x78d2e9e44aecdf97b45b5d9dcaacaed0ecfdf6d1d34e22443d9c7809a572570b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4Q2MK7G3G35YJXY2"}', '\x9839933db3c2d30c5068ce7c75b12bf6000d27f8344bad5cb4784b845a0fc993', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_854VBC43EPSAHWJXPMQ9V8Z5ZH","sv":1,"table":"t3"}', '\x9c136a1711233ec07b36e861f1318ad305197fa728e76687ceb651b98a07ae11', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:33.799Z","node_id":"n_T8NP991D356VQPMW482J29YT4P","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\x6ef0d78aa88968e9000cca9714fca40dceb02a4a39448e3aafcc793e3f346e87', NULL, 'tenant.genesis', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:33.799Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:34.184Z","prev_hash":"6ef0d78aa88968e9000cca9714fca40dceb02a4a39448e3aafcc793e3f346e87","seq":2,"slot":"sl_8QW83YBYM0SYENFG","type":"schema.draft_submitted","v":1}', '\x1d09e89733b86c44606c5eee35f2b32972abdb318af94cd2debab700e309e930', NULL, 'schema.draft_submitted', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:34.184Z', 2, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:34.184Z","op":2,"prev_hash":"1d09e89733b86c44606c5eee35f2b32972abdb318af94cd2debab700e309e930","seq":3,"slot":"sl_8QW83YBYM0SYENFG","type":"schema.compiled","v":1}', '\xa2428f8052f5e29079ef9768d7fd6a0e6cbd57e74ce6790730c77413f45a8e09', NULL, 'schema.compiled', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:34.184Z', 2, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:34.184Z","op":2,"prev_hash":"a2428f8052f5e29079ef9768d7fd6a0e6cbd57e74ce6790730c77413f45a8e09","seq":4,"slot":"sl_8QW83YBYM0SYENFG","type":"schema.confirmed","v":1}', '\x04de6f15f714f95578193dea989e333c4abc4861c86bc8c82892faaa53cfb539', NULL, 'schema.confirmed', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:34.184Z', 2, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:34.184Z","op":2,"prev_hash":"04de6f15f714f95578193dea989e333c4abc4861c86bc8c82892faaa53cfb539","seq":5,"slot":"sl_8QW83YBYM0SYENFG","type":"slot.policy_set","v":1}', '\x15bfeaba8328fdd7bfd5dfc181c289e0f15b558cb932ea6eded03078dff14f9d', NULL, 'slot.policy_set', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:34.184Z', 2, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:34.184Z","op":2,"prev_hash":"15bfeaba8328fdd7bfd5dfc181c289e0f15b558cb932ea6eded03078dff14f9d","seq":6,"slot":"sl_8QW83YBYM0SYENFG","type":"schema.switched","v":1}', '\x580333dc70155c3f619b4600b1c65b2b9044ec48618910ac803144a5c037fd1b', NULL, 'schema.switched', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:34.184Z', 2, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:34.250Z","prev_hash":"580333dc70155c3f619b4600b1c65b2b9044ec48618910ac803144a5c037fd1b","seq":7,"type":"principal.registered","v":1}', '\x3d30ee940e7b3a81e5c0d282d02ff31a9cc180679dffd6f5752e3dba01379f2b', NULL, 'principal.registered', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:34.250Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_ASG4Q7V5W19RP1K3PX25WPXAQY","at":"2026-12-18T12:12:34.256Z","prev_hash":"3d30ee940e7b3a81e5c0d282d02ff31a9cc180679dffd6f5752e3dba01379f2b","seq":8,"type":"principal.registered","v":1}', '\xae384552ed3e2c129e4cf75e868e748658b2ff0eb18ad305997bf9100fbf14f4', NULL, 'principal.registered', 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', '2026-12-18T12:12:34.256Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.261Z","prev_hash":"ae384552ed3e2c129e4cf75e868e748658b2ff0eb18ad305997bf9100fbf14f4","seq":9,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x45a6d5810c362d63a7673d6688179bdf9abc3072f8a8864e660999111ae94638', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.261Z', 9, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.261Z","op":9,"prev_hash":"45a6d5810c362d63a7673d6688179bdf9abc3072f8a8864e660999111ae94638","seq":10,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x05ffcf5c50a39bceac57f20c22e6c4e7fae60ba7ecc4f34cefb4e31158da18a4', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.261Z', 9, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.261Z","op":9,"prev_hash":"05ffcf5c50a39bceac57f20c22e6c4e7fae60ba7ecc4f34cefb4e31158da18a4","seq":11,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x2cfdc7c62a3fb732daadfa5c023744ba543955607b9b7b0ba179a18ccc61f98a', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.261Z', 9, 'sl_8QW83YBYM0SYENFG', 't1', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.261Z","op":9,"prev_hash":"2cfdc7c62a3fb732daadfa5c023744ba543955607b9b7b0ba179a18ccc61f98a","seq":12,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\x77270388874dcd6a0cee4093a2627d3dd7ab638aff5fda988e2276e79495aeb9', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.261Z', 9, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.293Z","prev_hash":"77270388874dcd6a0cee4093a2627d3dd7ab638aff5fda988e2276e79495aeb9","seq":13,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x94cf1a795aed583c7d24772167faa6b158c5a2a29523ef92c3fc4f9b42e3f375', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.293Z', 13, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.293Z","op":13,"prev_hash":"94cf1a795aed583c7d24772167faa6b158c5a2a29523ef92c3fc4f9b42e3f375","seq":14,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x1acaaed93f65c578ecec80c0f8e5862b990589f79523dc6e5678ec6dc8fd11ff', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.293Z', 13, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.293Z","op":13,"prev_hash":"1acaaed93f65c578ecec80c0f8e5862b990589f79523dc6e5678ec6dc8fd11ff","seq":15,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xdbd6b9bbc56669218c7653235d87643c1a68e7d68190d1922e040de9a263732d', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.293Z', 13, 'sl_8QW83YBYM0SYENFG', 't1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.293Z","op":13,"prev_hash":"dbd6b9bbc56669218c7653235d87643c1a68e7d68190d1922e040de9a263732d","seq":16,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\x989570be59c1472dffe70131a0d80b67615b48589698b926865e03a88cbeaf68', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.293Z', 13, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.310Z","prev_hash":"989570be59c1472dffe70131a0d80b67615b48589698b926865e03a88cbeaf68","seq":17,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xbfd64c725263ac5e9c570828911ab59ca510db9776bbd9e3284164d2caab2978', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.310Z', 17, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.310Z","op":17,"prev_hash":"bfd64c725263ac5e9c570828911ab59ca510db9776bbd9e3284164d2caab2978","seq":18,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x51867c21420e60141ddc0163ddeb7b2e8bcca84bd94c1d51058952110ee352eb', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.310Z', 17, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.310Z","op":17,"prev_hash":"51867c21420e60141ddc0163ddeb7b2e8bcca84bd94c1d51058952110ee352eb","seq":19,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x2c5d2a4679699de75dd99f2d2899674c9968b3bd73520eabe5c01e0aaaea4db5', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.310Z', 17, 'sl_8QW83YBYM0SYENFG', 't1', 'r_7QZMG8VXQTK51NJ97QS7S75PDT', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.310Z","op":17,"prev_hash":"2c5d2a4679699de75dd99f2d2899674c9968b3bd73520eabe5c01e0aaaea4db5","seq":20,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\x1d6868d0e1876a7a4ea0dbbfcba1f9c4390aaec02dff784a2bcde99d41824fae', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.310Z', 17, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.330Z","prev_hash":"1d6868d0e1876a7a4ea0dbbfcba1f9c4390aaec02dff784a2bcde99d41824fae","seq":21,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x2a66597da9f38acaea1ef6d5be76554e41ffda3ac95746b84771bdc8a88fd0a4', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.330Z', 21, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.330Z","op":21,"prev_hash":"2a66597da9f38acaea1ef6d5be76554e41ffda3ac95746b84771bdc8a88fd0a4","seq":22,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x88ed9d0293c758d931c9a22c88851684960e00ec0a79301fadf6c8426ed516a9', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.330Z', 21, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.330Z","op":21,"prev_hash":"88ed9d0293c758d931c9a22c88851684960e00ec0a79301fadf6c8426ed516a9","seq":23,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x6dd8d01f42403457de092e45a087901e40ea60d09b6f3ecb6936a42ebcce790b', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.330Z', 21, 'sl_8QW83YBYM0SYENFG', 't1', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.330Z","op":21,"prev_hash":"6dd8d01f42403457de092e45a087901e40ea60d09b6f3ecb6936a42ebcce790b","seq":24,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\xba4fde219750682086ec1b7fb5897a2e8cedfe2e466d596541b4476901075054', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.330Z', 21, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.353Z","prev_hash":"ba4fde219750682086ec1b7fb5897a2e8cedfe2e466d596541b4476901075054","seq":25,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x56267e067c2f10ae2ae59f00719b0544509e4eb9cee0138b1df564dc30b61cf6', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.353Z', 25, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.353Z","op":25,"prev_hash":"56267e067c2f10ae2ae59f00719b0544509e4eb9cee0138b1df564dc30b61cf6","seq":26,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x931324fccc405bffc91b9e0e670bc54b3977293b3484589588c5c92d8a01430c', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.353Z', 25, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.353Z","op":25,"prev_hash":"931324fccc405bffc91b9e0e670bc54b3977293b3484589588c5c92d8a01430c","seq":27,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xd9de59fe6eef632942ef5a63b0f97d0cf510cc27b6cd766d14dc54c14eba503d', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.353Z', 25, 'sl_8QW83YBYM0SYENFG', 't1', 'r_7QZMG8VXQTK51NJ97QS7S75PDT', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.353Z","op":25,"prev_hash":"d9de59fe6eef632942ef5a63b0f97d0cf510cc27b6cd766d14dc54c14eba503d","seq":28,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\xc2886f7c360d0d3890d4e4f4eacc79fe2110bb64a20b0ac4397bb7131a8c3451', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.353Z', 25, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.379Z","prev_hash":"c2886f7c360d0d3890d4e4f4eacc79fe2110bb64a20b0ac4397bb7131a8c3451","seq":29,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xc8b98a766482ef5a1bc3fbbf5d1759f8f9918903c7999e57c7268715473a499d', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.379Z', 29, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.379Z","op":29,"prev_hash":"c8b98a766482ef5a1bc3fbbf5d1759f8f9918903c7999e57c7268715473a499d","seq":30,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x62004801f8482767f5c833dc6f56c2f33f4c93120deb6700b35ab7fd818421a7', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.379Z', 29, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.379Z","op":29,"prev_hash":"62004801f8482767f5c833dc6f56c2f33f4c93120deb6700b35ab7fd818421a7","seq":31,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x57e086a229b4da128234a27aabe5e6f3aca1155249c628061bec59386b9b9052', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.379Z', 29, 'sl_8QW83YBYM0SYENFG', 't1', 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.379Z","op":29,"prev_hash":"57e086a229b4da128234a27aabe5e6f3aca1155249c628061bec59386b9b9052","seq":32,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\x01c8cc464852f0f6c029b82a00f6fbf259d60f9a8a690138ae45b5660febe515', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.379Z', 29, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.392Z","prev_hash":"01c8cc464852f0f6c029b82a00f6fbf259d60f9a8a690138ae45b5660febe515","seq":33,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xb6ea0d939ca6223d98907c4effa20601d321ca55ab78ef1c0fecf8ad70dad691', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.392Z', 33, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.392Z","op":33,"prev_hash":"b6ea0d939ca6223d98907c4effa20601d321ca55ab78ef1c0fecf8ad70dad691","seq":34,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\xd19981a5cdaaf671acb6afb3a3977d74074a71b572269f383131424e332d868d', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.392Z', 33, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.392Z","op":33,"prev_hash":"d19981a5cdaaf671acb6afb3a3977d74074a71b572269f383131424e332d868d","seq":35,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xd286fed8a1114462827a0df30f5d8861466ad62788acf2680bc3516f65cf2cd8', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.392Z', 33, 'sl_8QW83YBYM0SYENFG', 't1', 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.392Z","op":33,"prev_hash":"d286fed8a1114462827a0df30f5d8861466ad62788acf2680bc3516f65cf2cd8","seq":36,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\xf7d74fffaed80258441e654913fc64e7e7d41bce578f8c2cd82d38d2ab20091b', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.392Z', 33, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.410Z","prev_hash":"f7d74fffaed80258441e654913fc64e7e7d41bce578f8c2cd82d38d2ab20091b","seq":37,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xf63cfa9a0c69da44d0f799328f8042b7ead3cc1826762c110aacbb641e042591', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.410Z', 37, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.410Z","op":37,"prev_hash":"f63cfa9a0c69da44d0f799328f8042b7ead3cc1826762c110aacbb641e042591","seq":38,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\xc5d88bc1831fec59d92d51caceae6e0064443c7b8c57db727d2fff8e3ebbe463', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.410Z', 37, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.410Z","op":37,"prev_hash":"c5d88bc1831fec59d92d51caceae6e0064443c7b8c57db727d2fff8e3ebbe463","seq":39,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x4a5233c3a97f9dab36dd0d09eb448c07e9608a3c3be791363bbc797166201062', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.410Z', 37, 'sl_8QW83YBYM0SYENFG', 't1', 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.410Z","op":37,"prev_hash":"4a5233c3a97f9dab36dd0d09eb448c07e9608a3c3be791363bbc797166201062","seq":40,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\x231f9629a10787814cc041f73086c9add8e2e17cba5113484cba46954b48255f', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.410Z', 37, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.430Z","prev_hash":"231f9629a10787814cc041f73086c9add8e2e17cba5113484cba46954b48255f","seq":41,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x111f5430e3df7c12ece9b6002c2397d7ace86b5232eb9467bb8d8308e96f7431', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.430Z', 41, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.430Z","op":41,"prev_hash":"111f5430e3df7c12ece9b6002c2397d7ace86b5232eb9467bb8d8308e96f7431","seq":42,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\xa23222f897720d97c1e3ad594d22aeb3b68758425265b409bb5eb72b92fb11a0', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.430Z', 41, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.430Z","op":41,"prev_hash":"a23222f897720d97c1e3ad594d22aeb3b68758425265b409bb5eb72b92fb11a0","seq":43,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xe1b338d3828b5f35a234536172b866018d2dae91716eabe7d251051d6f99aba9', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.430Z', 41, 'sl_8QW83YBYM0SYENFG', 't1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.430Z","op":41,"prev_hash":"e1b338d3828b5f35a234536172b866018d2dae91716eabe7d251051d6f99aba9","seq":44,"slot":"sl_8QW83YBYM0SYENFG","type":"write.derived","v":1}', '\x86547fc0c0f528e3aecfc18b3c16912b7afaf3480a28351b4a2ba1846db8b6c8', NULL, 'write.derived', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.430Z', 41, 'sl_8QW83YBYM0SYENFG', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_X96EW0VRE142MPHXYHKGE61Q9J","at":"2026-12-18T12:12:34.448Z","prev_hash":"86547fc0c0f528e3aecfc18b3c16912b7afaf3480a28351b4a2ba1846db8b6c8","seq":45,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xa3584a129defe5920ff93e4fee807abc112af3a610df4fd303e2e5f98b980529', NULL, 'write.head', 'ci_X96EW0VRE142MPHXYHKGE61Q9J', '2026-12-18T12:12:34.448Z', 45, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_X96EW0VRE142MPHXYHKGE61Q9J","at":"2026-12-18T12:12:34.448Z","op":45,"prev_hash":"a3584a129defe5920ff93e4fee807abc112af3a610df4fd303e2e5f98b980529","seq":46,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x63bc1db1e92aef06f0db3c1cc58a85143c23ef43a87822bbec83512a21a9529a', NULL, 'source.recorded', 'ci_X96EW0VRE142MPHXYHKGE61Q9J', '2026-12-18T12:12:34.448Z', 45, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_X96EW0VRE142MPHXYHKGE61Q9J","at":"2026-12-18T12:12:34.448Z","op":45,"prev_hash":"63bc1db1e92aef06f0db3c1cc58a85143c23ef43a87822bbec83512a21a9529a","seq":47,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xe175ec0e6574782ba6791c1b87518a6dd168025fad02a9dbece354e1a1e7c45b', NULL, 'write.base', 'ci_X96EW0VRE142MPHXYHKGE61Q9J', '2026-12-18T12:12:34.448Z', 45, 'sl_8QW83YBYM0SYENFG', 't1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_X96EW0VRE142MPHXYHKGE61Q9J","at":"2026-12-18T12:12:34.448Z","op":45,"prev_hash":"e175ec0e6574782ba6791c1b87518a6dd168025fad02a9dbece354e1a1e7c45b","seq":48,"slot":"sl_8QW83YBYM0SYENFG","type":"item.created","v":1}', '\x512776e27076bfb699bf2fdc7dc8818669bda40335b8d76931538d45299be530', NULL, 'item.created', 'ci_X96EW0VRE142MPHXYHKGE61Q9J', '2026-12-18T12:12:34.448Z', 45, 'sl_8QW83YBYM0SYENFG', 't1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.529Z","prev_hash":"512776e27076bfb699bf2fdc7dc8818669bda40335b8d76931538d45299be530","seq":49,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xb76b7d5bce179a59522a6a08c7969f7a0e12f3782aa105c0e2b4a9adaa0f7364', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.529Z', 49, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.529Z","op":49,"prev_hash":"b76b7d5bce179a59522a6a08c7969f7a0e12f3782aa105c0e2b4a9adaa0f7364","seq":50,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\xb4589f7a9698423e24a047ee3c6a51fa0fe82f1308fb49b4fdeb0abfd3ede17b', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.529Z', 49, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.529Z","op":49,"prev_hash":"b4589f7a9698423e24a047ee3c6a51fa0fe82f1308fb49b4fdeb0abfd3ede17b","seq":51,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xe033141c39bfeacd8282d27ee9547e9c795233c073c887a0dea9130abb968195', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.529Z', 49, 'sl_8QW83YBYM0SYENFG', 't4', 'r_XP04SCENGS42AJ67XGH2MPW3C6', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.555Z","prev_hash":"e033141c39bfeacd8282d27ee9547e9c795233c073c887a0dea9130abb968195","seq":52,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xc104e082c9fdc4e8250c7227b8f2d5d73398bf9811ac58faea743f0b479e3a5c', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.555Z', 52, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.555Z","op":52,"prev_hash":"c104e082c9fdc4e8250c7227b8f2d5d73398bf9811ac58faea743f0b479e3a5c","seq":53,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\xd20dbf242d9f38b925cec4c56920479264acbb9c968bbad84a940a8aedad20cc', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.555Z', 52, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.555Z","op":52,"prev_hash":"d20dbf242d9f38b925cec4c56920479264acbb9c968bbad84a940a8aedad20cc","seq":54,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xde3c25e6dbe03058ea1865eabe878c69e446bfab73c94cc5a228d021a6d76cc3', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.555Z', 52, 'sl_8QW83YBYM0SYENFG', 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.571Z","prev_hash":"de3c25e6dbe03058ea1865eabe878c69e446bfab73c94cc5a228d021a6d76cc3","seq":55,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x479cc98730ea944e911f539f322c34618f461dcff78fe042dd21b70dc9f453f6', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.571Z', 55, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.571Z","op":55,"prev_hash":"479cc98730ea944e911f539f322c34618f461dcff78fe042dd21b70dc9f453f6","seq":56,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x82b1275e10199e42635634a6004fc13a36c2e49c22b5cd2758f5723c94b7253f', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.571Z', 55, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.571Z","op":55,"prev_hash":"82b1275e10199e42635634a6004fc13a36c2e49c22b5cd2758f5723c94b7253f","seq":57,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xac103f99fd8527b8ea5188af7177fa977a7519c3942b00530aad713a2c39760e', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.571Z', 55, 'sl_8QW83YBYM0SYENFG', 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.590Z","prev_hash":"ac103f99fd8527b8ea5188af7177fa977a7519c3942b00530aad713a2c39760e","seq":58,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x7abd7a11da2d4af392d3506657943909b973d8bc0d97b3595f4e0708ffa6bfb2', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.590Z', 58, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.590Z","op":58,"prev_hash":"7abd7a11da2d4af392d3506657943909b973d8bc0d97b3595f4e0708ffa6bfb2","seq":59,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x4b8dfe2c1f631f445263b43f0a498aae5036b20fb48aa676d6f72acba6911e29', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.590Z', 58, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.590Z","op":58,"prev_hash":"4b8dfe2c1f631f445263b43f0a498aae5036b20fb48aa676d6f72acba6911e29","seq":60,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\xbb410d3c8d793f78c305bc58db4e326fd541d2f2ebe8dec730f9ec2021c4a32e', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.590Z', 58, 'sl_8QW83YBYM0SYENFG', 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.590Z","op":58,"prev_hash":"bb410d3c8d793f78c305bc58db4e326fd541d2f2ebe8dec730f9ec2021c4a32e","seq":61,"slot":"sl_8QW83YBYM0SYENFG","type":"item.created","v":1}', '\xce5b0dc3c09f7c03d7f201130b4bdc865b46eb7850894c61ce74abe52e1c5fb4', NULL, 'item.created', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.590Z', 58, 'sl_8QW83YBYM0SYENFG', 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.622Z","prev_hash":"ce5b0dc3c09f7c03d7f201130b4bdc865b46eb7850894c61ce74abe52e1c5fb4","seq":62,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\x6445f048d871cf94ac2465d24afde8cdf8eb7024dec4774949494eb995f03ec7', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.622Z', 62, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.622Z","op":62,"prev_hash":"6445f048d871cf94ac2465d24afde8cdf8eb7024dec4774949494eb995f03ec7","seq":63,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x6fc7e7a503504b0845f1584758fa6efdd47a5ff9b5c3db1a05abfb3b9e833cff', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.622Z', 62, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.622Z","op":62,"prev_hash":"6fc7e7a503504b0845f1584758fa6efdd47a5ff9b5c3db1a05abfb3b9e833cff","seq":64,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\x3d35ee6ba6972acf6df3bda29f7a09b93a6f40201fc36b6fb77eab211f7c2b29', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.622Z', 62, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.622Z","op":62,"prev_hash":"3d35ee6ba6972acf6df3bda29f7a09b93a6f40201fc36b6fb77eab211f7c2b29","seq":65,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x6575108b4d72103a0cdb5c290bf38304da37949ea3f2abea1f210d612029e0b5', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.622Z', 62, 'sl_8QW83YBYM0SYENFG', 't3', 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.622Z","op":62,"prev_hash":"6575108b4d72103a0cdb5c290bf38304da37949ea3f2abea1f210d612029e0b5","seq":66,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x075331e3062216e52802a34aa4729ac4e30e534905091538fd01f0ff412e9545', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.622Z', 62, 'sl_8QW83YBYM0SYENFG', 't3', 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.637Z","prev_hash":"075331e3062216e52802a34aa4729ac4e30e534905091538fd01f0ff412e9545","seq":67,"slot":"sl_8QW83YBYM0SYENFG","type":"write.head","v":1}', '\xacbfbcd78fd62faab1910a6006217f721b1e2ad78371cf134b8b5ee84d654a97', NULL, 'write.head', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.637Z', 67, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.637Z","op":67,"prev_hash":"acbfbcd78fd62faab1910a6006217f721b1e2ad78371cf134b8b5ee84d654a97","seq":68,"slot":"sl_8QW83YBYM0SYENFG","type":"source.recorded","v":1}', '\xcdc1f39227be53314d3a9ea1360cb70595e0980ebc752a13553ce6fd23413129', NULL, 'source.recorded', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.637Z', 67, 'sl_8QW83YBYM0SYENFG', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_JGTMKKH8VMNT9F5P3JAKP65NBA","at":"2026-12-18T12:12:34.637Z","op":67,"prev_hash":"cdc1f39227be53314d3a9ea1360cb70595e0980ebc752a13553ce6fd23413129","seq":69,"slot":"sl_8QW83YBYM0SYENFG","type":"write.base","v":1}', '\x8e21c22aca802b0459a4b9dd38436c5a9981ee155bc56775bd1c26f4f2c48455', NULL, 'write.base', 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', '2026-12-18T12:12:34.637Z', 67, 'sl_8QW83YBYM0SYENFG', 't3', 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '7');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_QNNQ7FPA4HDM4FNTDGZ8HSFGAD');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_CZRB1C711E1M5EFY', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_K1R5DWB8C0XS05Q6', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_JVGJVJYNQADRXBCV', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_MFR19E2JDS627MF7', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_MFR19E2JDS627MF7', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_MFR19E2JDS627MF7', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_MFR19E2JDS627MF7', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_JJNMATMK6H4VACT3', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_JJNMATMK6H4VACT3', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_JJNMATMK6H4VACT3', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_JJNMATMK6H4VACT3', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_JJNMATMK6H4VACT3', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_JJNMATMK6H4VACT3', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_MFR19E2JDS627MF7', 'conflict', 'sl_8QW83YBYM0SYENFG', 't1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_JJNMATMK6H4VACT3', 'awaiting_confirmation', 'sl_8QW83YBYM0SYENFG', 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'open', NULL, 58, false);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_XP04SCENGS42AJ67XGH2MPW3C6', 't1', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_ASG4Q7V5W19RP1K3PX25WPXAQY', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_JGTMKKH8VMNT9F5P3JAKP65NBA', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_X96EW0VRE142MPHXYHKGE61Q9J', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_HHQS31VBQGTVYRD8', 1, 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', NULL, '2026-12-18T12:12:34.652Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_ZHZ8K2V174X3M1SB', 2, 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', NULL, '2026-12-18T12:12:34.665Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-18"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_JDSRJYTNZP63CW0H', 3, 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', NULL, '2026-12-18T12:12:34.674Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_GYJK8Z5Y4HA0PZ7Q', 4, 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', NULL, '2026-12-18T12:12:34.683Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_AQ7SQ7WS3WEV2GA1', 5, 'ci_JGTMKKH8VMNT9F5P3JAKP65NBA', NULL, '2026-12-18T12:12:34.692Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_7XEFZ61X15TDFBZV', 6, 'ci_X96EW0VRE142MPHXYHKGE61Q9J', NULL, '2026-12-18T12:12:34.701Z', 67, 'history', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_PTDZKKW6FMWEDTRT4YKZ22PS8C"}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_B9TH7CQ683950R2P', 7, 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', NULL, '2026-12-18T12:12:34.712Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_B83QC5VTCW9WS20X', 8, 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', NULL, '2026-12-18T12:12:34.720Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_HX72D9HN7WXHD0D2', 9, 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', NULL, '2026-12-18T12:12:34.728Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_B4NF0TZX1C3CXHJM', 10, 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', NULL, '2026-12-18T12:12:34.737Z', 67, 'query', false, false, 'sl_8QW83YBYM0SYENFG', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_A0Y43RNV93KD3WPX', 11, 'u_ASG4Q7V5W19RP1K3PX25WPXAQY', NULL, '2026-12-18T12:12:34.745Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_HHQS31VBQGTVYRD8', 0, 't1', 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HHQS31VBQGTVYRD8', 1, 't1', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HHQS31VBQGTVYRD8', 2, 't1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ZHZ8K2V174X3M1SB', 0, 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JDSRJYTNZP63CW0H', 0, 't3', 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JDSRJYTNZP63CW0H', 1, 't3', 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_GYJK8Z5Y4HA0PZ7Q', 0, 't4', 'r_XP04SCENGS42AJ67XGH2MPW3C6', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_AQ7SQ7WS3WEV2GA1', 0, 't5', 'p_CZRB1C711E1M5EFY', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_AQ7SQ7WS3WEV2GA1', 1, 't5', 'p_JVGJVJYNQADRXBCV', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_7XEFZ61X15TDFBZV', 0, 't1', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B9TH7CQ683950R2P', 0, 't1', 'r_SJ3HSN6SFFR57GC56QN0EXGDVM', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B9TH7CQ683950R2P', 1, 't1', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B9TH7CQ683950R2P', 2, 't1', 'r_RJDG7489FWE3M7XTXWH51B7R7T', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B83QC5VTCW9WS20X', 0, 't3', 'r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B83QC5VTCW9WS20X', 1, 't3', 'r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HX72D9HN7WXHD0D2', 0, 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B4NF0TZX1C3CXHJM', 0, 't2', 'e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('0d4edd8ab704d289d47446f664c01fde22276bd6d8cad4f02e5e2f4f70b28b6f', 2, '2026-12-18T12:12:34.184Z', NULL);
INSERT INTO public.request_keys VALUES ('ea77728b9605297b82d021fed2a43cda588a5a60c156cb9aac21ab54a13823c3', 9, '2026-12-18T12:12:34.261Z', NULL);
INSERT INTO public.request_keys VALUES ('4c236fea0c55ac0fed43d020a208ed9065baf2d0417407a8c2bd27f8dfda4d63', 13, '2026-12-18T12:12:34.293Z', NULL);
INSERT INTO public.request_keys VALUES ('c1b819d1fd29aa95e61ce92b148e24c44720e1ec2d5f62e90eb4886022c821ef', 17, '2026-12-18T12:12:34.310Z', NULL);
INSERT INTO public.request_keys VALUES ('1e928e5a2b96aa1b52f3903458398196b7a122c0ad8743a1879fe8504851e158', 21, '2026-12-18T12:12:34.330Z', NULL);
INSERT INTO public.request_keys VALUES ('8e861bbd25b713aca39bf1d16e400986860baf18a55a93044647f3eb96f9d514', 25, '2026-12-18T12:12:34.353Z', NULL);
INSERT INTO public.request_keys VALUES ('f5e41ce2db17edc7fe3f3845dcb9c3050942d9aa88d7dbadd61cee959f964138', 29, '2026-12-18T12:12:34.379Z', NULL);
INSERT INTO public.request_keys VALUES ('de6707460d009db9204a5e82d004c45874812ab6ad2c463a4a40846cbe596044', 33, '2026-12-18T12:12:34.392Z', NULL);
INSERT INTO public.request_keys VALUES ('82b652bebbbb6473b780b1a923aaf54bc14a1873b09afbea6e18a69e420ea506', 37, '2026-12-18T12:12:34.410Z', NULL);
INSERT INTO public.request_keys VALUES ('87fe97b62dc02f56a06f814948cb716cd91d2adc0f5b14e96b629c2d67b34e36', 41, '2026-12-18T12:12:34.430Z', NULL);
INSERT INTO public.request_keys VALUES ('fadbda4f5a4dee32dc232383880c362e8e1459961489ba277b85fb21210bb8f0', 45, '2026-12-18T12:12:34.448Z', NULL);
INSERT INTO public.request_keys VALUES ('05c6ef7f9d406d8f86f14c3b29619be9ee4f337181bdb243615bb39588b3e3e6', 49, '2026-12-18T12:12:34.529Z', NULL);
INSERT INTO public.request_keys VALUES ('751045c0b1e70ebd026d5fb9805f53669e8465468465b990cc22343b79adabe7', 52, '2026-12-18T12:12:34.555Z', NULL);
INSERT INTO public.request_keys VALUES ('a97ecf01254a679ca63a7a2829cd5508b3cc0c25430882b37d60b24999a2d27f', 55, '2026-12-18T12:12:34.571Z', NULL);
INSERT INTO public.request_keys VALUES ('138b85d02d187d90902af06bc0747c2c3c4e20db8b633a79933538f0fe6f1b87', 58, '2026-12-18T12:12:34.590Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_RJDG7489FWE3M7XTXWH51B7R7T', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_7QZMG8VXQTK51NJ97QS7S75PDT', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_SJ3HSN6SFFR57GC56QN0EXGDVM', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_XP04SCENGS42AJ67XGH2MPW3C6', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_8QW83YBYM0SYENFG', 1, 3, 'd_2415KBJPERZ6VGNG', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_8QW83YBYM0SYENFG', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_3RBCC196BZK4Y4WP', 'user_message', 'user_stated', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (14, 's_MVMFNH130FAHCQC8', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (18, 's_N8FGER62GJ1J609X', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (22, 's_X3K7QHBXBQE9HH4R', 'user_message', 'user_stated', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (26, 's_M9ZFF06AMR2TN51B', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (30, 's_6SZ4JTXDEK2GW68C', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (34, 's_7YR739Q2JG50ANB1', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (38, 's_B229ZTSW05GXP87S', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (42, 's_5N856R8M0J72S60S', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (46, 's_9YJZ44ZGNV9C24XN', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (50, 's_RQJN92AJG8R1FBJP', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (53, 's_Z4NJKKR6HKHJZSQC', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (56, 's_DD5TXK88X2F6H27P', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (59, 's_EXP6W2WRJEGVW28E', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (63, 's_RPAP7YSMH21KVE3B', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (64, 's_BXBS137QK0D9W9E3', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');
INSERT INTO public.sources VALUES (68, 's_4Q2MK7G3G35YJXY2', 'api_call', 'agent_inferred', 'sl_8QW83YBYM0SYENFG', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_PTDZKKW6FMWEDTRT4YKZ22PS8C', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_7QZMG8VXQTK51NJ97QS7S75PDT', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_SJ3HSN6SFFR57GC56QN0EXGDVM', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_RJDG7489FWE3M7XTXWH51B7R7T', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_RJDG7489FWE3M7XTXWH51B7R7T', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_RJDG7489FWE3M7XTXWH51B7R7T', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_7QZMG8VXQTK51NJ97QS7S75PDT', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7QZMG8VXQTK51NJ97QS7S75PDT', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7QZMG8VXQTK51NJ97QS7S75PDT', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7QZMG8VXQTK51NJ97QS7S75PDT', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SJ3HSN6SFFR57GC56QN0EXGDVM', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_RJDG7489FWE3M7XTXWH51B7R7T', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_RJDG7489FWE3M7XTXWH51B7R7T', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_Q6Q2NZ0DYDVFM2M05VWC49DN9M', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_854VBC43EPSAHWJXPMQ9V8Z5ZH', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_NJ4SQMTVHZ3BRPRA5B7NDNQ0PH', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_854VBC43EPSAHWJXPMQ9V8Z5ZH', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_XP04SCENGS42AJ67XGH2MPW3C6', false, 'half of lunch', 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_XP04SCENGS42AJ67XGH2MPW3C6', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_XP04SCENGS42AJ67XGH2MPW3C6', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_PTDZKKW6FMWEDTRT4YKZ22PS8C');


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

\unrestrict fnsdtptSLlagaiMhef8ZCZlXEtjeguTm54gTuNnB6REMQZSXDkUOC5dBfHhtRlW

