--
-- PostgreSQL database dump
--

\restrict PtNkjS0C3RnXle8tOTujo1fLdGEugmI3xTaQNq7fpAoIA25Hy6hshoGD1j4Vd0w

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

INSERT INTO public.base_sources VALUES (11, 'r_WWCQHV6C023GPTDZ7D0359MXHY', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_WWCQHV6C023GPTDZ7D0359MXHY', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_WWCQHV6C023GPTDZ7D0359MXHY', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_C175GQSQGD02AVMSQDY2FY64KX', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_C175GQSQGD02AVMSQDY2FY64KX', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_C175GQSQGD02AVMSQDY2FY64KX', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_WWCQHV6C023GPTDZ7D0359MXHY', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_C175GQSQGD02AVMSQDY2FY64KX', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_DERE49JWMVJ213EAYDD37QNTMZ', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_DERE49JWMVJ213EAYDD37QNTMZ', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_DERE49JWMVJ213EAYDD37QNTMZ', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_DERE49JWMVJ213EAYDD37QNTMZ', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_DERE49JWMVJ213EAYDD37QNTMZ', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_4SZ28WYCF498MKXA4ZG3W027Z5', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_4SZ28WYCF498MKXA4ZG3W027Z5', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_DZV9P37N1J49FAJY', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_DZV9P37N1J49FAJY', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_DZV9P37N1J49FAJY', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_DZV9P37N1J49FAJY', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_DZV9P37N1J49FAJY', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_NF3GJVMJ7Y3HCD9N', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_FM4VW2KZJD2FWRF1', '2026-11-02', 86, 2, 41);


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

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_FM4VW2KZJD2FWRF1', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_FM4VW2KZJD2FWRF1', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_S0GV1H8GKEX00VMX', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_FM4VW2KZJD2FWRF1', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_S0GV1H8GKEX00VMX', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_NF3GJVMJ7Y3HCD9N', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_NF3GJVMJ7Y3HCD9N', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_NF3GJVMJ7Y3HCD9N', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_FM4VW2KZJD2FWRF1', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'disputed', 'pi_ZJQ6G81DG4X6XTFW', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'awaiting', 'pi_K0HVV9ENAD7S5D42', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'ver', 41, 0, 'rd_A952XNDAM86YMW5T');
INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'r_DERE49JWMVJ213EAYDD37QNTMZ', 'ver', 37, 0, 'rd_A952XNDAM86YMW5T');
INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'r_WWCQHV6C023GPTDZ7D0359MXHY', 'ver', 21, 0, 'rd_A952XNDAM86YMW5T');
INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'ver', 55, 0, 'rd_H8FPST17NKCVQNZX');
INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'ver', 62, 0, 'rd_Y7KCQYTZF6498RV3');
INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'ver', 67, 0, 'rd_Y7KCQYTZF6498RV3');
INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'r_4SZ28WYCF498MKXA4ZG3W027Z5', 'ver', 49, 0, 'rd_5PYAASK85YYDYMQW');
INSERT INTO public.last_read VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '', 'sl_DZV9P37N1J49FAJY', 'sv', 1, 0, 'rd_DG8F94174EJ58S5A');
INSERT INTO public.last_read VALUES ('ci_Y7VXEFBMKFEYZ006DWKP2P66H0', '', 'sl_DZV9P37N1J49FAJY', 'sv', 1, 0, 'rd_SR5K6245AXA0DBCQ');
INSERT INTO public.last_read VALUES ('ci_Y7VXEFBMKFEYZ006DWKP2P66H0', '', 'r_WWCQHV6C023GPTDZ7D0359MXHY', 'ver', 21, 0, 'rd_SR5K6245AXA0DBCQ');
INSERT INTO public.last_read VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', '', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'ver', 41, 0, 'rd_T3PZRGVXNMGXD4SN');
INSERT INTO public.last_read VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', '', 'r_DERE49JWMVJ213EAYDD37QNTMZ', 'ver', 37, 0, 'rd_T3PZRGVXNMGXD4SN');
INSERT INTO public.last_read VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', '', 'r_WWCQHV6C023GPTDZ7D0359MXHY', 'ver', 21, 0, 'rd_T3PZRGVXNMGXD4SN');
INSERT INTO public.last_read VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', '', 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'ver', 62, 0, 'rd_6VGDWHCYDKN0C69F');
INSERT INTO public.last_read VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', '', 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'ver', 67, 0, 'rd_6VGDWHCYDKN0C69F');
INSERT INTO public.last_read VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', '', 'sl_DZV9P37N1J49FAJY', 'sv', 1, 0, 'rd_F1BCTBENDGWBGH7N');
INSERT INTO public.last_read VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', '', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'ver', 55, 0, 'rd_F1BCTBENDGWBGH7N');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":7,"tenant_id":"tn_67S429Y56AFNRVDQNEP4JK7ZAY"}', '\xed15c4c03f78451a74de7ffc8351c829cbd8d1f0b43b77ae9e3aaea88e7c1f30', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_K20YT76DV42GJCP2J11RXGBGV2"}', '\xb7a264f1f8395d63a487bf49e6b35445d33f5dd0e23e17cd5362d3c2de5cba86', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-18T12:12:35.008Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x71c83b9bf7b55a9403b5e28012cff59abf9c3533f79371488c45f402d49595ac', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"16df084ce4e4939bd2ebd6ae5f18d9490f4fe70683a047ebb5d6e58b39f42cae"}', '\x314cf45ab295660c008cf995e30dc47c91eb602407337ccaef8193e705d9e4a0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_Y3FB1G58BDQ1XHR3"}', '\x5e7a5c5e5db600ad0f7954085de9966e0133a9a4db4e2a973884f989dc2888d0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_DZV9P37N1J49FAJY","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\xc83ec7bb743fd2476456e78df42cbbe55643c71ee24ddb6b15ea52758ef0e575', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_Y3FB1G58BDQ1XHR3","outcome":"applied","target_version":1}', '\x700fe8288339cb9112f5c19bf29dd7969b1e08d1df8e45633ffb7cc01deea9c3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_Y3FB1G58BDQ1XHR3","target_version":1}', '\x0e1fa38208e14739dad46d235780b782d726043d653a318864c6c4cc79f624c4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_Y3FB1G58BDQ1XHR3","rebuilt_tables":[],"to_version":1}', '\x667aa4b75115209fa50ac3b10e494ddd88d886bc6a7acafd0160c6ba632b1600', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-18T12:12:35.088Z","ruleset_version":1}', '\xc8411ac7f7b67d9e17bda0755e6b37da44ac659058535741edf3deee1c24c809', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\xe4b72ffd5feffb61827dc7f8fad652dc9df29cc78a50b81d414d2523ca5d2194', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-18T12:12:35.098Z","ruleset_version":1}', '\xba02dec7cb089def3ede0990cfcfada971dd19930c5ea1f426cfc8c7f460ea6f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_Y7VXEFBMKFEYZ006DWKP2P66H0","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x3a93226a00f445ec9706a70dc6b64a8ea0c9ea2ed87ff9d02237a9441e389e5d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.102Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xa54faa5e3a52d9a1bdbe86b8b15e1d40cbd730c4a0d286c4fbe009ba83af33c2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_WWCQHV6C023GPTDZ7D0359MXHY","table":"t1"}', '\x328d601cbc9b3a348ec963738f6480c29f805f30eeeb1d2b46ddb8323350deb1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"221ad25f82cc4cce51694232ad3391ab9104589a0d95605c218f2c398df8cc0c"}', '\xf4cb253074dcc573991ebc90094d74a11a2351d6733c2254311fc57eaf5f50a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_TSFTA79EJEZPQKKH"}', '\xf92f4efcb91fdebcb753bbd945df28b0a7fbe2f69bc1b2468df689a569b5a273', NULL, NULL, NULL, NULL);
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
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_WWCQHV6C023GPTDZ7D0359MXHY","sv":1,"table":"t1"}', '\x89ce3dbc70486706ed93cf24d125bf312da5f5c4c298b7815314570ce8908b1d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_FM4VW2KZJD2FWRF1","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x892015534cfdbd36b6b262c637758f7a1cfc45fe3d501647104a54eec5a342c4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.119Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x33662f390976f2020c1918f1ce9264b4562b35173ae24848a63eb3c28d613c6e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","table":"t1"}', '\xb84d74861bfe2503a9cca1fe4d8d5bb4235e56b2d6243c5ac75d5fe4880dbc1b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"5f9c5abd9f5dfd0c617123a0dc590d9b3a67774b76faaf13e2f6d3839768b4fe"}', '\x88a760a684109ffd0c49c97e73838b6f21fe9184d957b1b4a856cbb3bf86b3dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":"30","date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xe4116e23f72496002d2300f41dfdee5275bf900c83f75a551ee01b86c9c1e31b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_QK1VTG8W0GXQAYRH"}', '\x3def62d2684d56b3deba15fee28315811e2c50c16acdeb82650289c2d78d9c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","sv":1,"table":"t1"}', '\x865ccd965d2a586839a3fabf7c6be927ca574a964cfd2a1e3fd0cf8c6cd8d437', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_FM4VW2KZJD2FWRF1","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x440d246a6df1711e895035ce921f6dabbf7ee6dbefa8a53d6941236e95cc3e77', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.131Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xaec86b872c2568ca92de2240f522047e89e763d25ce91bc3e10bb4ef83332874', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_C175GQSQGD02AVMSQDY2FY64KX","table":"t1"}', '\x6293e8e3c4d4185017a1221814936669805a781319246471e1890b1a989c0e0d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"f0668262e1b242f32c99ce47a2acb8202f104c58b37b86e3b74f3ec954b9e189"}', '\x6d081b08b80589bf49cdc896a2b82a8761ce3a1759fd95dac9905f1e74f7892f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":"18","date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x0e55fc88b3910ba8a49656dea290a3a318cd78900d13f5a16318006749c04b26', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0HZ31SS2CM33S7HF"}', '\x9e6ad0f18eea078046071ccc70117bb4ec9c51c7e0d82bd50dacc54f3e10ffad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_C175GQSQGD02AVMSQDY2FY64KX","sv":1,"table":"t1"}', '\x2428ac9df907f09fe4e2db6b0559430db797e883233807b2539754fd5f13a32f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_S0GV1H8GKEX00VMX","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x380d2f51145a9cf56f7b6d5a64eba164ebb8d08b0f6287926a990171fae21011', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.148Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xd74ca2922ac20e76222eed5cc7e24b1b8d534f6667809516fb9cfd25a63370a8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_WWCQHV6C023GPTDZ7D0359MXHY","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\x35e5d62373a4646e15363140893e6d121c8610ff95e4853ac5a761952ce6c90e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"6fc2caa3dc20149622d55812f86ed8eb17e9ce252c213a91f0f21baf72407010"}', '\x11d1c409425dbbebbe4065189f12d357cebdbd10a8d5c39534de4210b6785bb6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_AHEN2NP8GQH9RV3V"}', '\x236551404e6636fc33f00a67899a9229418f3e72821f5f75f1efdbabf376edb6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_WWCQHV6C023GPTDZ7D0359MXHY","sv":1,"table":"t1"}', '\x649a744b1da64bf5e42ae0d36efec6b1afc6a59268c6814c2c2f36548e07f2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_FM4VW2KZJD2FWRF1","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x97489fb85d31852c7561f1216a1f59f9c0eb3bd54d4102ef5d6ddc2b2c9abaf4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.165Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x33e6f3c57cd86f174c7f22816eafe4f3a12e7f0ec3961da6d3afea52cc10261f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_C175GQSQGD02AVMSQDY2FY64KX","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\x7e6e3fe7c718f5b1b14d2c03a5b273cc85d5c380467d2d4357b4f3fee37ebc24', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"ff024b767365e56dead9fff2767d14e7c799583776c487b71933c019a7d10f99"}', '\xa73a3d909e1f28c51ca51e293ec5e2ebe4198a4e5d343132bdf06eca2470ec23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_C175GQSQGD02AVMSQDY2FY64KX","table":"household.expenses","ver":"v17.0"}', '\xa78a7304d7207be1abdbd690f713d0235e3db1898920234e875f7396b84d419c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_AVTK0DE380Y2XQ6H"}', '\xf8dd8cb9a0ea7c162468b4512b31332b14c8ee227d101ac8e50ab204699b5110', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_C175GQSQGD02AVMSQDY2FY64KX","sv":1,"table":"t1"}', '\xc12f4b33bb8eac0ce7d1da516edf703d52100ad744e86f9715e42f246cbefcc6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_S0GV1H8GKEX00VMX","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xe62111cf6097af1546802d6bb2ee0385f2699f6311ca2e1718b6aa5153942178', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.195Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xff6717e8c2ea0b42394ad00ec10c762ceb21c1e25b39edc56b2ef739d109dc8f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_DERE49JWMVJ213EAYDD37QNTMZ","table":"t1"}', '\x7e5c7ea66fa0cae3b84694ffe29a4e6f05b8088525c943d1924c59ff3f3c7642', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"3900f700875fe12931115000895bbe5a34482d9772668bdf1c5c30e4f3cb9cd9"}', '\xcc094a0a79f9242bad0d1991a5a02ec38abeb3ce19b8038739f58f57289c2c18', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":"9","date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x009ccdda3b9466c35783de235fa438df7d5c6832043c7a5279f8ca7acca1aa9e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_DKJ3XF0T10DJ8CA3"}', '\x42557e077d7b4d3679e5e3d1776138e1501e9b8ec59bf19a02b01ce2abe4d8c9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_DERE49JWMVJ213EAYDD37QNTMZ","sv":1,"table":"t1"}', '\x19244aa3f68a79c04d56b9865d43c35fc378cb576cf6c6ec2d2520b4e2589700', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_NF3GJVMJ7Y3HCD9N","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x82ad4d12900d3fded2ec2c684891fc707aac0e22ebf183f24381c8f3f00c6601', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.212Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x711ac085faf6f93635dd40f73c35528af994a69d5127a3c444508c46c5793692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_DERE49JWMVJ213EAYDD37QNTMZ","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\x6b90627b851c21272caa908bfa24eed995006dd288cff398950444889a58c528', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"565dfde4be296cbfabc6abb8e60cf136de4530ef64a7095d05a207032b6f88d0"}', '\xa6178f62b3c1b0648564f38aa6ed8eb9f474dc13f946a6827a787c10fc24cb9f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_DERE49JWMVJ213EAYDD37QNTMZ","table":"household.expenses","ver":"v29.0"}', '\x3fc7a3e944f36ca17c4c88b70032bea88fba638a253ce307df341bf9e4f1a081', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_XRMZQ1TXR41ESQA8"}', '\xcad45dd0ad9b193b649e2a167680b3ec4e25026024ffe15d840129d3843c7a24', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_DERE49JWMVJ213EAYDD37QNTMZ","sv":1,"table":"t1"}', '\xca9b590485a8c8f46b9a49e4ba2038f0b973473e91cdd7d3dd279596ab79662d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_NF3GJVMJ7Y3HCD9N","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x90cbd70b0b76261a172673f5c717b98d63ac696f211231f1f6e4e0c3df2748ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.233Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x87ad37d9ab1e21ff6d166762d83cdad8a761dbef8533ca2494641e710bd660a1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_DERE49JWMVJ213EAYDD37QNTMZ","table":"t1"}', '\x57e5010e0ad0eb0b16ccccd6a5c7d0c0c639a3317a5060bf8aa866c503241704', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"5ce24548502ffc2d9acb45c7d9ef87805cac5ac2f1acd686af295294596f3be3"}', '\xd4f9fc3523f3ca04261a224142ec1e55dcf5956bd6f77ec4efe50aed3fee1984', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_DERE49JWMVJ213EAYDD37QNTMZ","table":"household.expenses"}', '\x8becf259ee2b3e0c2f8bac3873544e545efe1d9f7c0542a37b8d1d608933f86d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Z3AGGAPH87VMSCRA"}', '\xa5126bb9345ec9c696abfae42325dea34638d492d77fb2c5ee9d797ae3b884e1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_DERE49JWMVJ213EAYDD37QNTMZ","sv":1,"table":"t1"}', '\xca9b590485a8c8f46b9a49e4ba2038f0b973473e91cdd7d3dd279596ab79662d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_NF3GJVMJ7Y3HCD9N","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xfbca84cc8be94324863044097493a0e52523a6e47cf3de88ab242920c2cf9f80', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.249Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xb037ad88620679fa75d880f50d0d9d5496fbea978357f2d3bec08ffa4cd7a878', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\xefc80abf6730f4c11941ba2648eeb793808fda6f4b5638878fff7cd6e37f01f3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"dc41dee797ed5e7a08638c9cd1234c7b5b4788cd318241061ae45b3d2f7a34a7"}', '\x33f7788f172fae7f33e4c0b1e9dd424026d7cdb1aca50be94d956a7f77b05ef4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","set":{"amount":"32"},"table":"household.expenses","ver":"v13.0"}', '\x523201ddcac51cf42ea41e59fbc73e9b6369ef8d571ff01f3335302fcb57bfd4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Y5ENSAKSAZR207YG"}', '\x9fb12e679faf46de00f0b72e940065f673b1db683c5b1e28baeabbe5044b6beb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","sv":1,"table":"t1"}', '\xef900a7a8df2a396c543872108c0ce86c62726cf9a5e22f6cb1be77495bb410a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_FM4VW2KZJD2FWRF1","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x91239c067ecad7256c52a445a5ecd42ff07f39cbf1c607a87d7cb11f45e26388', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.272Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xf6088c2a5bfdeb2f0115348a9c4dcd9bab795baf84f5e2106ba58304e5bf2756', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\xaa405305d14765a9b4b975df5efd9432d29b36666f3c94a535a238c6e9c4e518', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"ae6bebe1390c1080706b1d14b9c34e5d781625f95d4d3e85dbecde5f7c66f793"}', '\x2729c14d0933ff606917ce4be444f52265f3d90a7f45f0678ee06112f3d1f003', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","set":{"amount":"35"},"table":"household.expenses","ver":"v13.0"}', '\x18513ee36feaad071f5c73c11ccb046bc05c805441c233ab57727716a8eab7fc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4S1K3DH56HBXB3GZ"}', '\xbab7eea2f710b5d6e959b6437364a88fd66f1e6bc773ddef3f32529c45a6fdc6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","sv":1,"table":"t1"}', '\xef900a7a8df2a396c543872108c0ce86c62726cf9a5e22f6cb1be77495bb410a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_ZJQ6G81DG4X6XTFW","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_3Z97V16CT3Y4E3NAW3BGK1V6R7","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x492fbc3cda863e7e6b9c69e1d536ea6b60f22f7fd7a477fc9550c526d1ba5c27', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.290Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x424a3bcf454e90cc7a993562ada4d90cd3de2b2ad6b44e1a0405a1427cde5590', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_WWCQHV6C023GPTDZ7D0359MXHY","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\x24d47d3cf7807e935c8ca807656e8c8fd9feb8af9ee839b18d2bee447db817bb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_WWCQHV6C023GPTDZ7D0359MXHY"', '\x167627935427b1396bc38af6c3f2594466fadf8eb582fe57d46f2978a5f1368d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_4SZ28WYCF498MKXA4ZG3W027Z5","table":"t4"}', '\x1f2b57a4e1438e243d542467c61503eea5e11e7b5bfb28aee88196536df9acc3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"44890c9b5d3764fbfd45da7b1fec2d4c91983e8d12b81c45cbfceb7af8ce9ab1"}', '\xc26b9eb3d1ea567fd30c85d02820cfa980f331536017080d2a6652e7f49a5182', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_WWCQHV6C023GPTDZ7D0359MXHY","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_WWCQHV6C023GPTDZ7D0359MXHY","note":"half of lunch"},"table":"household.refunds"}', '\xef5f6655715c80e7346640615df9413a09e568f81bbddd0201d734c16b67c1ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Y804V25KD7XDCPX5"}', '\x0e9f9aa8ad967667582149d7cc4dde1f92ee2f15931835f44c87ffde8101259d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_WWCQHV6C023GPTDZ7D0359MXHY"}', '\xe54e909717e5509ac442be7fc6e5527162ad5c83d4ed40138b7e70d88b44bc1f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_4SZ28WYCF498MKXA4ZG3W027Z5","sv":1,"table":"t4"}', '\x712b2ac4ab483ddd987d9023293438f3bbe828f8607b697ba5109f6030dd16cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.316Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x0082a83798dd17fef3a4afbd2bcd3eb8af325a7fb74b68e9ae6b94c086dfb4d3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_JDXJA8E87BHPQ3YKSKWNXYGKG4","intent":"update","table":"t2"}', '\x9c8ba85ebddc27aec26c27df8d7dd29efa540d023cc986154a423b939a9ae3d8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"6e797ebd3bd9df4832411b725ae347c7f9ca795e4c3e0bf5293b904cf4f7ff7b"}', '\x96a9008844dab9ae70436a49a1a7094548ae1e1d83e12a17e21acea8093fc7b4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"5000"},"table":"household.budgets","valid_from":"2026-10-01"}', '\x27b8ce9518219104e26a362b10a1431843d94fda9f6690df7acd07573eefc1b4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M3H49QRB7N5P8ABJ"}', '\x883218c53ec3a875ef84f7772b7c0b9053d838c91fb943c6d191ea5901ec7897', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_JDXJA8E87BHPQ3YKSKWNXYGKG4","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x7a7045eae0489b1c183359c4a8922be662d2ce41824e9c829b167333108bb503', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.330Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\xec08fb359195668d5f781436f4e5332d856115cbc80bb08ba16d07eacc0e6429', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_JDXJA8E87BHPQ3YKSKWNXYGKG4","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\x0ffec84d332325192baa9e2c761c37792e17ba8cf2a609666aeafb6ec7ad5fdb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"6b694c89adacf484f30ee5f1fe372e9ea8d8446d50c2aee3aebeb72d00d9e02f"}', '\x73abd03a3088acc7b8008d2cae48dd9e305dc0fc9d470e46495355e874901c19', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4000"},"table":"household.budgets","valid_from":"2026-11-10"}', '\x8a9ee4c14f115f389c182df3645cc40bb2619d965665ad7acefaca62571f35cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_JPRA61RH5DVWWA6W"}', '\x189bfc981c5ea7f62022c8ce8da656cbb7eae625748e8f1684629259778e19e6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_JDXJA8E87BHPQ3YKSKWNXYGKG4","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x31df89e7e7e8851536df5f381564e71d4a5e4be36a6ea1597f0f5741c35ed37a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.352Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x5f43c638086799ddb2ad95ac6848e23a9204c5f116f3e8b5e6aa86e0e8c55559', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_JDXJA8E87BHPQ3YKSKWNXYGKG4","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\x46cf6f9bcecd71e6141072c946bd5c7bdb207717713fdf913e32864e527f8697', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"2ab7018617de3cb143ee6b57806751c518a8668c8bdf93566f9608c439efe23b"}', '\x20133aa1219bd5fc4b10c80f7203de10d2dd905624e47236741687097b7ffe2a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":"4500"},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xad2957d683a9a99425c5260bc7e99c5e94f8967cf5362ab71120c15b1748e8a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RVB7W04Z7M9MJP1S"}', '\xc15dac6ed4d4b5a71dd822021f391a6b9d96be632cd5a21348efbdcbdda847ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_JDXJA8E87BHPQ3YKSKWNXYGKG4","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x31df89e7e7e8851536df5f381564e71d4a5e4be36a6ea1597f0f5741c35ed37a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_JDXJA8E87BHPQ3YKSKWNXYGKG4","item":"pi_K0HVV9ENAD7S5D42","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\x876e5e6b26d5997c9a7a6a5cb0c09fb86afa92a6fe425a9348ad68f0898f7de6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.373Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x7b6769eaa13ff27b6e6b575e3e8ce43048b8a9b82fd3c1efc6be69b080f701b5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_VVAGP8AVMSC8R6PN7YS4QAY7YQ","table":"t3"}', '\x50ef3825c9e3c3020a12ed1fc2ef175d4192b685be58f8283e0a9d79afe06c3d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_FXEWFPRX6BSWFX4CFQ6SC6BNFH","table":"t3"}', '\x0d1a3fa6557b00bc4bb7409551d24df83d8c79dd7be23bd69b3c09fce63db3fc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"10"},"table":"household.rides"}', '\x679f1bb2494de733d43b0d2e83fc2e0fc3f7a6786dccd70c6a68dc520357b3f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_T034VJX7P7J2QQWW"}', '\x98c5a74bc5b40178ec6d7d9f2c6134b15f6a535496a6ccd7d4282726ad8b1f75', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":"21"},"table":"household.rides"}', '\xdb171c4ca4c25003f0bf53ede2a728288bfd70bd0e8efe03d1f569d27462a773', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_CAWZ06BMZ4AFVY1N"}', '\xcdf1a3aebe005b34fb2fe54356e7a6cfaded112d74a204ebd00cee109c20effa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_VVAGP8AVMSC8R6PN7YS4QAY7YQ","sv":1,"table":"t3"}', '\xabede876f3fe2de68a315011f6226a083719547448a3bada2524560775129fe4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_FXEWFPRX6BSWFX4CFQ6SC6BNFH","sv":1,"table":"t3"}', '\xa947b6f893af03ea0fd2a1828c2740c578b8fdf362c8fe95eeba7fe652ac2c7f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-18T12:12:35.388Z","policy_version":1,"ruleset_version":1,"today":"2026-12-18"}', '\x0250405f2b5eeec4dc44ef81e9132ea3a154b5f3ead003b0ebe90d2d09d72c1f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_VVAGP8AVMSC8R6PN7YS4QAY7YQ","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\x0db3be67ff0c43a482ebd635288d7c30259b7a3345848c4887a3d6e62daad15c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":"12"},"table":"household.rides"}', '\x78d2e9e44aecdf97b45b5d9dcaacaed0ecfdf6d1d34e22443d9c7809a572570b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_QH2KC2DCW1S2AM0P"}', '\x2f9cebbf75eda98c2e330c9e065d515f077211e1616e9debfb37754faed2d08f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_VVAGP8AVMSC8R6PN7YS4QAY7YQ","sv":1,"table":"t3"}', '\xe0df1cfa7d0010cb73e96b771f2f7dfb7f4ca72927a143952a6f9926a2ecfb47', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:34.760Z","node_id":"n_YWKCNAZEXEPED5TRVTB8DV9H3W","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\x184d1d297c5b004d3c829220c9e92691b425281f497bddbec9b5e5443eef250b', NULL, 'tenant.genesis', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:34.760Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:35.008Z","prev_hash":"184d1d297c5b004d3c829220c9e92691b425281f497bddbec9b5e5443eef250b","seq":2,"slot":"sl_DZV9P37N1J49FAJY","type":"schema.draft_submitted","v":1}', '\x08843f5f683c8125e7e549787e6e436dddd4fedfaef53a9bdedd069f0124f300', NULL, 'schema.draft_submitted', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:35.008Z', 2, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:35.008Z","op":2,"prev_hash":"08843f5f683c8125e7e549787e6e436dddd4fedfaef53a9bdedd069f0124f300","seq":3,"slot":"sl_DZV9P37N1J49FAJY","type":"schema.compiled","v":1}', '\xb631792ca1d209fcdf5e710f9c556c4602fdb91a5ac77b0eae0252a8c0ceac88', NULL, 'schema.compiled', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:35.008Z', 2, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:35.008Z","op":2,"prev_hash":"b631792ca1d209fcdf5e710f9c556c4602fdb91a5ac77b0eae0252a8c0ceac88","seq":4,"slot":"sl_DZV9P37N1J49FAJY","type":"schema.confirmed","v":1}', '\xb747b774bd465e1d3c34195966b843d899f9c3cb7719ca99a0ba07843e196070', NULL, 'schema.confirmed', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:35.008Z', 2, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:35.008Z","op":2,"prev_hash":"b747b774bd465e1d3c34195966b843d899f9c3cb7719ca99a0ba07843e196070","seq":5,"slot":"sl_DZV9P37N1J49FAJY","type":"slot.policy_set","v":1}', '\x14de24ee4ba9419ea7f9a3105444acc84d3bcba752082e13c9f1a56450277452', NULL, 'slot.policy_set', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:35.008Z', 2, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:35.008Z","op":2,"prev_hash":"14de24ee4ba9419ea7f9a3105444acc84d3bcba752082e13c9f1a56450277452","seq":6,"slot":"sl_DZV9P37N1J49FAJY","type":"schema.switched","v":1}', '\xd3e57dad9cdb215152b1b9d108e34514d77220b3c12d5436ccede01127af3dd4', NULL, 'schema.switched', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:35.008Z', 2, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:35.088Z","prev_hash":"d3e57dad9cdb215152b1b9d108e34514d77220b3c12d5436ccede01127af3dd4","seq":7,"type":"principal.registered","v":1}', '\x31c7ab546db6df71ec16f5833f45dc70dc023f33ef3ae9fed3be50e42570a8f6', NULL, 'principal.registered', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:35.088Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_K20YT76DV42GJCP2J11RXGBGV2","at":"2026-12-18T12:12:35.098Z","prev_hash":"31c7ab546db6df71ec16f5833f45dc70dc023f33ef3ae9fed3be50e42570a8f6","seq":8,"type":"principal.registered","v":1}', '\x55eecf13eb8aff4ab0c5d1a9dfc77065027361626371155d9ce4dfcfb565a02f', NULL, 'principal.registered', 'u_K20YT76DV42GJCP2J11RXGBGV2', '2026-12-18T12:12:35.098Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.102Z","prev_hash":"55eecf13eb8aff4ab0c5d1a9dfc77065027361626371155d9ce4dfcfb565a02f","seq":9,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x01c3229abaf53b6da8555955169a63b5883ed72c63ee97e23dc7334384bd7740', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.102Z', 9, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.102Z","op":9,"prev_hash":"01c3229abaf53b6da8555955169a63b5883ed72c63ee97e23dc7334384bd7740","seq":10,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x7571aaf1dbdc1c18fcf42f5bd4f3778bc84525a9b59883e4f301ccf1ca265bd2', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.102Z', 9, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.102Z","op":9,"prev_hash":"7571aaf1dbdc1c18fcf42f5bd4f3778bc84525a9b59883e4f301ccf1ca265bd2","seq":11,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x4e0eef226a53109fc8cd1c6dfba597733f26d9b6e1235b66c216d4513ee0b4d4', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.102Z', 9, 'sl_DZV9P37N1J49FAJY', 't1', 'r_WWCQHV6C023GPTDZ7D0359MXHY', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.102Z","op":9,"prev_hash":"4e0eef226a53109fc8cd1c6dfba597733f26d9b6e1235b66c216d4513ee0b4d4","seq":12,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\xd88bf736dff6e536c8632073afaa63f77ca76cecb7ee43ec234b46742e06a99a', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.102Z', 9, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.119Z","prev_hash":"d88bf736dff6e536c8632073afaa63f77ca76cecb7ee43ec234b46742e06a99a","seq":13,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\xffbd9873ad790bff3f0718e55e87dcd535e7b5dc6a3eb5f4621d09c8c3294600', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.119Z', 13, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.119Z","op":13,"prev_hash":"ffbd9873ad790bff3f0718e55e87dcd535e7b5dc6a3eb5f4621d09c8c3294600","seq":14,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x9810ae3bad6e3640fb0f45f9f0a064ac6a9ccede264c30a44eb82a31bddf9d64', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.119Z', 13, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.119Z","op":13,"prev_hash":"9810ae3bad6e3640fb0f45f9f0a064ac6a9ccede264c30a44eb82a31bddf9d64","seq":15,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x329f347ab93255eabd3cc10d07681503108c175db65fad7a1f6d1d55ff9782db', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.119Z', 13, 'sl_DZV9P37N1J49FAJY', 't1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.119Z","op":13,"prev_hash":"329f347ab93255eabd3cc10d07681503108c175db65fad7a1f6d1d55ff9782db","seq":16,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x50372de904b48ab47f41ee6ec29881ffa3273d989187d69b4169e30785dc0ce2', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.119Z', 13, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.131Z","prev_hash":"50372de904b48ab47f41ee6ec29881ffa3273d989187d69b4169e30785dc0ce2","seq":17,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x363612be65e3d4e104232eb680cd8552fbc9a01950b1efb9404598d9961e197a', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.131Z', 17, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.131Z","op":17,"prev_hash":"363612be65e3d4e104232eb680cd8552fbc9a01950b1efb9404598d9961e197a","seq":18,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x15a8c8ec88d5e1509bd65249b77676b36c7a6d10876f5738c73c0b053c812f87', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.131Z', 17, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.131Z","op":17,"prev_hash":"15a8c8ec88d5e1509bd65249b77676b36c7a6d10876f5738c73c0b053c812f87","seq":19,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\xf516a029b4612fbf6ec1a50162dac4f99a41ce7f17aaffc66c2912e573a61b27', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.131Z', 17, 'sl_DZV9P37N1J49FAJY', 't1', 'r_C175GQSQGD02AVMSQDY2FY64KX', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.131Z","op":17,"prev_hash":"f516a029b4612fbf6ec1a50162dac4f99a41ce7f17aaffc66c2912e573a61b27","seq":20,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x4bdaf344ceefb7b75272ca8c5e83a3f10f08da9469006643340d1ffe622e51e8', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.131Z', 17, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.148Z","prev_hash":"4bdaf344ceefb7b75272ca8c5e83a3f10f08da9469006643340d1ffe622e51e8","seq":21,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x40b8479cc58266eb4024b83023f24988111e9c3836b8c5abad3eb9fa28272339', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.148Z', 21, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.148Z","op":21,"prev_hash":"40b8479cc58266eb4024b83023f24988111e9c3836b8c5abad3eb9fa28272339","seq":22,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\xd8ad113c93dbd2310fdf945970ba41d8e8e4343cedc5e14669bd9e13b552a327', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.148Z', 21, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.148Z","op":21,"prev_hash":"d8ad113c93dbd2310fdf945970ba41d8e8e4343cedc5e14669bd9e13b552a327","seq":23,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x789ec618970533f6bff52c642f7a874a3c9eafec10b517ecbc93b75d89dc97da', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.148Z', 21, 'sl_DZV9P37N1J49FAJY', 't1', 'r_WWCQHV6C023GPTDZ7D0359MXHY', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.148Z","op":21,"prev_hash":"789ec618970533f6bff52c642f7a874a3c9eafec10b517ecbc93b75d89dc97da","seq":24,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x39ec555af050c0e80a5c3861480f2a089dc2b599ad86f444fdc2281e5e89d41b', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.148Z', 21, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.165Z","prev_hash":"39ec555af050c0e80a5c3861480f2a089dc2b599ad86f444fdc2281e5e89d41b","seq":25,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x61d431a39613e10b61d9973a75340d8ed2af550332f10678bcc82ce3f41d4ee4', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.165Z', 25, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.165Z","op":25,"prev_hash":"61d431a39613e10b61d9973a75340d8ed2af550332f10678bcc82ce3f41d4ee4","seq":26,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x1133018943ac66b14366637f77738818fea5bf4c826a37137514736625baa1ff', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.165Z', 25, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.165Z","op":25,"prev_hash":"1133018943ac66b14366637f77738818fea5bf4c826a37137514736625baa1ff","seq":27,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x2a087252e2add41d7fba2f238a921be628d1d34c3d7f9be64225a90a013c5d03', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.165Z', 25, 'sl_DZV9P37N1J49FAJY', 't1', 'r_C175GQSQGD02AVMSQDY2FY64KX', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.165Z","op":25,"prev_hash":"2a087252e2add41d7fba2f238a921be628d1d34c3d7f9be64225a90a013c5d03","seq":28,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x562a37e734b85ce50dc4af1ce02408f5251fe48ebb15ef3e2df24be3ac346538', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.165Z', 25, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.195Z","prev_hash":"562a37e734b85ce50dc4af1ce02408f5251fe48ebb15ef3e2df24be3ac346538","seq":29,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x18a7be999c9b3fd62b512357fb5059300db711e3e01e361613dc801d4082f63c', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.195Z', 29, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.195Z","op":29,"prev_hash":"18a7be999c9b3fd62b512357fb5059300db711e3e01e361613dc801d4082f63c","seq":30,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x4a64f676f8f89c8a4ff336fbe98e9d4673e577fbdf084aade6c46332fc2a3be7', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.195Z', 29, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.195Z","op":29,"prev_hash":"4a64f676f8f89c8a4ff336fbe98e9d4673e577fbdf084aade6c46332fc2a3be7","seq":31,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\xf6545656c01140ca1cec4c56acf15a7d6c2d927e4f43227766292f99e6df055a', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.195Z', 29, 'sl_DZV9P37N1J49FAJY', 't1', 'r_DERE49JWMVJ213EAYDD37QNTMZ', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.195Z","op":29,"prev_hash":"f6545656c01140ca1cec4c56acf15a7d6c2d927e4f43227766292f99e6df055a","seq":32,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x017e49e384ce2c35ec1c883799d964be12e6f90e37b1bd567ec54e425a6cefc9', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.195Z', 29, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.212Z","prev_hash":"017e49e384ce2c35ec1c883799d964be12e6f90e37b1bd567ec54e425a6cefc9","seq":33,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\xe55201a6f76092a7aca93de49b376004ef36bc255a2389816518518768c1683e', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.212Z', 33, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.212Z","op":33,"prev_hash":"e55201a6f76092a7aca93de49b376004ef36bc255a2389816518518768c1683e","seq":34,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\xcbf6bd97ed83754ede42dfaafc41031364715a0c9e3621a76a872647ee4e6ec2', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.212Z', 33, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.212Z","op":33,"prev_hash":"cbf6bd97ed83754ede42dfaafc41031364715a0c9e3621a76a872647ee4e6ec2","seq":35,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x9103d1e0704d4bcd87c3d94dd71c54633f23d371637ae679b4f736fbeffb45dc', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.212Z', 33, 'sl_DZV9P37N1J49FAJY', 't1', 'r_DERE49JWMVJ213EAYDD37QNTMZ', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.212Z","op":33,"prev_hash":"9103d1e0704d4bcd87c3d94dd71c54633f23d371637ae679b4f736fbeffb45dc","seq":36,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x40c619e5847177599e0af14441b4457700d6323161d942af65a12aef1c409188', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.212Z', 33, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.233Z","prev_hash":"40c619e5847177599e0af14441b4457700d6323161d942af65a12aef1c409188","seq":37,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\xf676327fc969308065332901ec1672fc802d04556ae223fc9c67b22c23c432b2', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.233Z', 37, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.233Z","op":37,"prev_hash":"f676327fc969308065332901ec1672fc802d04556ae223fc9c67b22c23c432b2","seq":38,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\xaa6cf8505294ae381c82065c66cc7e5f9dcbc0c1a262ad45b6081f5cbff06991', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.233Z', 37, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.233Z","op":37,"prev_hash":"aa6cf8505294ae381c82065c66cc7e5f9dcbc0c1a262ad45b6081f5cbff06991","seq":39,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\xe49948f2bc87fa00da27318ad2d254fd600939069c819e9935601ce89da9ac30', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.233Z', 37, 'sl_DZV9P37N1J49FAJY', 't1', 'r_DERE49JWMVJ213EAYDD37QNTMZ', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.233Z","op":37,"prev_hash":"e49948f2bc87fa00da27318ad2d254fd600939069c819e9935601ce89da9ac30","seq":40,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x0b2e5cd56e5ae37f3cf56d819994aa39ea2b7da156beb25f44a57d024dc5d666', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.233Z', 37, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.249Z","prev_hash":"0b2e5cd56e5ae37f3cf56d819994aa39ea2b7da156beb25f44a57d024dc5d666","seq":41,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x0c00670747276a605094a0176fad12754de6e63589b5496b28f142cdb7641b52', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.249Z', 41, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.249Z","op":41,"prev_hash":"0c00670747276a605094a0176fad12754de6e63589b5496b28f142cdb7641b52","seq":42,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\xa2d6417244c665b0befc824efcfe11163e5560b51cbe6ff2c895376c64316522', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.249Z', 41, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.249Z","op":41,"prev_hash":"a2d6417244c665b0befc824efcfe11163e5560b51cbe6ff2c895376c64316522","seq":43,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x40ce11b5f1363ff9049f6d24c288c2731a86fe96b1224f05407cee648908be36', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.249Z', 41, 'sl_DZV9P37N1J49FAJY', 't1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.249Z","op":41,"prev_hash":"40ce11b5f1363ff9049f6d24c288c2731a86fe96b1224f05407cee648908be36","seq":44,"slot":"sl_DZV9P37N1J49FAJY","type":"write.derived","v":1}', '\x34bea919387eafcc1b11dc66ac85cd99e0920992fe8b29050ee9a0707059791d', NULL, 'write.derived', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.249Z', 41, 'sl_DZV9P37N1J49FAJY', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_Y7VXEFBMKFEYZ006DWKP2P66H0","at":"2026-12-18T12:12:35.272Z","prev_hash":"34bea919387eafcc1b11dc66ac85cd99e0920992fe8b29050ee9a0707059791d","seq":45,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\xbaa676971d402a0134cc7061a4f668df954984b9a54d47fa3ecd034409ad97bd', NULL, 'write.head', 'ci_Y7VXEFBMKFEYZ006DWKP2P66H0', '2026-12-18T12:12:35.272Z', 45, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_Y7VXEFBMKFEYZ006DWKP2P66H0","at":"2026-12-18T12:12:35.272Z","op":45,"prev_hash":"baa676971d402a0134cc7061a4f668df954984b9a54d47fa3ecd034409ad97bd","seq":46,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x2e074a556e6ab3b90edb622a9eda99e41f685524347247d6e25f4374376f8551', NULL, 'source.recorded', 'ci_Y7VXEFBMKFEYZ006DWKP2P66H0', '2026-12-18T12:12:35.272Z', 45, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_Y7VXEFBMKFEYZ006DWKP2P66H0","at":"2026-12-18T12:12:35.272Z","op":45,"prev_hash":"2e074a556e6ab3b90edb622a9eda99e41f685524347247d6e25f4374376f8551","seq":47,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x5b35cf69224674eef358de37219a73109835bb71167fa4b0aeed02ce093ccbff', NULL, 'write.base', 'ci_Y7VXEFBMKFEYZ006DWKP2P66H0', '2026-12-18T12:12:35.272Z', 45, 'sl_DZV9P37N1J49FAJY', 't1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_Y7VXEFBMKFEYZ006DWKP2P66H0","at":"2026-12-18T12:12:35.272Z","op":45,"prev_hash":"5b35cf69224674eef358de37219a73109835bb71167fa4b0aeed02ce093ccbff","seq":48,"slot":"sl_DZV9P37N1J49FAJY","type":"item.created","v":1}', '\xeb88e9edee2763cfaab76e38fd55437f948c50cac097dcfb671be7052a01cf35', NULL, 'item.created', 'ci_Y7VXEFBMKFEYZ006DWKP2P66H0', '2026-12-18T12:12:35.272Z', 45, 'sl_DZV9P37N1J49FAJY', 't1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.290Z","prev_hash":"eb88e9edee2763cfaab76e38fd55437f948c50cac097dcfb671be7052a01cf35","seq":49,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x556a2cb2f7f84f7a726813d76496907f20d1e38229b1808c2441b8cbab0ccb89', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.290Z', 49, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.290Z","op":49,"prev_hash":"556a2cb2f7f84f7a726813d76496907f20d1e38229b1808c2441b8cbab0ccb89","seq":50,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x08a1196d2fcaf070d26975dbeaba73d4ec82349633d27591394a3396afe92c6f', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.290Z', 49, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.290Z","op":49,"prev_hash":"08a1196d2fcaf070d26975dbeaba73d4ec82349633d27591394a3396afe92c6f","seq":51,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\xce6fc07b2528e486d44c729e6a841303bf0135b62054ddab92c3d8d0894ee1da', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.290Z', 49, 'sl_DZV9P37N1J49FAJY', 't4', 'r_4SZ28WYCF498MKXA4ZG3W027Z5', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.316Z","prev_hash":"ce6fc07b2528e486d44c729e6a841303bf0135b62054ddab92c3d8d0894ee1da","seq":52,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x71a9dc93d71951872525527138d206868e4e5b0c87d5a16011e6e9a2f12b34ae', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.316Z', 52, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.316Z","op":52,"prev_hash":"71a9dc93d71951872525527138d206868e4e5b0c87d5a16011e6e9a2f12b34ae","seq":53,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x3c6f719ae2e9fb96bc97a2d3d480f4fc2637ff8ddf801debb9c5957c98370a1e', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.316Z', 52, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.316Z","op":52,"prev_hash":"3c6f719ae2e9fb96bc97a2d3d480f4fc2637ff8ddf801debb9c5957c98370a1e","seq":54,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\xfed38eca853f34a9114df934467de9ae608e176d0a16978c76d84474eec949fc', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.316Z', 52, 'sl_DZV9P37N1J49FAJY', 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.330Z","prev_hash":"fed38eca853f34a9114df934467de9ae608e176d0a16978c76d84474eec949fc","seq":55,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x0ba541318ae0774aeff80bc996193946c3c4f2ee145a25cfd942147f9176fee3', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.330Z', 55, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.330Z","op":55,"prev_hash":"0ba541318ae0774aeff80bc996193946c3c4f2ee145a25cfd942147f9176fee3","seq":56,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x8faea70da8a93d33563d7a9705e3e35d0b160ca182caa13564f237441254e3ab', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.330Z', 55, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.330Z","op":55,"prev_hash":"8faea70da8a93d33563d7a9705e3e35d0b160ca182caa13564f237441254e3ab","seq":57,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x8a298a675b773225926fe3badfd2452bea7bb3f0ec80d012b227ef8f84d191a7', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.330Z', 55, 'sl_DZV9P37N1J49FAJY', 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.352Z","prev_hash":"8a298a675b773225926fe3badfd2452bea7bb3f0ec80d012b227ef8f84d191a7","seq":58,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\x304daae18b7ef4b9fb7273ce20876cffd887354a1e5cfda85f9b9162a011d3ad', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.352Z', 58, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.352Z","op":58,"prev_hash":"304daae18b7ef4b9fb7273ce20876cffd887354a1e5cfda85f9b9162a011d3ad","seq":59,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x4384cebc36b1c179db2d4b28e256e1e7c8d5309c943c9684217719747b270644', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.352Z', 58, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.352Z","op":58,"prev_hash":"4384cebc36b1c179db2d4b28e256e1e7c8d5309c943c9684217719747b270644","seq":60,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x1be8301a648bfce164e7337c1a6406213958a0cbf1ca0a34aea8adf7a0905b6d', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.352Z', 58, 'sl_DZV9P37N1J49FAJY', 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.352Z","op":58,"prev_hash":"1be8301a648bfce164e7337c1a6406213958a0cbf1ca0a34aea8adf7a0905b6d","seq":61,"slot":"sl_DZV9P37N1J49FAJY","type":"item.created","v":1}', '\x89c8d576844f2faf9b50c9813bace88df54c9d84a8d9c22a9447864306475331', NULL, 'item.created', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.352Z', 58, 'sl_DZV9P37N1J49FAJY', 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.373Z","prev_hash":"89c8d576844f2faf9b50c9813bace88df54c9d84a8d9c22a9447864306475331","seq":62,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\xcf9db9e458d5d00d9662041413e7f4a10e0c3743faf9bd8fabf6e1284dd21c15', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.373Z', 62, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.373Z","op":62,"prev_hash":"cf9db9e458d5d00d9662041413e7f4a10e0c3743faf9bd8fabf6e1284dd21c15","seq":63,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\x2456405544b7d2afdc003acc9737dd9c061987549ef84c66e2e0d55319e06341', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.373Z', 62, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.373Z","op":62,"prev_hash":"2456405544b7d2afdc003acc9737dd9c061987549ef84c66e2e0d55319e06341","seq":64,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\xa89d0c371755014aa5f3bc87a1b17d3363f27fef1cfe63c63ef27a0937461e76', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.373Z', 62, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.373Z","op":62,"prev_hash":"a89d0c371755014aa5f3bc87a1b17d3363f27fef1cfe63c63ef27a0937461e76","seq":65,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x2dce32e74d3eae5041a45da5c3ee69ae3e4236b7151fa644a0588cdb9c5bf25b', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.373Z', 62, 'sl_DZV9P37N1J49FAJY', 't3', 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.373Z","op":62,"prev_hash":"2dce32e74d3eae5041a45da5c3ee69ae3e4236b7151fa644a0588cdb9c5bf25b","seq":66,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\xd9ebfe27cb84de9de7f0459fd5e1a1307533bfcda40461e1f1fc8df15b2eb81c', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.373Z', 62, 'sl_DZV9P37N1J49FAJY', 't3', 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.388Z","prev_hash":"d9ebfe27cb84de9de7f0459fd5e1a1307533bfcda40461e1f1fc8df15b2eb81c","seq":67,"slot":"sl_DZV9P37N1J49FAJY","type":"write.head","v":1}', '\xfb1fc0fdaa292592f19f25620dbfcae772a52bc4a6a56414536c303f6abd4171', NULL, 'write.head', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.388Z', 67, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.388Z","op":67,"prev_hash":"fb1fc0fdaa292592f19f25620dbfcae772a52bc4a6a56414536c303f6abd4171","seq":68,"slot":"sl_DZV9P37N1J49FAJY","type":"source.recorded","v":1}', '\xf1bf7a3bc35b1a3e433afad5fd536b557e7916179b3acd0e412f8f7652af6825', NULL, 'source.recorded', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.388Z', 67, 'sl_DZV9P37N1J49FAJY', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_HTTZ5RXYC4VKETCXVZC1C3E2PT","at":"2026-12-18T12:12:35.388Z","op":67,"prev_hash":"f1bf7a3bc35b1a3e433afad5fd536b557e7916179b3acd0e412f8f7652af6825","seq":69,"slot":"sl_DZV9P37N1J49FAJY","type":"write.base","v":1}', '\x2ed6ab4b93b58b18dd8807fa081ba98fbf8044ef59cbfcf7b265bacd0e25ac03', NULL, 'write.base', 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', '2026-12-18T12:12:35.388Z', 67, 'sl_DZV9P37N1J49FAJY', 't3', 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '7');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_67S429Y56AFNRVDQNEP4JK7ZAY');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_FM4VW2KZJD2FWRF1', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_S0GV1H8GKEX00VMX', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_NF3GJVMJ7Y3HCD9N', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_ZJQ6G81DG4X6XTFW', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_ZJQ6G81DG4X6XTFW', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_ZJQ6G81DG4X6XTFW', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_ZJQ6G81DG4X6XTFW', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_K0HVV9ENAD7S5D42', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_K0HVV9ENAD7S5D42', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_K0HVV9ENAD7S5D42', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_K0HVV9ENAD7S5D42', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_K0HVV9ENAD7S5D42', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_K0HVV9ENAD7S5D42', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_ZJQ6G81DG4X6XTFW', 'conflict', 'sl_DZV9P37N1J49FAJY', 't1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_K0HVV9ENAD7S5D42', 'awaiting_confirmation', 'sl_DZV9P37N1J49FAJY', 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'open', NULL, 58, false);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_4SZ28WYCF498MKXA4ZG3W027Z5', 't1', 'r_WWCQHV6C023GPTDZ7D0359MXHY', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_WWCQHV6C023GPTDZ7D0359MXHY', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_WWCQHV6C023GPTDZ7D0359MXHY', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_K20YT76DV42GJCP2J11RXGBGV2', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_Y7VXEFBMKFEYZ006DWKP2P66H0', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_A952XNDAM86YMW5T', 1, 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', NULL, '2026-12-18T12:12:35.407Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_H8FPST17NKCVQNZX', 2, 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', NULL, '2026-12-18T12:12:35.417Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-18"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_Y7KCQYTZF6498RV3', 3, 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', NULL, '2026-12-18T12:12:35.427Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_5PYAASK85YYDYMQW', 4, 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', NULL, '2026-12-18T12:12:35.437Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_DG8F94174EJ58S5A', 5, 'ci_HTTZ5RXYC4VKETCXVZC1C3E2PT', NULL, '2026-12-18T12:12:35.445Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_SR5K6245AXA0DBCQ', 6, 'ci_Y7VXEFBMKFEYZ006DWKP2P66H0', NULL, '2026-12-18T12:12:35.453Z', 67, 'history', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_WWCQHV6C023GPTDZ7D0359MXHY"}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_T3PZRGVXNMGXD4SN', 7, 'u_K20YT76DV42GJCP2J11RXGBGV2', NULL, '2026-12-18T12:12:35.462Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_6VGDWHCYDKN0C69F', 8, 'u_K20YT76DV42GJCP2J11RXGBGV2', NULL, '2026-12-18T12:12:35.471Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_YZV15BEDSEQ36TN2', 9, 'u_K20YT76DV42GJCP2J11RXGBGV2', NULL, '2026-12-18T12:12:35.479Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_F1BCTBENDGWBGH7N', 10, 'u_K20YT76DV42GJCP2J11RXGBGV2', NULL, '2026-12-18T12:12:35.487Z', 67, 'query', false, false, 'sl_DZV9P37N1J49FAJY', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_TH889YNC2QAKAHKZ', 11, 'u_K20YT76DV42GJCP2J11RXGBGV2', NULL, '2026-12-18T12:12:35.495Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_A952XNDAM86YMW5T', 0, 't1', 'r_DERE49JWMVJ213EAYDD37QNTMZ', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_A952XNDAM86YMW5T', 1, 't1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_A952XNDAM86YMW5T', 2, 't1', 'r_WWCQHV6C023GPTDZ7D0359MXHY', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_H8FPST17NKCVQNZX', 0, 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Y7KCQYTZF6498RV3', 0, 't3', 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Y7KCQYTZF6498RV3', 1, 't3', 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_5PYAASK85YYDYMQW', 0, 't4', 'r_4SZ28WYCF498MKXA4ZG3W027Z5', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DG8F94174EJ58S5A', 0, 't5', 'p_FM4VW2KZJD2FWRF1', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DG8F94174EJ58S5A', 1, 't5', 'p_NF3GJVMJ7Y3HCD9N', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_SR5K6245AXA0DBCQ', 0, 't1', 'r_WWCQHV6C023GPTDZ7D0359MXHY', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_T3PZRGVXNMGXD4SN', 0, 't1', 'r_DERE49JWMVJ213EAYDD37QNTMZ', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_T3PZRGVXNMGXD4SN', 1, 't1', 'r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_T3PZRGVXNMGXD4SN', 2, 't1', 'r_WWCQHV6C023GPTDZ7D0359MXHY', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_6VGDWHCYDKN0C69F', 0, 't3', 'r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_6VGDWHCYDKN0C69F', 1, 't3', 'r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_YZV15BEDSEQ36TN2', 0, 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_F1BCTBENDGWBGH7N', 0, 't2', 'e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('16df084ce4e4939bd2ebd6ae5f18d9490f4fe70683a047ebb5d6e58b39f42cae', 2, '2026-12-18T12:12:35.008Z', NULL);
INSERT INTO public.request_keys VALUES ('221ad25f82cc4cce51694232ad3391ab9104589a0d95605c218f2c398df8cc0c', 9, '2026-12-18T12:12:35.102Z', NULL);
INSERT INTO public.request_keys VALUES ('5f9c5abd9f5dfd0c617123a0dc590d9b3a67774b76faaf13e2f6d3839768b4fe', 13, '2026-12-18T12:12:35.119Z', NULL);
INSERT INTO public.request_keys VALUES ('f0668262e1b242f32c99ce47a2acb8202f104c58b37b86e3b74f3ec954b9e189', 17, '2026-12-18T12:12:35.131Z', NULL);
INSERT INTO public.request_keys VALUES ('6fc2caa3dc20149622d55812f86ed8eb17e9ce252c213a91f0f21baf72407010', 21, '2026-12-18T12:12:35.148Z', NULL);
INSERT INTO public.request_keys VALUES ('ff024b767365e56dead9fff2767d14e7c799583776c487b71933c019a7d10f99', 25, '2026-12-18T12:12:35.165Z', NULL);
INSERT INTO public.request_keys VALUES ('3900f700875fe12931115000895bbe5a34482d9772668bdf1c5c30e4f3cb9cd9', 29, '2026-12-18T12:12:35.195Z', NULL);
INSERT INTO public.request_keys VALUES ('565dfde4be296cbfabc6abb8e60cf136de4530ef64a7095d05a207032b6f88d0', 33, '2026-12-18T12:12:35.212Z', NULL);
INSERT INTO public.request_keys VALUES ('5ce24548502ffc2d9acb45c7d9ef87805cac5ac2f1acd686af295294596f3be3', 37, '2026-12-18T12:12:35.233Z', NULL);
INSERT INTO public.request_keys VALUES ('dc41dee797ed5e7a08638c9cd1234c7b5b4788cd318241061ae45b3d2f7a34a7', 41, '2026-12-18T12:12:35.249Z', NULL);
INSERT INTO public.request_keys VALUES ('ae6bebe1390c1080706b1d14b9c34e5d781625f95d4d3e85dbecde5f7c66f793', 45, '2026-12-18T12:12:35.272Z', NULL);
INSERT INTO public.request_keys VALUES ('44890c9b5d3764fbfd45da7b1fec2d4c91983e8d12b81c45cbfceb7af8ce9ab1', 49, '2026-12-18T12:12:35.290Z', NULL);
INSERT INTO public.request_keys VALUES ('6e797ebd3bd9df4832411b725ae347c7f9ca795e4c3e0bf5293b904cf4f7ff7b', 52, '2026-12-18T12:12:35.316Z', NULL);
INSERT INTO public.request_keys VALUES ('6b694c89adacf484f30ee5f1fe372e9ea8d8446d50c2aee3aebeb72d00d9e02f', 55, '2026-12-18T12:12:35.330Z', NULL);
INSERT INTO public.request_keys VALUES ('2ab7018617de3cb143ee6b57806751c518a8668c8bdf93566f9608c439efe23b', 58, '2026-12-18T12:12:35.352Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_WWCQHV6C023GPTDZ7D0359MXHY', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_C175GQSQGD02AVMSQDY2FY64KX', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_DERE49JWMVJ213EAYDD37QNTMZ', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_4SZ28WYCF498MKXA4ZG3W027Z5', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_DZV9P37N1J49FAJY', 1, 3, 'd_Y3FB1G58BDQ1XHR3', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_DZV9P37N1J49FAJY', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_TSFTA79EJEZPQKKH', 'user_message', 'user_stated', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (14, 's_QK1VTG8W0GXQAYRH', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (18, 's_0HZ31SS2CM33S7HF', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (22, 's_AHEN2NP8GQH9RV3V', 'user_message', 'user_stated', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (26, 's_AVTK0DE380Y2XQ6H', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (30, 's_DKJ3XF0T10DJ8CA3', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (34, 's_XRMZQ1TXR41ESQA8', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (38, 's_Z3AGGAPH87VMSCRA', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (42, 's_Y5ENSAKSAZR207YG', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (46, 's_4S1K3DH56HBXB3GZ', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (50, 's_Y804V25KD7XDCPX5', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (53, 's_M3H49QRB7N5P8ABJ', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (56, 's_JPRA61RH5DVWWA6W', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (59, 's_RVB7W04Z7M9MJP1S', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (63, 's_T034VJX7P7J2QQWW', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (64, 's_CAWZ06BMZ4AFVY1N', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');
INSERT INTO public.sources VALUES (68, 's_QH2KC2DCW1S2AM0P', 'api_call', 'agent_inferred', 'sl_DZV9P37N1J49FAJY', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_WWCQHV6C023GPTDZ7D0359MXHY', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_C175GQSQGD02AVMSQDY2FY64KX', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_DERE49JWMVJ213EAYDD37QNTMZ', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_3Z97V16CT3Y4E3NAW3BGK1V6R7', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_WWCQHV6C023GPTDZ7D0359MXHY', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_WWCQHV6C023GPTDZ7D0359MXHY', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_C175GQSQGD02AVMSQDY2FY64KX', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_C175GQSQGD02AVMSQDY2FY64KX', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_C175GQSQGD02AVMSQDY2FY64KX', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_WWCQHV6C023GPTDZ7D0359MXHY', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_WWCQHV6C023GPTDZ7D0359MXHY', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_C175GQSQGD02AVMSQDY2FY64KX', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DERE49JWMVJ213EAYDD37QNTMZ', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DERE49JWMVJ213EAYDD37QNTMZ', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DERE49JWMVJ213EAYDD37QNTMZ', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_DERE49JWMVJ213EAYDD37QNTMZ', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DERE49JWMVJ213EAYDD37QNTMZ', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3Z97V16CT3Y4E3NAW3BGK1V6R7', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_JDXJA8E87BHPQ3YKSKWNXYGKG4', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_FXEWFPRX6BSWFX4CFQ6SC6BNFH', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_VVAGP8AVMSC8R6PN7YS4QAY7YQ', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_4SZ28WYCF498MKXA4ZG3W027Z5', false, 'half of lunch', 'r_WWCQHV6C023GPTDZ7D0359MXHY', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_4SZ28WYCF498MKXA4ZG3W027Z5', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_4SZ28WYCF498MKXA4ZG3W027Z5', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_WWCQHV6C023GPTDZ7D0359MXHY');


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

\unrestrict PtNkjS0C3RnXle8tOTujo1fLdGEugmI3xTaQNq7fpAoIA25Hy6hshoGD1j4Vd0w

