--
-- PostgreSQL database dump
--

\restrict csfTZlADo1arc7Cn4crsDSvlbMYkJBzUyLuV5LiXjx2ESVDvWeCGSKJ5mBD8eLh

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
-- Data for Name: base_sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.base_sources VALUES (11, 'r_1EB862TA9K94ADEDB1E8QJXMCS', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_1EB862TA9K94ADEDB1E8QJXMCS', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_1EB862TA9K94ADEDB1E8QJXMCS', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_SVER91CPF8VDJH2A66HF7N1H56', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_SVER91CPF8VDJH2A66HF7N1H56', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_SVER91CPF8VDJH2A66HF7N1H56', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_1EB862TA9K94ADEDB1E8QJXMCS', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_SVER91CPF8VDJH2A66HF7N1H56', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_4QDJDT40S3KP67P4W4KEG42282', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_4QDJDT40S3KP67P4W4KEG42282', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_4QDJDT40S3KP67P4W4KEG42282', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_4QDJDT40S3KP67P4W4KEG42282', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_4QDJDT40S3KP67P4W4KEG42282', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_5ETE8QMC64YGAEQ6H8M07SQGZY', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_5ETE8QMC64YGAEQ6H8M07SQGZY', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_PJVWEED97H95CSHF6458XANVTE', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_PJVWEED97H95CSHF6458XANVTE', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_PJVWEED97H95CSHF6458XANVTE', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_PJVWEED97H95CSHF6458XANVTE', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_RJG6MTEXA2TAX5ZV', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_RJG6MTEXA2TAX5ZV', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_RJG6MTEXA2TAX5ZV', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_RJG6MTEXA2TAX5ZV', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_RJG6MTEXA2TAX5ZV', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_CD9C4DHQ67FHVEF8', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_5P6JEQYN9J22CHQ3', '2026-11-02', 86, 2, 41);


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

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_5P6JEQYN9J22CHQ3', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_5P6JEQYN9J22CHQ3', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_36HSQ7W80S761GEN', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_5P6JEQYN9J22CHQ3', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_36HSQ7W80S761GEN', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_CD9C4DHQ67FHVEF8', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_CD9C4DHQ67FHVEF8', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_CD9C4DHQ67FHVEF8', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_5P6JEQYN9J22CHQ3', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_PJVWEED97H95CSHF6458XANVTE', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'disputed', 'pi_PEXJ4RSNY7GCKHYN', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'awaiting', 'pi_KPDYJEMKEWVT19K1', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'r_1EB862TA9K94ADEDB1E8QJXMCS', 'ver', 21, 0, 'rd_CPEFC3AZJWZ0A0X5');
INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'ver', 41, 0, 'rd_CPEFC3AZJWZ0A0X5');
INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'r_4QDJDT40S3KP67P4W4KEG42282', 'ver', 37, 0, 'rd_CPEFC3AZJWZ0A0X5');
INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'ver', 55, 0, 'rd_S030MQ2J7WP6GYYP');
INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'ver', 62, 0, 'rd_ZSXJXTJX7KZ0YJ3B');
INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'r_PJVWEED97H95CSHF6458XANVTE', 'ver', 67, 0, 'rd_ZSXJXTJX7KZ0YJ3B');
INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'r_5ETE8QMC64YGAEQ6H8M07SQGZY', 'ver', 49, 0, 'rd_DAV1HNTEP87YD4KJ');
INSERT INTO public.last_read VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '', 'sl_RJG6MTEXA2TAX5ZV', 'sv', 1, 0, 'rd_0Z61E0VXC90KJZKS');
INSERT INTO public.last_read VALUES ('ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', '', 'sl_RJG6MTEXA2TAX5ZV', 'sv', 1, 0, 'rd_K6H87RPJ4MCKK7J0');
INSERT INTO public.last_read VALUES ('ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', '', 'r_1EB862TA9K94ADEDB1E8QJXMCS', 'ver', 21, 0, 'rd_K6H87RPJ4MCKK7J0');
INSERT INTO public.last_read VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '', 'r_1EB862TA9K94ADEDB1E8QJXMCS', 'ver', 21, 0, 'rd_ERYX9AMZ5Y9VP6KV');
INSERT INTO public.last_read VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'ver', 41, 0, 'rd_ERYX9AMZ5Y9VP6KV');
INSERT INTO public.last_read VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '', 'r_4QDJDT40S3KP67P4W4KEG42282', 'ver', 37, 0, 'rd_ERYX9AMZ5Y9VP6KV');
INSERT INTO public.last_read VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '', 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'ver', 62, 0, 'rd_V27BKNVWS54PQ2S8');
INSERT INTO public.last_read VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '', 'r_PJVWEED97H95CSHF6458XANVTE', 'ver', 67, 0, 'rd_V27BKNVWS54PQ2S8');
INSERT INTO public.last_read VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '', 'sl_RJG6MTEXA2TAX5ZV', 'sv', 1, 0, 'rd_KZRDE8FKY3NM9542');
INSERT INTO public.last_read VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'ver', 55, 0, 'rd_KZRDE8FKY3NM9542');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":6,"tenant_id":"tn_55R4H9ZB5718RR546RVWBJ6PGX"}', '\x993bf5fb1eb4f3be7b252a2728f61fec8be7a23c429e2520437cb4ad8b42a7e1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH"}', '\xb17817422672e973eb041b963a8f832bebe01fe507e665b9056d9fb3d48fb1a9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-11T09:12:56.314Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x9f9a7e3a64167ed4ab3a894e1c8f4a239cfece171047a83689c4c4c4616b20ba', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"3082145b9b544a3a6ad3d6b8945c86201ceca648c603f0a5895b7f98facc4ea1"}', '\x0ea4a58716faa3f74c26d2fed499ca526b52a0cde4ec142e1474396f6f6621c9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_R4D6JZFJ1ZGN8F64"}', '\x50d730c049179703c3c4841d32fdea39e86ab145e0e5e83f51af8f81188a4d55', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_RJG6MTEXA2TAX5ZV","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\x0bad630472ef6fcb50eee005a47c7f02e983856c7da3c735954a0ac9441ef1d2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_R4D6JZFJ1ZGN8F64","outcome":"applied","target_version":1}', '\x96b6fddf374cd0a9064190fefb6ba73ea862dc143be75f0237afcc36aaf483c7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_R4D6JZFJ1ZGN8F64","target_version":1}', '\x0140019cd07944cf930fcac768799f62a7ec5fa028d71e8d0e9f82c1979e244d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_R4D6JZFJ1ZGN8F64","rebuilt_tables":[],"to_version":1}', '\xef787120896947ed814c722f0da4f6894240c7cbdb5e9335091a0d64e361f1b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-11T09:12:56.355Z","ruleset_version":1}', '\xb0cc9c112045b258b7a7f4c1eb0827f3b0ad06c69c0a7d1904223e8c8c2d467e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x0f0b73c082ea424fb594a5bb284f089ec5d02551184fd76dfbf5d89e87557ca2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-11T09:12:56.360Z","ruleset_version":1}', '\x6b7d454470cefbc36be24f6eefd315a831ce709e4499f0775d44358e289434d6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_3Q34V4XQ8K966XW1Z93ZM6N4B0","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\x2c3cf52fb4407b3f46c80d57d378b7511642a0d9b46514e6188e2beb49974395', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.363Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xccc65bcfc7d5c587eaa57f0aaf121149c8380bdfb33cd55ad802377a44364fcf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_1EB862TA9K94ADEDB1E8QJXMCS","table":"t1"}', '\x0dbee3d215f7d53eb84e1297ece6d02c64d5c59a48d218f90715152152f603d7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"31bdd483e18614bb0565dd359301878ac17880c8d5978b4960c86ea2892e52c2"}', '\x50e17337711ef40e7e5b08798789a366ef02972889e0263dbc9b2c56be91dec7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_FC2GWRHZFTXBPSKD"}', '\x3776a74da9ffb6b860030a5a09d3f2ce40f165c0f27c7a1ad1562ee8d60b93c4', NULL, NULL, NULL, NULL);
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
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_1EB862TA9K94ADEDB1E8QJXMCS","sv":1,"table":"t1"}', '\x2b50ecffaaf7d1ad96a1c4674fceaa1371168b770964899d84e6a9d1d65fcbe2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_5P6JEQYN9J22CHQ3","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xe9a8569c929a34f995c9780bd7255590c12c004204859c56bbb0e328b4fbd6e6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.393Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x2351ec4ad59ba768f5e637266f8939a287b746bf086b38ed7d07552cd9574159', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","table":"t1"}', '\x8a9f2a1e9551e71452d36cb68f6a415f24e2a41a5aec5f587843be05e7a96728', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"3f81cb1862d02e95e12e1b9b42eb4dccd0ec8f5311aea6cff7bd7e5f2e1b8431"}', '\xe394f24d0ca00c6e0621b3ab07fe3c1fdfd8281156b6c151b165391de7d43999', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_P89909AA5WX4EDKD"}', '\x6d660669d5fe0785feb586f9c7c6072cb0eccdae87272c3c1661136883746837', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","sv":1,"table":"t1"}', '\x3f49d013731c272815b84934b890ee3357704e8adec8dfd18242edcc424e5bfc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_5P6JEQYN9J22CHQ3","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x0f8d9d8e7af151fdc0b2f6bccef36c3fe550c5e73f4219dedecaeed95dd8311f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.406Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x3866e9738a36897e6c9a9efdb966bfde78e396b033def2a76adca3f11a6646d3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_SVER91CPF8VDJH2A66HF7N1H56","table":"t1"}', '\xa991a5fdb43ec46eebdd300ce3d3f3f9bbd73303d36773bc21edaac36b0e7652', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"b9b5a96a5fec5a2072f68d8d1192caa67758db3722cab24ec07fdf5b14ede0de"}', '\x74e0eddfc9757a811e9a2529266fa8955ea5e2f484f4442bd74935017c87bc42', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ZX80RJ5EKZ1FYF22"}', '\x1f65a73b4a95c381393366e7f763e2ada0e20ec515affb713a305c97669f0839', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_SVER91CPF8VDJH2A66HF7N1H56","sv":1,"table":"t1"}', '\xe563778fbf8fab9a31aafa56a14a332c10f0a3c1d6797aa1d280e4d9f7e2c4fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_36HSQ7W80S761GEN","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x67fc059df55a8daf948a696d5924a2907645763120ee0f5196506ddc978891da', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.418Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x27d2396ea894e7f82f73477c7d1939cca1f83c663f88df9afc96288621a30ac5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_1EB862TA9K94ADEDB1E8QJXMCS","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\x31e4316edbdf78298b787eaeb05c2aaf4030207bd4fc7905bb11e47062640fb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"2c149fc4d5b42256f57cb093d550dfa1a81ef712cf65a18690797656f0e714f4"}', '\xfa30f3a531433bed2713a73d9633467e21b99615b64c9e87a742a878036b8e52', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_ZSDGNM2JX1WRA578"}', '\xae74e677a50183a45ee77b0301071ecc15a2760640e509505651ee09f2193d1a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_1EB862TA9K94ADEDB1E8QJXMCS","sv":1,"table":"t1"}', '\xd3bb724914715e23295162bb6798a2839770ca6aafbc656f053cc4d355cc647f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_5P6JEQYN9J22CHQ3","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x60978fd78d2c1b656fcf00dd0ee4efd36822d1459f0a0f80a32b2a85b33f76f4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.435Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x1cb294274171d3fdd1e287220dcbf98edb0c57f2cca45f430c3e2429fc1d2cc6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_SVER91CPF8VDJH2A66HF7N1H56","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\x827ae2f7752e668e300f675e09e185bf9806ac95f11e060f5d50027b76370743', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"c133b2c5e049b573f93730d0a8ce8c5835d1f4a06b0303688af4d4cf4489db70"}', '\xccaa0f0691d98e9311f1c9f59a887fc768bd8910c02df4226e5e6f8f1c1f6a20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_SVER91CPF8VDJH2A66HF7N1H56","table":"household.expenses","ver":"v17.0"}', '\x144a5541b68f4e4fe4c063f75ac16c9220cb4a71c35879be9d83ad9ac29b1510', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_JMJ4XNRR2ZTYT216"}', '\xb60c0c2595ac1e136476f88029c2709713fe7149e2d015cec6a86309b553bf90', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_SVER91CPF8VDJH2A66HF7N1H56","sv":1,"table":"t1"}', '\x362917e9fe986edee2902a2ddd8e39bb4d8e522cd4db0b47ddfab6ccbfa5281a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_36HSQ7W80S761GEN","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x0cb8550a411e78b790c8bcfd8a139902c62c578ae13dc8e181736307d5f029d9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.449Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x72ed548db8d6400af060cbe1cce866c2477750a81cd99fc2dedd089570f7d06f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_4QDJDT40S3KP67P4W4KEG42282","table":"t1"}', '\xffe208188c6f42ab1b66050666bdba482c087fc24bd4850890361573442f76e1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"cb335518baccf732f9501138655aa159b70af5a6157e3262962b293ff5e978de"}', '\xfddbb6097ae7b0efc5b5afb20427d1b828e2410b63ca38ed83630fbaf33b60c2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0A5T8T40XDQCEVJG"}', '\x9d1a4fdc39a89a5f549e060daf87fe8a5b36630fb4555f45ebf37c8d5302b343', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_4QDJDT40S3KP67P4W4KEG42282","sv":1,"table":"t1"}', '\x11d5b6dd9c8ee3ed759ecb1c26d5e4e5cbee2da5bc2c4f6cb9150904bab1850a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_CD9C4DHQ67FHVEF8","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x14be5f3678aa7aa55adf18475fca4e37992f92b681ebd7d26a90c1b7cbad24c1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.459Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xa045e5860893e86e70efee2ba2f7e041c34c0487518fac29d88588645a73fb76', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_4QDJDT40S3KP67P4W4KEG42282","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\x8a6a7352478b1c125a1c1a903901ff5fc4c4f193e785e06b631e54ab4b9e07cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"be8630d51fc4ab7c2efe24dcbe9a4675badc5654f77acb370fabb6602843e644"}', '\x697abd96c97a84199499a3740265b89c5e05a316009389c3dfbc54adc5d8f782', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_4QDJDT40S3KP67P4W4KEG42282","table":"household.expenses","ver":"v29.0"}', '\x21310d39e0af81e7f4b31553d341f0a961356361af0167b7977f3956930e2233', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_YP5MKW2A8CDGHCAA"}', '\x03498846e9996a18b22a3bf36f440651a7da78526935a0ce12a818e35f7c214d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_4QDJDT40S3KP67P4W4KEG42282","sv":1,"table":"t1"}', '\xf0231c7ffae130c476079a11684778036d350ae85e1ef90fdc7b275187cb06ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_CD9C4DHQ67FHVEF8","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x7a92f507902b228ec1070af46eb7ec6f5606e6181f94cd00d004d48dbd589e2e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.470Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xb1d083fafa4c1824ef4020fa566b07b883a4614ca65c0af97c11639569593db5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_4QDJDT40S3KP67P4W4KEG42282","table":"t1"}', '\xff58bfdce02e32548ff0fe6d5074c7882088902d7ab7e0dc07874091d8dd7ca2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"146f98e05ff0e2e8ed0e7ec4e4e990a2ba1f40011b1f8f2452be7220d97a9774"}', '\x5059abe82bc9c1532925f8ef93951a30790d5e31df69970de0cd86dec1cdcd0a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_4QDJDT40S3KP67P4W4KEG42282","table":"household.expenses"}', '\xc46bbe21dcd0483825370555f594d3ca7b7b2913f0d3de0925e7f749762b5e60', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_CH8JNKDV9SH7H9PX"}', '\xad83f955ae3d1fe739cf270ff9d704d1714a7faa6d89492e12d1b71b2bb5d34e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_4QDJDT40S3KP67P4W4KEG42282","sv":1,"table":"t1"}', '\xf0231c7ffae130c476079a11684778036d350ae85e1ef90fdc7b275187cb06ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_CD9C4DHQ67FHVEF8","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xe991483f350ec923a264e0a96fb205865d5d00e3521d352f3f219006ca3867f9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.482Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xd99115009bd9238a12d3e6e6e2e7e9da4b008acd02fa53e4041e7dff4722df28', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\xd8c9782d450ae42e1d0d283aa00f8f43b736e955800fd8aac04180b19cca6189', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"1ef13b3d72ac378bf7d3a12f9fd9195a6b94bec549ab898c4664ab89bf44c7fe"}', '\x5049c413fc0c5f543cbe863b2a0a896ca1f831fe9d7d86c0b3008340f5492162', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', '\xc262e12a7d0904336fed824d24a32fa6aa3f4e895fc18f506e56a961cdc4f803', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_P4ZPWD54H805M1G8"}', '\xc8828b03ac5f494850e34ab7e2be865ceb6c052515fcb23636ba89affe7eced8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","sv":1,"table":"t1"}', '\xf28108ef88226bfdab6b9e003514f895db1bb2e3c3cf2cd37c851e3460b7d71b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_5P6JEQYN9J22CHQ3","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x83bdf40d4a32ee2b25d6ccec581f3948d22eff29703b9bbe505733051eb0c618', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.493Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x4bfb057ee8e38e0a48a0051592f149d9fe05f49ede088e61a77632b76a8bcd4a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\x374062505ff0e0bc4ccb9d90a8b5613d81c55dac151537112ed44b21e46eef56', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"c8ca5e22ff6594a5aba2a4d2bae2f7d21c91f426cdf41603a246f2eb51f56e6b"}', '\x01e67435a2743e55d58758969c5ad2e08f48489abcd147e229e77b26ee018701', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', '\x2b37b9b9e7738741387b56927a0d7067627a936c169468addc1f41e7afe252ff', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_D7QKE9XCV7150WWZ"}', '\x4b47f1a4a9cf25a0b64f1aa68a8fef8bd12e95de4291c00a328a6a68116d8064', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","sv":1,"table":"t1"}', '\xf28108ef88226bfdab6b9e003514f895db1bb2e3c3cf2cd37c851e3460b7d71b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_PEXJ4RSNY7GCKHYN","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_31SRE8M3CEQFJT5NJY4GWJ3TBZ","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x116f148aacaa05059679f66cc18b49a18c721cdb88d200bbdffc1ce6c4252cc7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.508Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x8a3c7c095cc89eff67b3da82536fbb4e445698b17ea45d6b5b15a03c88e87d7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_1EB862TA9K94ADEDB1E8QJXMCS","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\x4d485c7e1585c8be13443d59e897111f2c95429329aeafed7a8648f476f5e20c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_1EB862TA9K94ADEDB1E8QJXMCS"', '\x6e331bf031008166144e3ad7a4fde1859dc9c6d93f7441caede5f60accb84188', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_5ETE8QMC64YGAEQ6H8M07SQGZY","table":"t4"}', '\xccf171f5d58195b00b51a7a52052e70bfee8538de1f986f200afd514f663852c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"8821dfd13f429bb52289aaa2c0656e1607092fe7c1a0edfc78b4828ce555a92d"}', '\x770d4cdd5d991ba5626c6e9e8100326817a7763db43f65dff041b45f746840af', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_1EB862TA9K94ADEDB1E8QJXMCS","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_1EB862TA9K94ADEDB1E8QJXMCS","note":"half of lunch"},"table":"household.refunds"}', '\x60e094b182272c17dd7e769d113d6802bfeaa4a01f72759836b806c2879f44c9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_SBHNF7MMSP25FHCW"}', '\xcb238a8913dd0c059ef9a18f76e098eda70f04e409b32963f2f3a7960884db89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_1EB862TA9K94ADEDB1E8QJXMCS"}', '\x0412b77ded22fe5a85ba5ceffe279219763beba4537e39f011318a981dfc69bb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_5ETE8QMC64YGAEQ6H8M07SQGZY","sv":1,"table":"t4"}', '\x40e9251be690df3a64353575ae65a5f30849755500ad9df02dc2749a5855d744', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.519Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xe331a6fb80cdd66aa38b9a93f5800d33fa95b58c2afceae0e904f08d1b850b21', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_NEW6S2K1NBNZGJESKZFS806DJG","intent":"update","table":"t2"}', '\xfb10d41a2c595e2f9eb6357866ef8c2b15433b9ddc752372f1f41181a4ab1c23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"5cf6903c25e028c0009c37c439260dc9a3d14ec49108a8b7685a2be7a2bc5911"}', '\x27746933de2f285665b89a03d6ce4a544d702798b6f16accc3dff7af1d807b01', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', '\xe8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_1WX9CSX0BD6W5DWK"}', '\x549cc616213f7c2e02c907f939571ebc274f388e668f5fbbb1e52788e1bea8f2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_NEW6S2K1NBNZGJESKZFS806DJG","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x5c98d89c68d925a132a504c0fd4c35b02161ae98d48f0715ab6cd5629af8d404', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.532Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x5fb35e746a1d14899ab3c6212c6f8df58db1a8c07fd68b53cfb612c598c9e554', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_NEW6S2K1NBNZGJESKZFS806DJG","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\xedf35f643159a993d6318e0f68ba711887a6cf6b67d075eac4ae9f448a5a1901', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"5a69c37815e4bde825dadf67c6f1c8d3f0f40b477d534552c2152f9b7a6397fb"}', '\xd9a5de9e3e2870b4b3500d69d2e305183ca8626d1117f5951c85cf442249b5be', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '\x6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_1E0TWH9TJKW2803J"}', '\x870d4f4b4db420c976f279481f6c285621d169ec272cf7e7d97c3fb299f669c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_NEW6S2K1NBNZGJESKZFS806DJG","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x11de2e37b395abbe5f223f697577f80f3e19ca59867fe70ba74fec6a90eb15cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.547Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xc19df1489ce9cdf0a513f59cfbfe462c1f982d76a71e1c414218f41b96bf3b06', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_NEW6S2K1NBNZGJESKZFS806DJG","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\x04505977ca289e68179a4087f869918775188420f5abf2add760a8ccaf7cb404', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"841f2b1ce5580435fcd5049c69abe605ff469aaa0627e8f279f8d4f4f9b609d6"}', '\xafa56fe0079ae60e2b5250184ba9fafe88eca33a525ab0744db2ff70de1943aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xc5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_MYDWWWK7WXHQFQGV"}', '\x524c3c35018b8f40a198f077ff264cdb5486aab79959a43d89df2ec0ad817dc0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_NEW6S2K1NBNZGJESKZFS806DJG","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x11de2e37b395abbe5f223f697577f80f3e19ca59867fe70ba74fec6a90eb15cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_NEW6S2K1NBNZGJESKZFS806DJG","item":"pi_KPDYJEMKEWVT19K1","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\x2a6c26590c286de627df2ae3654d6ef208c0a7e5e33a5e3a2f3ab6358f3f0c2e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.565Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x6c0a3247c449efb3db9ca367f32826ab95227093a95334e6f156adbe13921bfb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_PJVWEED97H95CSHF6458XANVTE","table":"t3"}', '\xc4346626b52b07444d7d2b54e1f60f5056cb8b5a611fb32fc9d7cb7c14718884', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_0G5Y70W8HDQMHGBV1N8G6GJ26H","table":"t3"}', '\x79471ec60b8960b67c04d9c7344e872b0cf830736538bb40ddb3ce359d268d78', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '\x602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ARQRPY2YHHYGXC1W"}', '\x0a5774968270d700e43812b19976080d9a03736db34acfce6925591b748fcce4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '\x9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_9CTTSSNNRE3ATW2Q"}', '\xf1b0075b1466cc6fc8afdba4d128f335d6040360c291c1c250a0a29d90eabdd3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_PJVWEED97H95CSHF6458XANVTE","sv":1,"table":"t3"}', '\xdfcd449e8fc9656602a55cd3d64a50488fb2e21fdbed286236959cc40933e4cf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_0G5Y70W8HDQMHGBV1N8G6GJ26H","sv":1,"table":"t3"}', '\xfea613c3e3982f0c1d2eaa258c075f4bf613938eb0dc8efe2fa5e624ed9abdb3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.576Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x3bb3d04d1e4ba0c0ad70d25f3daacb37c1a7a2a12ca1bf90c60d74b7d3e5648b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_PJVWEED97H95CSHF6458XANVTE","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\xe2c1b13643f28c317a3b4792d868b0716d2ecc451c19210a89a876b37db83be2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '\x78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4YGT5W98M7W9FPN9"}', '\xe4092621ebb8845ca9a4747b6c81da1f87a227b77ba7ed716aabf3fcb67c2cd3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_PJVWEED97H95CSHF6458XANVTE","sv":1,"table":"t3"}', '\x59c2f9e3bfab698e412b9f87f5c5b973163af789b7665e38208292f7ecd2d30d', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.103Z","node_id":"n_2SHHY547MRT5W20J3BQT0K1Z9A","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\x9541d8c57df67ee63467a21ee38f46349245afe870524626aeeab78ad368865b', NULL, 'tenant.genesis', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.103Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.314Z","prev_hash":"9541d8c57df67ee63467a21ee38f46349245afe870524626aeeab78ad368865b","seq":2,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"schema.draft_submitted","v":1}', '\x50ed23beb7e6fdd54dbd46cbc967487e1d5b808d7278633c8b43452e15da036f', NULL, 'schema.draft_submitted', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.314Z', 2, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.314Z","op":2,"prev_hash":"50ed23beb7e6fdd54dbd46cbc967487e1d5b808d7278633c8b43452e15da036f","seq":3,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"schema.compiled","v":1}', '\xc978e998dad999853f9fd3a3a7de05bc06d1cf3b3efa2439f132d88d788295b6', NULL, 'schema.compiled', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.314Z', 2, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.314Z","op":2,"prev_hash":"c978e998dad999853f9fd3a3a7de05bc06d1cf3b3efa2439f132d88d788295b6","seq":4,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"schema.confirmed","v":1}', '\x7bbcfba73c1fe09e90f64d7dae67cb47e70eb712028a84045d285687404fff4d', NULL, 'schema.confirmed', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.314Z', 2, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.314Z","op":2,"prev_hash":"7bbcfba73c1fe09e90f64d7dae67cb47e70eb712028a84045d285687404fff4d","seq":5,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"slot.policy_set","v":1}', '\xa6fecbda4c7c1b9a7d9480e9837bd07bdaffb089f1eaf42cf7172366002b2aa1', NULL, 'slot.policy_set', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.314Z', 2, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.314Z","op":2,"prev_hash":"a6fecbda4c7c1b9a7d9480e9837bd07bdaffb089f1eaf42cf7172366002b2aa1","seq":6,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"schema.switched","v":1}', '\xe03b6ed78bf1207005640ace809f61013b03ba6f684175825edd5ea34c36695a', NULL, 'schema.switched', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.314Z', 2, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.355Z","prev_hash":"e03b6ed78bf1207005640ace809f61013b03ba6f684175825edd5ea34c36695a","seq":7,"type":"principal.registered","v":1}', '\x4f695d39e2f5cd8e1aebdae304e14b6a3a64937afddb6996453e8c7325ff6350', NULL, 'principal.registered', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.355Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH","at":"2026-12-11T09:12:56.360Z","prev_hash":"4f695d39e2f5cd8e1aebdae304e14b6a3a64937afddb6996453e8c7325ff6350","seq":8,"type":"principal.registered","v":1}', '\x6dc97b6fff83c3fba6f9558212b7562b52bb160b63b573377350a49b29ca62f5', NULL, 'principal.registered', 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', '2026-12-11T09:12:56.360Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.363Z","prev_hash":"6dc97b6fff83c3fba6f9558212b7562b52bb160b63b573377350a49b29ca62f5","seq":9,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x174bfd7a769035291842460f1b7044ccfefb512fc02055d25cd77d5b6f7061d3', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.363Z', 9, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.363Z","op":9,"prev_hash":"174bfd7a769035291842460f1b7044ccfefb512fc02055d25cd77d5b6f7061d3","seq":10,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\xff317fcffb4534008d15d26ac7b595ce51e90572ce72ac215b76e2a055336e5c', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.363Z', 9, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.363Z","op":9,"prev_hash":"ff317fcffb4534008d15d26ac7b595ce51e90572ce72ac215b76e2a055336e5c","seq":11,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\x38b38fd17300e08c9963eaea98c8005457b94c2ffb413b8d8aaa7618164ac2c0', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.363Z', 9, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_1EB862TA9K94ADEDB1E8QJXMCS', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.363Z","op":9,"prev_hash":"38b38fd17300e08c9963eaea98c8005457b94c2ffb413b8d8aaa7618164ac2c0","seq":12,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\xb50c96680ff9d576c58bae97f15bdbfc3e740e28f9050bc0756515e708d36e2d', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.363Z', 9, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.393Z","prev_hash":"b50c96680ff9d576c58bae97f15bdbfc3e740e28f9050bc0756515e708d36e2d","seq":13,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x88020af809caa8d544688d87ace4493258cf588c8d1fd04f16b6a877d3176aa3', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.393Z', 13, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.393Z","op":13,"prev_hash":"88020af809caa8d544688d87ace4493258cf588c8d1fd04f16b6a877d3176aa3","seq":14,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\xb1c3bc294ca4226bd9c5034fe8ea29cd298b8c1677ac68ce9b8c4cb3964976a8', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.393Z', 13, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.393Z","op":13,"prev_hash":"b1c3bc294ca4226bd9c5034fe8ea29cd298b8c1677ac68ce9b8c4cb3964976a8","seq":15,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xf6f5bff38b67b3d81df7104ea28a6bee903dc48e55b550eac56bc2f3ee3baf91', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.393Z', 13, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.393Z","op":13,"prev_hash":"f6f5bff38b67b3d81df7104ea28a6bee903dc48e55b550eac56bc2f3ee3baf91","seq":16,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\xeb544f066167deb5a5186807eb41c26903a3fbe68324aea0b9c8263550b70c7c', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.393Z', 13, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.406Z","prev_hash":"eb544f066167deb5a5186807eb41c26903a3fbe68324aea0b9c8263550b70c7c","seq":17,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x9929ef549a75f5f55001c206dd4e54a34e63529e76e0a510ce9bfe4a37947764', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.406Z', 17, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.406Z","op":17,"prev_hash":"9929ef549a75f5f55001c206dd4e54a34e63529e76e0a510ce9bfe4a37947764","seq":18,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\xb9a154419a82bcbd55f26c2b2401943ee5924f59da640b14b41ad4c8ec441ec8', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.406Z', 17, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.406Z","op":17,"prev_hash":"b9a154419a82bcbd55f26c2b2401943ee5924f59da640b14b41ad4c8ec441ec8","seq":19,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xd36f8bb5dbc27d0bc9018b6c6134dd46759d4dc8267561a1097dd1726e1a3e40', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.406Z', 17, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_SVER91CPF8VDJH2A66HF7N1H56', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.406Z","op":17,"prev_hash":"d36f8bb5dbc27d0bc9018b6c6134dd46759d4dc8267561a1097dd1726e1a3e40","seq":20,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\xea0db5fe3124a4f5984416517377f4e1052034baa6dec260c250131117898f24', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.406Z', 17, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.418Z","prev_hash":"ea0db5fe3124a4f5984416517377f4e1052034baa6dec260c250131117898f24","seq":21,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\xd7c0397cd0540142b04ca4607c67fe0b28875bb8c6a226c90efa714a6fca4296', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.418Z', 21, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.418Z","op":21,"prev_hash":"d7c0397cd0540142b04ca4607c67fe0b28875bb8c6a226c90efa714a6fca4296","seq":22,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x551ea78677beb6c4bbc18ca826f09e7a95d206b7bab86deea313dc62d391d0d4', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.418Z', 21, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.418Z","op":21,"prev_hash":"551ea78677beb6c4bbc18ca826f09e7a95d206b7bab86deea313dc62d391d0d4","seq":23,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\x52f03f3b0d94de6b196592cf3ad4b4d309dfe958f64bd2fe3c4aca1623a7c579', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.418Z', 21, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_1EB862TA9K94ADEDB1E8QJXMCS', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.418Z","op":21,"prev_hash":"52f03f3b0d94de6b196592cf3ad4b4d309dfe958f64bd2fe3c4aca1623a7c579","seq":24,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\x026c26ffb44d29406a0b7df2aa26202b195fd55137ac4b1ee32fa5398bb31a39', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.418Z', 21, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.435Z","prev_hash":"026c26ffb44d29406a0b7df2aa26202b195fd55137ac4b1ee32fa5398bb31a39","seq":25,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x963390b413fdaf043c1ba31c14e06b069939bd7266b4592dbb5673db7bc4ab50', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.435Z', 25, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.435Z","op":25,"prev_hash":"963390b413fdaf043c1ba31c14e06b069939bd7266b4592dbb5673db7bc4ab50","seq":26,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x7a421d313b045a25b82992f7e94374b6d85d534cf3ef1c0fdfd41b60a1153344', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.435Z', 25, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.435Z","op":25,"prev_hash":"7a421d313b045a25b82992f7e94374b6d85d534cf3ef1c0fdfd41b60a1153344","seq":27,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xe94d81b07c55ba12b7b2e0f3543e1b893c0e25ec4b6b0ebb189094a6a0921d9d', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.435Z', 25, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_SVER91CPF8VDJH2A66HF7N1H56', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.435Z","op":25,"prev_hash":"e94d81b07c55ba12b7b2e0f3543e1b893c0e25ec4b6b0ebb189094a6a0921d9d","seq":28,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\xd5b896104863d34dd14963cdf3fd282c0b4b6f3c4484448bf9985938dae48a66', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.435Z', 25, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.449Z","prev_hash":"d5b896104863d34dd14963cdf3fd282c0b4b6f3c4484448bf9985938dae48a66","seq":29,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x9d9a280cf3c2b76dafd8c5b5bcfb5e48504e20638470f9254e25d6c3618e8c92', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.449Z', 29, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.449Z","op":29,"prev_hash":"9d9a280cf3c2b76dafd8c5b5bcfb5e48504e20638470f9254e25d6c3618e8c92","seq":30,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\xcbc63604073a2cc8273487c0b078247d8227a9881f2a24d1dab78891542a4aa2', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.449Z', 29, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.449Z","op":29,"prev_hash":"cbc63604073a2cc8273487c0b078247d8227a9881f2a24d1dab78891542a4aa2","seq":31,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xa1c53059d6cf3fe7b44e575ee4612ec7e787c0bcfc9dd248dd6e793d87141a28', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.449Z', 29, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_4QDJDT40S3KP67P4W4KEG42282', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.449Z","op":29,"prev_hash":"a1c53059d6cf3fe7b44e575ee4612ec7e787c0bcfc9dd248dd6e793d87141a28","seq":32,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\x1df764eea61c505b4e26ba09a9b28227538c632e6e12ff0dee5ed2db59c43a20', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.449Z', 29, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.459Z","prev_hash":"1df764eea61c505b4e26ba09a9b28227538c632e6e12ff0dee5ed2db59c43a20","seq":33,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x32d6ab84456d6344e6210269f225bf6e5ea1b9b6ce240e99925dd2735217199b', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.459Z', 33, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.459Z","op":33,"prev_hash":"32d6ab84456d6344e6210269f225bf6e5ea1b9b6ce240e99925dd2735217199b","seq":34,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x67fa25a806b4b6d25b61c0cf6b53da679497ecb361e0f592795db00e94884bec', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.459Z', 33, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.459Z","op":33,"prev_hash":"67fa25a806b4b6d25b61c0cf6b53da679497ecb361e0f592795db00e94884bec","seq":35,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xe4db55d1e9ecd9d27840acff3125ce5df2a96011f261374e8d869d7de5048c37', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.459Z', 33, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_4QDJDT40S3KP67P4W4KEG42282', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.459Z","op":33,"prev_hash":"e4db55d1e9ecd9d27840acff3125ce5df2a96011f261374e8d869d7de5048c37","seq":36,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\x2697c36b10675f3a27d762e46a54c986be6ca3535992f4fd2c06d7e9d5a5f4f8', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.459Z', 33, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.470Z","prev_hash":"2697c36b10675f3a27d762e46a54c986be6ca3535992f4fd2c06d7e9d5a5f4f8","seq":37,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x41c17718a5243b58e8f8b291dc2f3fb4b35a0102422db4206d2e2b670fafd67c', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.470Z', 37, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.470Z","op":37,"prev_hash":"41c17718a5243b58e8f8b291dc2f3fb4b35a0102422db4206d2e2b670fafd67c","seq":38,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x2f4338f1f3fc536f180a5359efe74fb1236537d03cd65b58b13c0e2d622d8288', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.470Z', 37, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.470Z","op":37,"prev_hash":"2f4338f1f3fc536f180a5359efe74fb1236537d03cd65b58b13c0e2d622d8288","seq":39,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\x7ee64cc6dfc4cb774bc4e10ad2d3671f8428fa70c303ed3faea2a6f760dc9e2a', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.470Z', 37, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_4QDJDT40S3KP67P4W4KEG42282', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.470Z","op":37,"prev_hash":"7ee64cc6dfc4cb774bc4e10ad2d3671f8428fa70c303ed3faea2a6f760dc9e2a","seq":40,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\x541ff415938118c82286a980ff5a1c55b3fc0f12c42eaebc11487cd642fcb87c', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.470Z', 37, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.482Z","prev_hash":"541ff415938118c82286a980ff5a1c55b3fc0f12c42eaebc11487cd642fcb87c","seq":41,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\xee5b414feacba79750b9a963cb1976dbbf3a167ba387a6d3521afabeb327304c', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.482Z', 41, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.482Z","op":41,"prev_hash":"ee5b414feacba79750b9a963cb1976dbbf3a167ba387a6d3521afabeb327304c","seq":42,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\xa25cdc24b2568f0d645a479f84500e5eaba5513b29b92a7a202b020e9367969b', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.482Z', 41, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.482Z","op":41,"prev_hash":"a25cdc24b2568f0d645a479f84500e5eaba5513b29b92a7a202b020e9367969b","seq":43,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xbd67ffdbf56c7d96e19deacb80f4a79ac5b2c49ac3fa699e2fdb9753147f3211', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.482Z', 41, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.482Z","op":41,"prev_hash":"bd67ffdbf56c7d96e19deacb80f4a79ac5b2c49ac3fa699e2fdb9753147f3211","seq":44,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.derived","v":1}', '\xd8ee9ada75a3c40f8799d3681e1a769bc72b22ddf2c9ff3bad8f5fecddd1f117', NULL, 'write.derived', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.482Z', 41, 'sl_RJG6MTEXA2TAX5ZV', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_3Q34V4XQ8K966XW1Z93ZM6N4B0","at":"2026-12-11T09:12:56.493Z","prev_hash":"d8ee9ada75a3c40f8799d3681e1a769bc72b22ddf2c9ff3bad8f5fecddd1f117","seq":45,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\xdbd564a96bd5ac824bbf667c2f49b60e892845c31e08539693992207f6d2a046', NULL, 'write.head', 'ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', '2026-12-11T09:12:56.493Z', 45, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_3Q34V4XQ8K966XW1Z93ZM6N4B0","at":"2026-12-11T09:12:56.493Z","op":45,"prev_hash":"dbd564a96bd5ac824bbf667c2f49b60e892845c31e08539693992207f6d2a046","seq":46,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x3bcf2dca6aa200571afce6a34e57ac06f3d22862b096c124d36ffde23f6bca72', NULL, 'source.recorded', 'ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', '2026-12-11T09:12:56.493Z', 45, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_3Q34V4XQ8K966XW1Z93ZM6N4B0","at":"2026-12-11T09:12:56.493Z","op":45,"prev_hash":"3bcf2dca6aa200571afce6a34e57ac06f3d22862b096c124d36ffde23f6bca72","seq":47,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\x4c1ca301a78a360642f7e1f7d4be066b51684ac0c8b1943bed9811aa9ffb8bab', NULL, 'write.base', 'ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', '2026-12-11T09:12:56.493Z', 45, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_3Q34V4XQ8K966XW1Z93ZM6N4B0","at":"2026-12-11T09:12:56.493Z","op":45,"prev_hash":"4c1ca301a78a360642f7e1f7d4be066b51684ac0c8b1943bed9811aa9ffb8bab","seq":48,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"item.created","v":1}', '\xaae85673877f5d14b5ebd011f2d11532214cda411de13630890cf8b3b17c8745', NULL, 'item.created', 'ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', '2026-12-11T09:12:56.493Z', 45, 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.508Z","prev_hash":"aae85673877f5d14b5ebd011f2d11532214cda411de13630890cf8b3b17c8745","seq":49,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\xe878ef2ccacc7ee3f7193672c1f18652fc716d52f0ba8a32c2fa2b67582f5a09', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.508Z', 49, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.508Z","op":49,"prev_hash":"e878ef2ccacc7ee3f7193672c1f18652fc716d52f0ba8a32c2fa2b67582f5a09","seq":50,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\xe9ca3b50a2865f33ebb946c50990af402fe61d8ec523d77797e50f01690cd4f6', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.508Z', 49, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.508Z","op":49,"prev_hash":"e9ca3b50a2865f33ebb946c50990af402fe61d8ec523d77797e50f01690cd4f6","seq":51,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xa3e523a65e02fbd315eb59537a50f67c6bb71df15151c9c621ca47ba416a0e04', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.508Z', 49, 'sl_RJG6MTEXA2TAX5ZV', 't4', 'r_5ETE8QMC64YGAEQ6H8M07SQGZY', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.519Z","prev_hash":"a3e523a65e02fbd315eb59537a50f67c6bb71df15151c9c621ca47ba416a0e04","seq":52,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\xa8b1e1a04307954cfb51a9cf4a4ad066d7c66879426703d7cdbe992029aef157', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.519Z', 52, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.519Z","op":52,"prev_hash":"a8b1e1a04307954cfb51a9cf4a4ad066d7c66879426703d7cdbe992029aef157","seq":53,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x025dac130f4a36d066429994d949c9b8ad3b544138e0da25c0cec26c29534433', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.519Z', 52, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.519Z","op":52,"prev_hash":"025dac130f4a36d066429994d949c9b8ad3b544138e0da25c0cec26c29534433","seq":54,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xdc7f00a397b068550aa9479356d200257bd887c5236f7a85f90789e8444f7d44', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.519Z', 52, 'sl_RJG6MTEXA2TAX5ZV', 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.532Z","prev_hash":"dc7f00a397b068550aa9479356d200257bd887c5236f7a85f90789e8444f7d44","seq":55,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x5b80b3bbc420aebf45a4253fab664a9eb8b4dbf84cd458dd0735bae131179b10', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.532Z', 55, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.532Z","op":55,"prev_hash":"5b80b3bbc420aebf45a4253fab664a9eb8b4dbf84cd458dd0735bae131179b10","seq":56,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x3db8a7a0d4236b7b875000146c2c3a8e410132ba3638e2bd2b13719bc8a6e8c5', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.532Z', 55, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.532Z","op":55,"prev_hash":"3db8a7a0d4236b7b875000146c2c3a8e410132ba3638e2bd2b13719bc8a6e8c5","seq":57,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\x47b1f82f1e8627891379d496ee34c91d9c8693e10eaf5b4482b4e351ccc07264', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.532Z', 55, 'sl_RJG6MTEXA2TAX5ZV', 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.547Z","prev_hash":"47b1f82f1e8627891379d496ee34c91d9c8693e10eaf5b4482b4e351ccc07264","seq":58,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x846178cc5706b966382818f30799c5fc6535058eb306ceb46e15c794d5406c92', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.547Z', 58, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.547Z","op":58,"prev_hash":"846178cc5706b966382818f30799c5fc6535058eb306ceb46e15c794d5406c92","seq":59,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x29ea3e29be954158626836c41c267bd44903b4fecd430a92b4f1c66e6b654bb0', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.547Z', 58, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.547Z","op":58,"prev_hash":"29ea3e29be954158626836c41c267bd44903b4fecd430a92b4f1c66e6b654bb0","seq":60,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xe25f4a274911df605cd5292e1be7e013b48e084f4247e8e8385ce46a0ab8c3e7', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.547Z', 58, 'sl_RJG6MTEXA2TAX5ZV', 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.547Z","op":58,"prev_hash":"e25f4a274911df605cd5292e1be7e013b48e084f4247e8e8385ce46a0ab8c3e7","seq":61,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"item.created","v":1}', '\x4cb090a4d6715e6e1d98863187bc77f4e1b3be210fc1e9ca373ca55ff0ea3d59', NULL, 'item.created', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.547Z', 58, 'sl_RJG6MTEXA2TAX5ZV', 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.565Z","prev_hash":"4cb090a4d6715e6e1d98863187bc77f4e1b3be210fc1e9ca373ca55ff0ea3d59","seq":62,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\x808508c1d76c4b2f7a9baf66a14d38f90ae6226958372d7938dccf25f95082aa', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.565Z', 62, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.565Z","op":62,"prev_hash":"808508c1d76c4b2f7a9baf66a14d38f90ae6226958372d7938dccf25f95082aa","seq":63,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\xa868700ccc6f29a438aa675b793f8778eb93e28f04643875c37f8e76546f05fc', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.565Z', 62, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.565Z","op":62,"prev_hash":"a868700ccc6f29a438aa675b793f8778eb93e28f04643875c37f8e76546f05fc","seq":64,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x7e62bdd4c4d0efd1f8e879824c5b91ba9a347c61e66750a7a69b62327fe6c5c7', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.565Z', 62, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.565Z","op":62,"prev_hash":"7e62bdd4c4d0efd1f8e879824c5b91ba9a347c61e66750a7a69b62327fe6c5c7","seq":65,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xd43a12440d115781927cb50d11bba119eff2ba96fc97f460f83d2b07f87213c9', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.565Z', 62, 'sl_RJG6MTEXA2TAX5ZV', 't3', 'r_PJVWEED97H95CSHF6458XANVTE', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.565Z","op":62,"prev_hash":"d43a12440d115781927cb50d11bba119eff2ba96fc97f460f83d2b07f87213c9","seq":66,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\x1894d8d42eec258a5cbbb8502a2f5ac628a85030f15c2f6d336b2018c54ecb72', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.565Z', 62, 'sl_RJG6MTEXA2TAX5ZV', 't3', 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.576Z","prev_hash":"1894d8d42eec258a5cbbb8502a2f5ac628a85030f15c2f6d336b2018c54ecb72","seq":67,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.head","v":1}', '\xd395ef2f77b795c7e38c121988c1e5495a15dd838562058d09becfc3821c9d24', NULL, 'write.head', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.576Z', 67, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.576Z","op":67,"prev_hash":"d395ef2f77b795c7e38c121988c1e5495a15dd838562058d09becfc3821c9d24","seq":68,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"source.recorded","v":1}', '\x6324a3dba16b7032ea5d57c07f6048d2a4f61958f6c6816cb48263eadc615ca5', NULL, 'source.recorded', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.576Z', 67, 'sl_RJG6MTEXA2TAX5ZV', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_MPC86KWQN5Z83ZRMMT2MF73E1Z","at":"2026-12-11T09:12:56.576Z","op":67,"prev_hash":"6324a3dba16b7032ea5d57c07f6048d2a4f61958f6c6816cb48263eadc615ca5","seq":69,"slot":"sl_RJG6MTEXA2TAX5ZV","type":"write.base","v":1}', '\xe828837537966d104f4564dca657a9d840d928ede4dd3750b45d32abe6b38a90', NULL, 'write.base', 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', '2026-12-11T09:12:56.576Z', 67, 'sl_RJG6MTEXA2TAX5ZV', 't3', 'r_PJVWEED97H95CSHF6458XANVTE', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '6');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_55R4H9ZB5718RR546RVWBJ6PGX');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_5P6JEQYN9J22CHQ3', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_36HSQ7W80S761GEN', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_CD9C4DHQ67FHVEF8', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_PEXJ4RSNY7GCKHYN', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_PEXJ4RSNY7GCKHYN', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_PEXJ4RSNY7GCKHYN', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_PEXJ4RSNY7GCKHYN', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_KPDYJEMKEWVT19K1', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_KPDYJEMKEWVT19K1', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_KPDYJEMKEWVT19K1', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_KPDYJEMKEWVT19K1', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_KPDYJEMKEWVT19K1', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_KPDYJEMKEWVT19K1', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_PEXJ4RSNY7GCKHYN', 'conflict', 'sl_RJG6MTEXA2TAX5ZV', 't1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_KPDYJEMKEWVT19K1', 'awaiting_confirmation', 'sl_RJG6MTEXA2TAX5ZV', 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 'open', NULL, 58, false);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_5ETE8QMC64YGAEQ6H8M07SQGZY', 't1', 'r_1EB862TA9K94ADEDB1E8QJXMCS', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_1EB862TA9K94ADEDB1E8QJXMCS', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_1EB862TA9K94ADEDB1E8QJXMCS', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_CPEFC3AZJWZ0A0X5', 1, 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', NULL, '2026-12-11T09:12:56.586Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_S030MQ2J7WP6GYYP', 2, 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', NULL, '2026-12-11T09:12:56.596Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-11"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_ZSXJXTJX7KZ0YJ3B', 3, 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', NULL, '2026-12-11T09:12:56.602Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_DAV1HNTEP87YD4KJ', 4, 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', NULL, '2026-12-11T09:12:56.608Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_0Z61E0VXC90KJZKS', 5, 'ci_MPC86KWQN5Z83ZRMMT2MF73E1Z', NULL, '2026-12-11T09:12:56.614Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_K6H87RPJ4MCKK7J0', 6, 'ci_3Q34V4XQ8K966XW1Z93ZM6N4B0', NULL, '2026-12-11T09:12:56.620Z', 67, 'history', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_1EB862TA9K94ADEDB1E8QJXMCS"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_ERYX9AMZ5Y9VP6KV', 7, 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', NULL, '2026-12-11T09:12:56.627Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_V27BKNVWS54PQ2S8', 8, 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', NULL, '2026-12-11T09:12:56.632Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_QE81B8P9D53N5H2H', 9, 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', NULL, '2026-12-11T09:12:56.638Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_KZRDE8FKY3NM9542', 10, 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', NULL, '2026-12-11T09:12:56.643Z', 67, 'query', false, false, 'sl_RJG6MTEXA2TAX5ZV', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_202YDK9PF5XF797E', 11, 'u_SED3YMS2FXW8GQ4ZADQ3FJ7GJH', NULL, '2026-12-11T09:12:56.655Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_CPEFC3AZJWZ0A0X5', 0, 't1', 'r_4QDJDT40S3KP67P4W4KEG42282', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_CPEFC3AZJWZ0A0X5', 1, 't1', 'r_1EB862TA9K94ADEDB1E8QJXMCS', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_CPEFC3AZJWZ0A0X5', 2, 't1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_S030MQ2J7WP6GYYP', 0, 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ZSXJXTJX7KZ0YJ3B', 0, 't3', 'r_PJVWEED97H95CSHF6458XANVTE', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ZSXJXTJX7KZ0YJ3B', 1, 't3', 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DAV1HNTEP87YD4KJ', 0, 't4', 'r_5ETE8QMC64YGAEQ6H8M07SQGZY', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0Z61E0VXC90KJZKS', 0, 't5', 'p_5P6JEQYN9J22CHQ3', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0Z61E0VXC90KJZKS', 1, 't5', 'p_CD9C4DHQ67FHVEF8', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_K6H87RPJ4MCKK7J0', 0, 't1', 'r_1EB862TA9K94ADEDB1E8QJXMCS', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ERYX9AMZ5Y9VP6KV', 0, 't1', 'r_4QDJDT40S3KP67P4W4KEG42282', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ERYX9AMZ5Y9VP6KV', 1, 't1', 'r_1EB862TA9K94ADEDB1E8QJXMCS', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ERYX9AMZ5Y9VP6KV', 2, 't1', 'r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_V27BKNVWS54PQ2S8', 0, 't3', 'r_PJVWEED97H95CSHF6458XANVTE', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_V27BKNVWS54PQ2S8', 1, 't3', 'r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_QE81B8P9D53N5H2H', 0, 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_KZRDE8FKY3NM9542', 0, 't2', 'e_NEW6S2K1NBNZGJESKZFS806DJG', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('3082145b9b544a3a6ad3d6b8945c86201ceca648c603f0a5895b7f98facc4ea1', 2, '2026-12-11T09:12:56.314Z', NULL);
INSERT INTO public.request_keys VALUES ('31bdd483e18614bb0565dd359301878ac17880c8d5978b4960c86ea2892e52c2', 9, '2026-12-11T09:12:56.363Z', NULL);
INSERT INTO public.request_keys VALUES ('3f81cb1862d02e95e12e1b9b42eb4dccd0ec8f5311aea6cff7bd7e5f2e1b8431', 13, '2026-12-11T09:12:56.393Z', NULL);
INSERT INTO public.request_keys VALUES ('b9b5a96a5fec5a2072f68d8d1192caa67758db3722cab24ec07fdf5b14ede0de', 17, '2026-12-11T09:12:56.406Z', NULL);
INSERT INTO public.request_keys VALUES ('2c149fc4d5b42256f57cb093d550dfa1a81ef712cf65a18690797656f0e714f4', 21, '2026-12-11T09:12:56.418Z', NULL);
INSERT INTO public.request_keys VALUES ('c133b2c5e049b573f93730d0a8ce8c5835d1f4a06b0303688af4d4cf4489db70', 25, '2026-12-11T09:12:56.435Z', NULL);
INSERT INTO public.request_keys VALUES ('cb335518baccf732f9501138655aa159b70af5a6157e3262962b293ff5e978de', 29, '2026-12-11T09:12:56.449Z', NULL);
INSERT INTO public.request_keys VALUES ('be8630d51fc4ab7c2efe24dcbe9a4675badc5654f77acb370fabb6602843e644', 33, '2026-12-11T09:12:56.459Z', NULL);
INSERT INTO public.request_keys VALUES ('146f98e05ff0e2e8ed0e7ec4e4e990a2ba1f40011b1f8f2452be7220d97a9774', 37, '2026-12-11T09:12:56.470Z', NULL);
INSERT INTO public.request_keys VALUES ('1ef13b3d72ac378bf7d3a12f9fd9195a6b94bec549ab898c4664ab89bf44c7fe', 41, '2026-12-11T09:12:56.482Z', NULL);
INSERT INTO public.request_keys VALUES ('c8ca5e22ff6594a5aba2a4d2bae2f7d21c91f426cdf41603a246f2eb51f56e6b', 45, '2026-12-11T09:12:56.493Z', NULL);
INSERT INTO public.request_keys VALUES ('8821dfd13f429bb52289aaa2c0656e1607092fe7c1a0edfc78b4828ce555a92d', 49, '2026-12-11T09:12:56.508Z', NULL);
INSERT INTO public.request_keys VALUES ('5cf6903c25e028c0009c37c439260dc9a3d14ec49108a8b7685a2be7a2bc5911', 52, '2026-12-11T09:12:56.519Z', NULL);
INSERT INTO public.request_keys VALUES ('5a69c37815e4bde825dadf67c6f1c8d3f0f40b477d534552c2152f9b7a6397fb', 55, '2026-12-11T09:12:56.532Z', NULL);
INSERT INTO public.request_keys VALUES ('841f2b1ce5580435fcd5049c69abe605ff469aaa0627e8f279f8d4f4f9b609d6', 58, '2026-12-11T09:12:56.547Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_1EB862TA9K94ADEDB1E8QJXMCS', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_SVER91CPF8VDJH2A66HF7N1H56', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_4QDJDT40S3KP67P4W4KEG42282', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_5ETE8QMC64YGAEQ6H8M07SQGZY', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_PJVWEED97H95CSHF6458XANVTE', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_RJG6MTEXA2TAX5ZV', 1, 3, 'd_R4D6JZFJ1ZGN8F64', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_RJG6MTEXA2TAX5ZV', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_FC2GWRHZFTXBPSKD', 'user_message', 'user_stated', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (14, 's_P89909AA5WX4EDKD', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (18, 's_ZX80RJ5EKZ1FYF22', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (22, 's_ZSDGNM2JX1WRA578', 'user_message', 'user_stated', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (26, 's_JMJ4XNRR2ZTYT216', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (30, 's_0A5T8T40XDQCEVJG', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (34, 's_YP5MKW2A8CDGHCAA', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (38, 's_CH8JNKDV9SH7H9PX', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (42, 's_P4ZPWD54H805M1G8', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (46, 's_D7QKE9XCV7150WWZ', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (50, 's_SBHNF7MMSP25FHCW', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (53, 's_1WX9CSX0BD6W5DWK', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (56, 's_1E0TWH9TJKW2803J', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (59, 's_MYDWWWK7WXHQFQGV', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (63, 's_ARQRPY2YHHYGXC1W', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (64, 's_9CTTSSNNRE3ATW2Q', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');
INSERT INTO public.sources VALUES (68, 's_4YGT5W98M7W9FPN9', 'api_call', 'agent_inferred', 'sl_RJG6MTEXA2TAX5ZV', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_1EB862TA9K94ADEDB1E8QJXMCS', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_SVER91CPF8VDJH2A66HF7N1H56', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_4QDJDT40S3KP67P4W4KEG42282', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_1EB862TA9K94ADEDB1E8QJXMCS', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_1EB862TA9K94ADEDB1E8QJXMCS', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_SVER91CPF8VDJH2A66HF7N1H56', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SVER91CPF8VDJH2A66HF7N1H56', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SVER91CPF8VDJH2A66HF7N1H56', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_1EB862TA9K94ADEDB1E8QJXMCS', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_1EB862TA9K94ADEDB1E8QJXMCS', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SVER91CPF8VDJH2A66HF7N1H56', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4QDJDT40S3KP67P4W4KEG42282', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4QDJDT40S3KP67P4W4KEG42282', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4QDJDT40S3KP67P4W4KEG42282', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_4QDJDT40S3KP67P4W4KEG42282', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4QDJDT40S3KP67P4W4KEG42282', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_31SRE8M3CEQFJT5NJY4GWJ3TBZ', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NEW6S2K1NBNZGJESKZFS806DJG', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_0G5Y70W8HDQMHGBV1N8G6GJ26H', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_PJVWEED97H95CSHF6458XANVTE', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_PJVWEED97H95CSHF6458XANVTE', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_PJVWEED97H95CSHF6458XANVTE', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_0G5Y70W8HDQMHGBV1N8G6GJ26H', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_PJVWEED97H95CSHF6458XANVTE', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_PJVWEED97H95CSHF6458XANVTE', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_5ETE8QMC64YGAEQ6H8M07SQGZY', false, 'half of lunch', 'r_1EB862TA9K94ADEDB1E8QJXMCS', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_5ETE8QMC64YGAEQ6H8M07SQGZY', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_5ETE8QMC64YGAEQ6H8M07SQGZY', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_1EB862TA9K94ADEDB1E8QJXMCS');


--
-- Data for Name: task_cursors; Type: TABLE DATA; Schema: public; Owner: -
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
-- PostgreSQL database dump complete
--

\unrestrict csfTZlADo1arc7Cn4crsDSvlbMYkJBzUyLuV5LiXjx2ESVDvWeCGSKJ5mBD8eLh

