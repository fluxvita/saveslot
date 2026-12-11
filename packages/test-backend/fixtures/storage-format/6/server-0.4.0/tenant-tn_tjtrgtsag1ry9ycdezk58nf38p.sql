--
-- PostgreSQL database dump
--

\restrict I5zooeLUbIFkGjA199oCMOMFXjB1jpQljB3gruLQgvRSMEghguW6mb0r4wFT8VY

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

INSERT INTO public.base_sources VALUES (11, 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SBQRMD46B21M8E2PWRKF83VXK8', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SBQRMD46B21M8E2PWRKF83VXK8', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_SBQRMD46B21M8E2PWRKF83VXK8', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_SBQRMD46B21M8E2PWRKF83VXK8', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_SBQRMD46B21M8E2PWRKF83VXK8', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_MX6FW421KZR79KC44JFJ4SQBSF', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_MX6FW421KZR79KC44JFJ4SQBSF', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_S5JM2HPKNE907RGW6GR8M8J251', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_S5JM2HPKNE907RGW6GR8M8J251', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_S5JM2HPKNE907RGW6GR8M8J251', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9HE37G235YFMJY9VTMYME5HDWZ', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9HE37G235YFMJY9VTMYME5HDWZ', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9HE37G235YFMJY9VTMYME5HDWZ', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_S5JM2HPKNE907RGW6GR8M8J251', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_75A7VR6RCTTD7NW7', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_75A7VR6RCTTD7NW7', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_75A7VR6RCTTD7NW7', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_75A7VR6RCTTD7NW7', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_75A7VR6RCTTD7NW7', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_PTDCA8Q454Z0M44J', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_KQ3H8FQKD02V076Y', '2026-11-02', 86, 2, 41);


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

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_KQ3H8FQKD02V076Y', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_KQ3H8FQKD02V076Y', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_XS0B5HQ3MQA31K0E', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_KQ3H8FQKD02V076Y', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_XS0B5HQ3MQA31K0E', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_PTDCA8Q454Z0M44J', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_PTDCA8Q454Z0M44J', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_PTDCA8Q454Z0M44J', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_KQ3H8FQKD02V076Y', 1, 43);


--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.entity_keys VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', 't2', '["food"]', '{"f1":"food"}', 54, 55);


--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_S5JM2HPKNE907RGW6GR8M8J251', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_9HE37G235YFMJY9VTMYME5HDWZ', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'disputed', 'pi_2SXSVQFBS8JXDZWB', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'awaiting', 'pi_AVY42A95XRJ192ZM', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'r_SBQRMD46B21M8E2PWRKF83VXK8', 'ver', 37, 0, 'rd_5TFNWC6MH9TB4W0F');
INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'ver', 21, 0, 'rd_5TFNWC6MH9TB4W0F');
INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'ver', 41, 0, 'rd_5TFNWC6MH9TB4W0F');
INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'ver', 55, 0, 'rd_KQA7HSQWG3A01FY2');
INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'r_9HE37G235YFMJY9VTMYME5HDWZ', 'ver', 62, 0, 'rd_4ZC14QKXMSBQR0C4');
INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'r_S5JM2HPKNE907RGW6GR8M8J251', 'ver', 67, 0, 'rd_4ZC14QKXMSBQR0C4');
INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'r_MX6FW421KZR79KC44JFJ4SQBSF', 'ver', 49, 0, 'rd_A6XKFXXT93ECMWA3');
INSERT INTO public.last_read VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', '', 'sl_75A7VR6RCTTD7NW7', 'sv', 1, 0, 'rd_J5SF3X0W3BM114EE');
INSERT INTO public.last_read VALUES ('ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', '', 'sl_75A7VR6RCTTD7NW7', 'sv', 1, 0, 'rd_P6W8SZ9XZWVBY3C6');
INSERT INTO public.last_read VALUES ('ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', '', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'ver', 21, 0, 'rd_P6W8SZ9XZWVBY3C6');
INSERT INTO public.last_read VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', '', 'r_SBQRMD46B21M8E2PWRKF83VXK8', 'ver', 37, 0, 'rd_FY8CP0JXJEEM8ASB');
INSERT INTO public.last_read VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', '', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'ver', 21, 0, 'rd_FY8CP0JXJEEM8ASB');
INSERT INTO public.last_read VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', '', 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'ver', 41, 0, 'rd_FY8CP0JXJEEM8ASB');
INSERT INTO public.last_read VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', '', 'r_9HE37G235YFMJY9VTMYME5HDWZ', 'ver', 62, 0, 'rd_MW42EDEX0G01YD3P');
INSERT INTO public.last_read VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', '', 'r_S5JM2HPKNE907RGW6GR8M8J251', 'ver', 67, 0, 'rd_MW42EDEX0G01YD3P');
INSERT INTO public.last_read VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', '', 'sl_75A7VR6RCTTD7NW7', 'sv', 1, 0, 'rd_6RAWFNBK3831RJQW');
INSERT INTO public.last_read VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', '', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'ver', 55, 0, 'rd_6RAWFNBK3831RJQW');


--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_content VALUES (1, 'system', '{"kind":"system","principal":"system"}', '\xa2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'tenant', '{"event_format":1,"storage_format":6,"tenant_id":"tn_TJTRGTSAG1RY9YCDEZK58NF38P"}', '\x031f7e296051ff1e20e0a21a7528d4a5fd3ef0eb6d1ba383e799f18f958ad462', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (1, 'user', '{"kind":"user","principal":"u_GHSFBP7SWNMJCXGAVWD227RKW4"}', '\xe85cdf9356452c045db762dc807ddcc0a45e9878297144cc7b02b3c1a6728441', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'ctx', '{"now":"2026-12-11T09:12:56.864Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xfd5d12450bf3896989397b55dcf184bdcadf22faca360b4f707b80d7bfb0b715', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '\x6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'request_key', '{"key":"18bc152d1d2985feaa3037d2b46537269452892d438d851bb9d1345b521124ae"}', '\x1ad280b3905269fb1025c45d42736f5af8d6e119f047d26a6666cabcb12208bd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_W068QQ0JDGVJD1FB"}', '\x6fef30db883d187e40dc62bf06239adc0fb89da2de9e55b8b5e56a4f22d04126', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '\x7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_75A7VR6RCTTD7NW7","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '\xd448fe8cc7d6b196224b38abd3e140e3923d8e356e0bcdfc7a1601b7ce54eac3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (3, 'target', '{"draft_id":"d_W068QQ0JDGVJD1FB","outcome":"applied","target_version":1}', '\x4e08df5bf422539700c71cff9192e799cb495c2c17d89c727974602d97f5e28a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (4, 'target', '{"by":"auto","draft_id":"d_W068QQ0JDGVJD1FB","target_version":1}', '\xebcb85ce8366638d6b7c4fa7ac2fb6037125a0069c4f69c243c955c3f489c067', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '\x41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (6, 'target', '{"draft_id":"d_W068QQ0JDGVJD1FB","rebuilt_tables":[],"to_version":1}', '\x74d931cf8ad550259ca5a3986a17f8c8ec02633804868bf4b3c4a59c91327f50', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'ctx', '{"now":"2026-12-11T09:12:56.881Z","ruleset_version":1}', '\x79e9e84f4544eeb75ec3b2f7961f51e2123351fb6e7fb07bf29d8e1003b7249e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'name', '{"name":"sample agent"}', '\x0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\xfbdfb498afbe47a03dcf0a5c37eb25bf64af22f1edb943e7fbec0409eb7f359c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'ctx', '{"now":"2026-12-11T09:12:56.883Z","ruleset_version":1}', '\xb3b0bd5a128e2d2e4941465cd4fd1a2884d147ad13f55977c4dd2de0b61aff4e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'name', '{"name":"another agent"}', '\x95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_Y4CPPBYXTNNWGDYS53V7EZTAAK","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '\xeaaa41b1bcc2460bc622c9fc80f46047eb60250f509d2b9bbc3ab61b8923c01f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.886Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x560013f9de2df835ec39c0821c1b9eaeaa45d48dc9920fc14ef72849870809c9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f2', '"45"', '\x2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/set/f3', '"lunch"', '\x861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_YE60CAVHP9VJ11JXKNQD1GYAGK","table":"t1"}', '\x80c96339f3b40787839c81403b21e4c57bb1f91f2feb7dcdc658109d6ac76ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (9, 'request_key', '{"key":"a8158e45504b0a2023d42feba0e98cc40bf955b02452adc8b95274ce3342ba4c"}', '\x05c9ba3a40a0d957a545659607a9390b7b7f20cf10526c6841c7c8e3b54b2270', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_M8NHVMQ1XDB3AHEB"}', '\xd5a7072288fbb1aa54c876e44e58230a1e36e6dec23b16aff5d05368a17834df', NULL, NULL, NULL, NULL);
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
INSERT INTO public.log_content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_YE60CAVHP9VJ11JXKNQD1GYAGK","sv":1,"table":"t1"}', '\xd208a61b5445a36e77c48186ab03d31deeca37eb262ec52edb18383d4efc093f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '\x527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'key', '{"values":["2026-11-02"]}', '\xcc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (12, 'target', '{"emptied":false,"partition":"p_KQ3H8FQKD02V076Y","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x1143149ffd766e9b4c51991d16f9408e3315e5fcbc9bffa96a56ace691b0f3ab', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.898Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x8b2019a0abded1f86f196838cbda458ba5f58271b2c3b9d34ecc14a644f6ffdf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', '\xbb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f2', '"30"', '\xf20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/set/f3', '"taxi"', '\x7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_ZDR6ZB806X9YG96AWX3P925W8P","table":"t1"}', '\xea7608450ce26135221218cf400aa5a71262743bce1064e649372312db0252ba', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (13, 'request_key', '{"key":"e497b91e32c917d5488c53b600f704d6a453938caf5ca6fdd15ac9d056cedfe6"}', '\x6013701fb0cb0fd8f89b678cd1fafcf18c4c19bfcd09dce41e2f7f8c92c2381d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', '\xd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_NTN83TGRQCJ1H4RZ"}', '\xf0e8274ca27364f55508a77e055a219489eb895879cf46df6da7c746f0caab9e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '\x96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '\x1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', '\xca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', '\xe05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '\x0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_ZDR6ZB806X9YG96AWX3P925W8P","sv":1,"table":"t1"}', '\x71234dbc3945bfefde6eee6daeb1534b01af53805f9d570966d1061d3ae4f1e4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '\x8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (16, 'target', '{"emptied":false,"partition":"p_KQ3H8FQKD02V076Y","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xa82a789f6d8fd7492f7a4553310497219eda29b8574efcf0082d560c97886964', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.907Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xf0c6db1f1495b5e10bc8c01cfcc5990a1af8fcefa838e987f343210cfa75b028', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', '\xd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f2', '"18"', '\x0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/set/f3', '"coffee"', '\x0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_Z31YR8DT1Q5WH5DP2G75E8NZ0R","table":"t1"}', '\xaa152f58c117436f98832e0fde0cfbac41c0164b54f8b733002d95ac6bf0b86b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (17, 'request_key', '{"key":"61225bb25877e3ad3aec7705b92354d59aac73a694a9f5ff2b0be4fb4d6d5b86"}', '\x3ae94b2244ca60e4a55ca6f4f6910908467584fb541d8fa1e3caf2ccfad4eb91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '\x6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RXQF4A833NP71WWT"}', '\x000c56a1a4a2fa39ba75db2b34e7d1d2b91c1e0e8b1c7f00e2b2fe24009630e7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '\x54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '\x751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '\x24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '\x4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '\x319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_Z31YR8DT1Q5WH5DP2G75E8NZ0R","sv":1,"table":"t1"}', '\x3f72b3c01d04e2f354d386239b254873eebd6b99656235a4b1313e33b797f6ba', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '\x2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'key', '{"values":["2026-11-03"]}', '\x197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (20, 'target', '{"emptied":false,"partition":"p_XS0B5HQ3MQA31K0E","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x3cd2d3604d2cdf024f90185717d1d0a5990b32b95df80d37ad1dae9e8234b7fe', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.916Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x4e6c76835ae4198609ec50b6a4eda0cc1f02a45b78c5e206b00a666ad0249a40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/set/f2', '"54"', '\x6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_YE60CAVHP9VJ11JXKNQD1GYAGK","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '\xa3209858c5786ec25e89a5dcca4218ce21d94819456fc24de705586545d95b1f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (21, 'request_key', '{"key":"46c9d30f7ea377e393e1111d1d77cbb362c2ab7d01d88d027887fb43825c82e0"}', '\x3db574cef45960a1b74225625438f93b448e12468ae6dc0dd0838baef0fd276c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_WMNKD18C1F6QK1DJ"}', '\xcb2523f8bac62b94a8370c44565619318750914eaa69637a77a98ccab86e5cb0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '\x09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '\x3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '\x4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '\x6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_YE60CAVHP9VJ11JXKNQD1GYAGK","sv":1,"table":"t1"}', '\x0879d47f391ea7291b5950f8c5daeddea4ae3384e341bb28bd05b8fd07b35527', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '\x39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (24, 'target', '{"emptied":false,"partition":"p_KQ3H8FQKD02V076Y","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xefa2ec28d3f02e2f61422432e9b044bfcd71225ba1db76cb8d3c2549aea08460', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.929Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x789a92eca6f23344b285fc88297776ad423b806a44cd4330a50e0bf8a9e84d25', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_Z31YR8DT1Q5WH5DP2G75E8NZ0R","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '\xb5a897fcf770d095209901d37f212aead944efeb6e81c802a9d02a1b129bfcf7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (25, 'request_key', '{"key":"4082fcf76840858043cebeb35c6326937d0e70603686d0d7571783c0a601e417"}', '\x884764099e125a0735824978445704f17c94639de53c094768da681fee876e75', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'request', '{"intent":"revoke","row":"r_Z31YR8DT1Q5WH5DP2G75E8NZ0R","table":"household.expenses","ver":"v17.0"}', '\xa881eaf8d4976dceaa33d276a805b6934131710d43087f21e1d14cecf30c21c4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RAN856N8410KEVBA"}', '\xa3017be698da55f66d4d698a57024b490a0cf8c78f0165df8fb4fa5eae09b82e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'op_sources', '[26]', '\x9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_Z31YR8DT1Q5WH5DP2G75E8NZ0R","sv":1,"table":"t1"}', '\x762b24996b0d7b6e54612e1cc58bfa7903e5f51d6ffc21a6ec391739a7b67de7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (28, 'target', '{"emptied":true,"partition":"p_XS0B5HQ3MQA31K0E","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\xe155db3a4b00b037f99161c44ac537bbcaa4d4bcdde25d4bee262385ec1d892c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.942Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x45ac84856dd899add67cfedf5d54dad8da41a26d265410cf9c19b45bcb88508a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', '\xba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f2', '"9"', '\x986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/set/f3', '"snack"', '\x176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_SBQRMD46B21M8E2PWRKF83VXK8","table":"t1"}', '\x499f174483f44e2e10563154c082a065d5e2d32f5c9981dd08315c9187f57491', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (29, 'request_key', '{"key":"5d0de4751eeb4d55a3a5d4d69ef24e7730030472b395d2366572086515261609"}', '\x9bfada5dce8286599175f775b1452ffa91c921e66a782fce11deb636d5fcd72c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '\x1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_B356FKYN1BWGFVA1"}', '\xd59d5501e49258ffc7acea8bc5c78d3d1b4bcab9d4f8023ae34d4dc975a6d379', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '\x44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '\x61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '\x79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '\x7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '\x75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_SBQRMD46B21M8E2PWRKF83VXK8","sv":1,"table":"t1"}', '\x5483807d59d10e147345b9bc63cc40c6bf8e7130295beacc3ac2e86311e00f2f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'key', '{"values":["2026-11-04"]}', '\x604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (32, 'target', '{"emptied":false,"partition":"p_PTDCA8Q454Z0M44J","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x4bfbb407505b9ce1eb88941029d136033dff381b316d36be0b133a98a375142f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.952Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xd20e4f1cb86910aec54207639f3ade750d5980736a379e178e8bf8b1c78b48ac', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_SBQRMD46B21M8E2PWRKF83VXK8","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '\x4503432139d05cafaec85a2b5c2fe062bde0d3d795548cf486d7dea225121923', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (33, 'request_key', '{"key":"3ba9c38cc066ea45103d21466922fa8a68452af332caa39cd76a68bcb96dc368"}', '\x9d1e1360ed0f1473bb7ea33ac56df56cd258d3fac75d53265627d09d9c9be06d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'request', '{"intent":"revoke","row":"r_SBQRMD46B21M8E2PWRKF83VXK8","table":"household.expenses","ver":"v29.0"}', '\xb05715a7b1baf985b2b37f3b57dc13452dc0f7904738c896794d8aaf2874590c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WHF00KSHBSG18165"}', '\x84d0f4271b68fb77591c63578a3d3e5ceb4f6604943321a5578be894f22b09f4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '\x2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'op_sources', '[34]', '\xcf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_SBQRMD46B21M8E2PWRKF83VXK8","sv":1,"table":"t1"}', '\x0bdb3df9797b55bfb9056a82736081e3cd53a804cb91bff3923c3a19bb91f964', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (36, 'target', '{"emptied":true,"partition":"p_PTDCA8Q454Z0M44J","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x116ab5b306c92147ce9ff9bd0e8efe569b1dcd0319fd813419fc9fba3525df09', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.965Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xf7904ba552245c53751a17c17219364cb303b6319063a5fbdbadaa58b267c761', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '\x79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_SBQRMD46B21M8E2PWRKF83VXK8","table":"t1"}', '\x792835ecf249fd1179088cdbaf541297a3ead6554a46e94cc8a4ad37bfb58329', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (37, 'request_key', '{"key":"bd3f4d011207cb0d3b4d72875f496b51ad4ec3b065bad8784463bb4a196d4af7"}', '\xee9647b636f1bea649aed0d65d01783c9657f43eec5e2a2076627c12d18627f0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_SBQRMD46B21M8E2PWRKF83VXK8","table":"household.expenses"}', '\x7298b0b7c967f66d0d9873b8f634beab0b405d4d75faf684fe8cc9e15da5f952', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_XA4KK3QKD4D2CHMM"}', '\x631a35ef16c2508c85c1a7c7a6b601666e8ae648f6f97902e06b5df727f1c6e5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '\x989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'op_sources', '[38]', '\x3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', '\xdcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_SBQRMD46B21M8E2PWRKF83VXK8","sv":1,"table":"t1"}', '\x0bdb3df9797b55bfb9056a82736081e3cd53a804cb91bff3923c3a19bb91f964', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', '\xf90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (40, 'target', '{"emptied":false,"partition":"p_PTDCA8Q454Z0M44J","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x3f5d5289a4696149ca4f78f8cae1a4ac897e2cf514bde02103db0d4bbc9f8879', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.979Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x264daa14ec955ff725dc2edcbe3129829ff954f1d27efc8b0ee36d623b9768ec', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/set/f2', '"32"', '\xca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_ZDR6ZB806X9YG96AWX3P925W8P","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '\x41e5535397ca655d9fc01319e164c769588266aad6043ec9575c49808b67cd22', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (41, 'request_key', '{"key":"94bb55dd28b82e370c6fe6bd7a0e5b6525f21cab17d6afef1831525a5457ef83"}', '\xbbedc79a8daaad248c1d1000fae21dab435f7ab112716984062b4c0a5905a396', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'request', '{"intent":"update","row":"r_ZDR6ZB806X9YG96AWX3P925W8P","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', '\xafc4446a24cde3193cb485f7a61103367aea5604471ae7fe7374ddb71cfe75b0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_PXT0GAYRABSCQY5G"}', '\xdc4631fd2fea49e835a4d95c36d108a319058f83727c0b6d871b7c3ea00bda65', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', '\xd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '\x1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '\x3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_ZDR6ZB806X9YG96AWX3P925W8P","sv":1,"table":"t1"}', '\x383160faace765b6bfa9e4ecc05c4425e3686e87d6b6c9c3230f68ca1a971bf1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', '\xa21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (44, 'target', '{"emptied":false,"partition":"p_KQ3H8FQKD02V076Y","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '\x1a08cc165c17d2ab084d0039ec15450fd6e62d33e065fca9092c1d6d3dc1480c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:56.992Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x7e367a692126874423431b66049281b22c84ed7a5cc5166fa7d0c1246ad8876d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/set/f2', '"35"', '\x4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_ZDR6ZB806X9YG96AWX3P925W8P","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '\x2a1acdccd11ff2217f3117d33de643036f00df3f67ef140ad85071c8eb250dd2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (45, 'request_key', '{"key":"402f5d8423255fdc7430fd2836dc6a2e62a66d94244ad246db3c6da9f1922d5e"}', '\x5bd62ac62f423f63a7ab8ac6d27dcbbca4728d87b569161c875781ad530eb18a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'request', '{"intent":"update","row":"r_ZDR6ZB806X9YG96AWX3P925W8P","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', '\xdc484d427e16ae68d009d47c6913ba460a9fc48cf72e2c294de8c23f1e02ca02', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ZYDGS2G3CPJS9WG1"}', '\x3acee60b7e91b9e972e8650ba2b225c056ecbcaa6627f996db12b6be226b0f37', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '\x0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', '\xec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', '\xb073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_ZDR6ZB806X9YG96AWX3P925W8P","sv":1,"table":"t1"}', '\x383160faace765b6bfa9e4ecc05c4425e3686e87d6b6c9c3230f68ca1a971bf1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '\x065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '\x0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '\x781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', '\xfae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (48, 'target', '{"item":"pi_2SXSVQFBS8JXDZWB","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_ZDR6ZB806X9YG96AWX3P925W8P","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '\x8954fd7df78b0fba81f486b37395d5eac9486a6ededfe09825abd04cfc83845b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:57.008Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x04d9e1a434f89f1519fd8cfa149ac4f1f7cc758b9d08d6889eef713d2826c1a9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_YE60CAVHP9VJ11JXKNQD1GYAGK","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '\x643c795142f30f849e114914463714c4cac360f502ffe538b3527393a1b2b8f6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f1', '"half of lunch"', '\xc41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/set/f2', '"r_YE60CAVHP9VJ11JXKNQD1GYAGK"', '\x24b10a0e4d30b2ebb4e00cde5801309da71575c5b84bd36aa53cf33b24a08faf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_MX6FW421KZR79KC44JFJ4SQBSF","table":"t4"}', '\xab1a87e4ed528990755206c3a66a7988c813a452095da7df836e37a674fc2f13', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (49, 'request_key', '{"key":"374d2441d9c7dd30ba2bba06326a08939be43a5f1eec4684ae48b274aa16183b"}', '\x18caf75a8c9f129af51c1d50fa3f7f71e4d451cbfc5cbd7035d84a6e621314f3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_YE60CAVHP9VJ11JXKNQD1GYAGK","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_YE60CAVHP9VJ11JXKNQD1GYAGK","note":"half of lunch"},"table":"household.refunds"}', '\x75f9216ea8c926c2605453cce7990eee3beaa86a3d830a537c1275d6d827b50b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_25176CRXMM1CW3J1"}', '\x33ce6624c0b5919454f71e06b15a928b3ddfd1362f256a6cdd2c31cedd2e7f45', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '\x6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_YE60CAVHP9VJ11JXKNQD1GYAGK"}', '\xbaceae724ea1176455f16d3a020ec242ff6d5acf3169f0e1a59e2eb03afdf99e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '\x47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', '\xcd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_MX6FW421KZR79KC44JFJ4SQBSF","sv":1,"table":"t4"}', '\xc5d8aa1faba78b71f67f35f427a48ab42b727bfae0fe4189ebf0f1b780e29a6b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:57.023Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x53e56314d209dd1d4120d26e38a0dcd4d4cafd13e37fd47eb271a82166cbef66', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f1', '"food"', '\x90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/set/f2', '"5000"', '\x804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_GAAC6TFBB1SN08NYTM3X863RTV","intent":"update","table":"t2"}', '\xd4f62e18169647a6b20f5a9038c4f4742d4de29537e2fdea88b092322b15badd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '\x7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (52, 'request_key', '{"key":"ef96552254eba2dc53eeca155809cc0c822afe0c4c5e0383ac9da1d53187e3c3"}', '\xd435f397626d118ad89d510e02c7455f30f1f1ec0b78c1e0639a7317661ab05d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', '\xe8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M7JSJ2M3GYBCETFM"}', '\xa6e65f0eb1f03e76035568e6ee1ce45fc45a4b992139c76803a4e26db9ba0470', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '\x3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '\x0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', '\xb82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', '\xb863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '\x80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_GAAC6TFBB1SN08NYTM3X863RTV","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\xe47e50bea28e9c944d170dfbc81ee68d1c056ea4cd7911bd7e2e7cd416ac659c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (54, 'valid_sources', '[53]', '\x17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:57.033Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xbeda80d06b6ef4fe94544c6dff5cc915e80194c9f09f1b460bdb0d725b34d266', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/set/f2', '"4000"', '\x91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_GAAC6TFBB1SN08NYTM3X863RTV","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '\xd06cf64df1371990f435fd74c76dd9f22fedce4317077d80245103823c3d8958', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '\x7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (55, 'request_key', '{"key":"4f4463506a8e098fc279061f917c229ae475b154dfafdb1c10bb4b4198fae4c6"}', '\xcc743597dda671dede8f4252cddf4ec62da9335645a66f55b13dfc3a1a569e4b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '\x6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_8PET2ATQWNHRBJ65"}', '\xdf62a06b3f6e4b3ef684db14618a19049cf93d3dab3e06e9f4782b77a110629d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '\x8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', '\xb903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '\x593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '\x3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'target', '{"cause":"request","entity":"e_GAAC6TFBB1SN08NYTM3X863RTV","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x79482d6f4a2679169996d930037cff3b9938bd7c04a4919a42b141f8aa2b2b37', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (57, 'valid_sources', '[56]', '\x0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:57.044Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\x017134c6768213c69bb6bf246d0953720b8e83ec415cd1202b1e60432b9a5c91', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/noop', '["f1"]', '\x6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/set/f2', '"4500"', '\xbf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_GAAC6TFBB1SN08NYTM3X863RTV","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '\xa2d6f0ca70456a8fc0452df225f23ca2f777a3d32704fe752c62278d4f357671', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '\x5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (58, 'request_key', '{"key":"a355d35443000ce574667d49259a6ccdb972a5b6f14a994af46f826e85defedb"}', '\xa4a610b84f5a530edd772105f0c57ce6e320cf36f6ddee03ccb2ac4a57665954', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', '\xc5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_KJ0R1SAZBKE3Y8F0"}', '\xb897eccf9e889595b69b791261302286bc7a726d0d23441c7f629a1c81bc41a8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', '\xf288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', '\xef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', '\xee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', '\xe6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'target', '{"cause":"request","entity":"e_GAAC6TFBB1SN08NYTM3X863RTV","intent":"update","op_index":0,"sv":1,"table":"t2"}', '\x79482d6f4a2679169996d930037cff3b9938bd7c04a4919a42b141f8aa2b2b37', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (60, 'valid_sources', '[59]', '\x8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\x12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '\x521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '\xe2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', '\xf6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', '\xf698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (61, 'target', '{"entity":"e_GAAC6TFBB1SN08NYTM3X863RTV","item":"pi_AVY42A95XRJ192ZM","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '\x713184453014b44fe65769f8f586ae54b356f0d9e01c651c479c9d13fd1faddc', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:57.059Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xb058906db0730bae17d5c8de158776016726c3509496a9f0b0299f601c7368ee', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f2', '"k-1"', '\xf613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/set/f3', '"10"', '\x536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_S5JM2HPKNE907RGW6GR8M8J251","table":"t3"}', '\x37242273ba207040dd85558fbf582c2e13183182b4b37a1d8b02c3c90f035967', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f1', '"app"', '\x4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f2', '"k-2"', '\x242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/set/f3', '"21"', '\x6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_9HE37G235YFMJY9VTMYME5HDWZ","table":"t3"}', '\xd3305e3890f70a6a39e64c9eae7fbd8370bb8059b92323618057c33fe94103b9', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', '\xe0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '\x602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_R7XGZVQBC0EDEZPT"}', '\xd257c22bf2fd4887968bd51615366171af236d7131c263d84cc9796cb2c42e41', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '\x9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_SXG8RRREDKYQWHNT"}', '\x2c8baec71eff4c6426d9b4e4ac63357c49fbb0c9cde40cfa3d8c9b227e26f429', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', '\xf1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', '\xc5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', '\xe0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', '\xb3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_S5JM2HPKNE907RGW6GR8M8J251","sv":1,"table":"t3"}', '\x58eb984fd8ea97e2a47e8ba663edf6d3e8dc410a0664928f63ca17e662215028', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', '\xc0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', '\xa00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', '\xdb2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '\x33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '\x58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_9HE37G235YFMJY9VTMYME5HDWZ","sv":1,"table":"t3"}', '\xa0f9a40ea05ba83bf854c02ca120a8ff16b1cb9f9fe7cbc328765eeb309910bf', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-11T09:12:57.069Z","policy_version":1,"ruleset_version":1,"today":"2026-12-11"}', '\xb553b8102f7fabc8133496cdd24d771b434ed55ebc78604e5abb514b514669a1', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/baseline', '{"f3":62}', '\x850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/noop', '["f1","f2"]', '\x8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/set/f3', '"12"', '\xf9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_S5JM2HPKNE907RGW6GR8M8J251","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '\xa6fd25912974206f9de797babd022ae5ba13b4dc5d93ecb1ad69b1ed5607326e', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', '\xd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '\x78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_VAXKCZFNZNMES8KF"}', '\x28761603bb7bfc8cbd64ed2c5d147b30308b20813e4d8a8bdb53e6cf3ebf0f83', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', '\xea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', '\xa85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '\x29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL, NULL);
INSERT INTO public.log_content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_S5JM2HPKNE907RGW6GR8M8J251","sv":1,"table":"t3"}', '\x6a48deb0de633e128e44b7aeb6a7a617a5fefd777ed3a55375a7dcd316be0d53', NULL, NULL, NULL, NULL);


--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.log_events VALUES (1, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.660Z","node_id":"n_GJF9F5BRFF09KE9KGG1D3P3ZG2","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '\x62d68484ba2eeb20993bc2c07a781ba3768d41d29bd7a96c64a7c1c514658b59', NULL, 'tenant.genesis', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.660Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (2, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.864Z","prev_hash":"62d68484ba2eeb20993bc2c07a781ba3768d41d29bd7a96c64a7c1c514658b59","seq":2,"slot":"sl_75A7VR6RCTTD7NW7","type":"schema.draft_submitted","v":1}', '\x7ac7d3e9de9554ced514bee6fdc486cfe8f3ce90eef9d552a1e820c84b8adf83', NULL, 'schema.draft_submitted', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.864Z', 2, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (3, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.864Z","op":2,"prev_hash":"7ac7d3e9de9554ced514bee6fdc486cfe8f3ce90eef9d552a1e820c84b8adf83","seq":3,"slot":"sl_75A7VR6RCTTD7NW7","type":"schema.compiled","v":1}', '\xc4f8b49b43b4d8c6c54e05bc7b30677b4ed2a1630e645188e6efa71cc6f6e231', NULL, 'schema.compiled', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.864Z', 2, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (4, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.864Z","op":2,"prev_hash":"c4f8b49b43b4d8c6c54e05bc7b30677b4ed2a1630e645188e6efa71cc6f6e231","seq":4,"slot":"sl_75A7VR6RCTTD7NW7","type":"schema.confirmed","v":1}', '\x6123407b15756d209b86f101061cdb71dcf5882c955cc4f4f45e53ca499751dd', NULL, 'schema.confirmed', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.864Z', 2, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (5, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.864Z","op":2,"prev_hash":"6123407b15756d209b86f101061cdb71dcf5882c955cc4f4f45e53ca499751dd","seq":5,"slot":"sl_75A7VR6RCTTD7NW7","type":"slot.policy_set","v":1}', '\x91fe2a8682767d8f6e923bc0b7788c82db6fa5e5693fba5c60adc0cf540f4de1', NULL, 'slot.policy_set', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.864Z', 2, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (6, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.864Z","op":2,"prev_hash":"91fe2a8682767d8f6e923bc0b7788c82db6fa5e5693fba5c60adc0cf540f4de1","seq":6,"slot":"sl_75A7VR6RCTTD7NW7","type":"schema.switched","v":1}', '\x7ffd88eecf457d907ba399143d94ea9b511c41cba802ee54131ce120b2d7d409', NULL, 'schema.switched', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.864Z', 2, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (7, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.881Z","prev_hash":"7ffd88eecf457d907ba399143d94ea9b511c41cba802ee54131ce120b2d7d409","seq":7,"type":"principal.registered","v":1}', '\x7658850676f076d9df1056bceb9a28de80234f9398eb6950d92e61f9c2f1dda1', NULL, 'principal.registered', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.881Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (8, '{"actor":"u_GHSFBP7SWNMJCXGAVWD227RKW4","at":"2026-12-11T09:12:56.883Z","prev_hash":"7658850676f076d9df1056bceb9a28de80234f9398eb6950d92e61f9c2f1dda1","seq":8,"type":"principal.registered","v":1}', '\xbc6f8dadaef3248b53333e71a4a668e7262c27808b03bc4b386a8bd945405c8c', NULL, 'principal.registered', 'u_GHSFBP7SWNMJCXGAVWD227RKW4', '2026-12-11T09:12:56.883Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (9, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.886Z","prev_hash":"bc6f8dadaef3248b53333e71a4a668e7262c27808b03bc4b386a8bd945405c8c","seq":9,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\x42918e15aa8724d933e19c0d9e3009d143210f4b8db59386882a5911f0e3365f', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.886Z', 9, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (10, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.886Z","op":9,"prev_hash":"42918e15aa8724d933e19c0d9e3009d143210f4b8db59386882a5911f0e3365f","seq":10,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x81723e138d55568d96d51a2dfc9180675d6ef72612d82b009c595e38ec17a4f1', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.886Z', 9, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (11, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.886Z","op":9,"prev_hash":"81723e138d55568d96d51a2dfc9180675d6ef72612d82b009c595e38ec17a4f1","seq":11,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x7dc6cac87e9d8747efc260f1f8dc1d8c08675952e77c84676c23156c5406829b', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.886Z', 9, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', NULL);
INSERT INTO public.log_events VALUES (12, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.886Z","op":9,"prev_hash":"7dc6cac87e9d8747efc260f1f8dc1d8c08675952e77c84676c23156c5406829b","seq":12,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\xe8df78ef3ae690b3b82820adc2505162daa4bf9f3536735333c99217f3e19f1f', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.886Z', 9, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (13, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.898Z","prev_hash":"e8df78ef3ae690b3b82820adc2505162daa4bf9f3536735333c99217f3e19f1f","seq":13,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xaab25449ecde232af79f8ce55369b4626803ab46e3d1db8bef91d19dc6b4c94f', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.898Z', 13, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (14, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.898Z","op":13,"prev_hash":"aab25449ecde232af79f8ce55369b4626803ab46e3d1db8bef91d19dc6b4c94f","seq":14,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x5fb9cb852243594260b02feb6b06c15d14224710cc3be20c779c4e314be72948', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.898Z', 13, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (15, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.898Z","op":13,"prev_hash":"5fb9cb852243594260b02feb6b06c15d14224710cc3be20c779c4e314be72948","seq":15,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x3baacec5b3b56dc01001d5c5f3cf8c6fb826fba204a3bdd9b475c25f46b56fce', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.898Z', 13, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', NULL);
INSERT INTO public.log_events VALUES (16, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.898Z","op":13,"prev_hash":"3baacec5b3b56dc01001d5c5f3cf8c6fb826fba204a3bdd9b475c25f46b56fce","seq":16,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\xa1380cb63f8e48c8689d18780001b0dd2e068d2f0a942249a500116d9b7ca24e', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.898Z', 13, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (17, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.907Z","prev_hash":"a1380cb63f8e48c8689d18780001b0dd2e068d2f0a942249a500116d9b7ca24e","seq":17,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xe82d09f169875f0e1fbc9874e949670022a04785e357fe346c6b1a626b7e4da1', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.907Z', 17, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (18, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.907Z","op":17,"prev_hash":"e82d09f169875f0e1fbc9874e949670022a04785e357fe346c6b1a626b7e4da1","seq":18,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x3b0700e5700a8d20379e74eaf81b0e7e34d6b19323e50e9b6dbfa85993fda5f0', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.907Z', 17, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (19, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.907Z","op":17,"prev_hash":"3b0700e5700a8d20379e74eaf81b0e7e34d6b19323e50e9b6dbfa85993fda5f0","seq":19,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x1bb72e704162b61f2f668e6140dbed89a0b46b5173b061461a77c8ac9ca0f9d3', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.907Z', 17, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', NULL);
INSERT INTO public.log_events VALUES (20, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.907Z","op":17,"prev_hash":"1bb72e704162b61f2f668e6140dbed89a0b46b5173b061461a77c8ac9ca0f9d3","seq":20,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\x6cacb771623aa117c1ca58c1efdf235ce5e5ab19f619c75cb93780c9170a63b0', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.907Z', 17, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (21, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.916Z","prev_hash":"6cacb771623aa117c1ca58c1efdf235ce5e5ab19f619c75cb93780c9170a63b0","seq":21,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\x10bdcad039b4c5c965f1eedd5c8d719f9d12d2376d1f41aecaf271b9d4fa58a3', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.916Z', 21, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (22, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.916Z","op":21,"prev_hash":"10bdcad039b4c5c965f1eedd5c8d719f9d12d2376d1f41aecaf271b9d4fa58a3","seq":22,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x78bec64f89bca7e94f371270465269a43d0de68db990618c32fd084dd095aba9', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.916Z', 21, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (23, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.916Z","op":21,"prev_hash":"78bec64f89bca7e94f371270465269a43d0de68db990618c32fd084dd095aba9","seq":23,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\xf50d4cd13f9542f8dec71cf7fe246e8310dc36045075064707ed19e7f56bf0a8', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.916Z', 21, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', NULL);
INSERT INTO public.log_events VALUES (24, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.916Z","op":21,"prev_hash":"f50d4cd13f9542f8dec71cf7fe246e8310dc36045075064707ed19e7f56bf0a8","seq":24,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\x204f95395b22bfc0c1b9db976a34556e1353c026deaed6a265b9003834f1682b', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.916Z', 21, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (25, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.929Z","prev_hash":"204f95395b22bfc0c1b9db976a34556e1353c026deaed6a265b9003834f1682b","seq":25,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xcd442684bc2056b616841fcb6f7b18a8df173bb3a1714e8458a6f7424cc7e68a', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.929Z', 25, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (26, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.929Z","op":25,"prev_hash":"cd442684bc2056b616841fcb6f7b18a8df173bb3a1714e8458a6f7424cc7e68a","seq":26,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\xd9942ba7d8131d97f7bc65afc878e47bf54328d030c7d7260bec080715dd9978', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.929Z', 25, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (27, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.929Z","op":25,"prev_hash":"d9942ba7d8131d97f7bc65afc878e47bf54328d030c7d7260bec080715dd9978","seq":27,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x6adf68a531b3fd11d8d7fce07c72c251d38f913c0ba5b174e438fadc8f1827e1', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.929Z', 25, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', NULL);
INSERT INTO public.log_events VALUES (28, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.929Z","op":25,"prev_hash":"6adf68a531b3fd11d8d7fce07c72c251d38f913c0ba5b174e438fadc8f1827e1","seq":28,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\x52dd03bf11a86c6c01157d5cb6410ed19491aa6a4812ed0cead06919b065c942', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.929Z', 25, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (29, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.942Z","prev_hash":"52dd03bf11a86c6c01157d5cb6410ed19491aa6a4812ed0cead06919b065c942","seq":29,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xcbaeea6f2667d8d1fab62ad2ba318209e551d72fa9eb98bcd30269b87b5e4267', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.942Z', 29, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (30, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.942Z","op":29,"prev_hash":"cbaeea6f2667d8d1fab62ad2ba318209e551d72fa9eb98bcd30269b87b5e4267","seq":30,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x9dea8f72f5ed182c0dbdbb997d2582e02c0baa75f00559063bb3d13cbd652924', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.942Z', 29, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (31, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.942Z","op":29,"prev_hash":"9dea8f72f5ed182c0dbdbb997d2582e02c0baa75f00559063bb3d13cbd652924","seq":31,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x2eb0fcd3ec81fab147094cb9b60a3f84a841e748267bf658782a09c6286d0f79', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.942Z', 29, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_SBQRMD46B21M8E2PWRKF83VXK8', NULL);
INSERT INTO public.log_events VALUES (32, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.942Z","op":29,"prev_hash":"2eb0fcd3ec81fab147094cb9b60a3f84a841e748267bf658782a09c6286d0f79","seq":32,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\x4170df64fdd4431b45927e9fbdd57bfad4c21c2ca342717732c0209b718f44bb', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.942Z', 29, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (33, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.952Z","prev_hash":"4170df64fdd4431b45927e9fbdd57bfad4c21c2ca342717732c0209b718f44bb","seq":33,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xd1689fd61fbf5b5ab52414e529f8e19b1cfe69d61280ae4d7a4b27e82c161722', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.952Z', 33, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (34, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.952Z","op":33,"prev_hash":"d1689fd61fbf5b5ab52414e529f8e19b1cfe69d61280ae4d7a4b27e82c161722","seq":34,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x8c8282de18f54d335d3e3b591d372b02d9c536bd23d7318207d1ceb7d7d32eba', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.952Z', 33, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (35, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.952Z","op":33,"prev_hash":"8c8282de18f54d335d3e3b591d372b02d9c536bd23d7318207d1ceb7d7d32eba","seq":35,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x11b54e57b6b4ef1be2755de0801bf266ded4b440d9ee4bd9eebb5bf7c7f73b89', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.952Z', 33, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_SBQRMD46B21M8E2PWRKF83VXK8', NULL);
INSERT INTO public.log_events VALUES (36, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.952Z","op":33,"prev_hash":"11b54e57b6b4ef1be2755de0801bf266ded4b440d9ee4bd9eebb5bf7c7f73b89","seq":36,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\x1f67038048949ed0ce9ce1f1a7f00f562a8cf9398a0af8dd0cfd3fe3b6690034', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.952Z', 33, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (37, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.965Z","prev_hash":"1f67038048949ed0ce9ce1f1a7f00f562a8cf9398a0af8dd0cfd3fe3b6690034","seq":37,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xbd044f71c759ea5b78d7cb72ea85688cfefb73f347470c03343ece9ed948aed4', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.965Z', 37, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (38, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.965Z","op":37,"prev_hash":"bd044f71c759ea5b78d7cb72ea85688cfefb73f347470c03343ece9ed948aed4","seq":38,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x2e25097a7cf0ac71523f5f08e38bc6072efce51a415339ee52e4bfcdfd9eb77e', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.965Z', 37, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (39, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.965Z","op":37,"prev_hash":"2e25097a7cf0ac71523f5f08e38bc6072efce51a415339ee52e4bfcdfd9eb77e","seq":39,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x5572cd4276a8db228bcb323ee2f6399cfdd4604dba6d107eab858b8dfc10eace', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.965Z', 37, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_SBQRMD46B21M8E2PWRKF83VXK8', NULL);
INSERT INTO public.log_events VALUES (40, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.965Z","op":37,"prev_hash":"5572cd4276a8db228bcb323ee2f6399cfdd4604dba6d107eab858b8dfc10eace","seq":40,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\xb82920d9f2e72ffd39042ac7c964cecc08a3959454ec89deb67f1b8226a1afdc', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.965Z', 37, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (41, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.979Z","prev_hash":"b82920d9f2e72ffd39042ac7c964cecc08a3959454ec89deb67f1b8226a1afdc","seq":41,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\x8f40e873e5dd0ce2a79b6c2f54586a9edab9ad029aeaf5dddf710d5b17dba445', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.979Z', 41, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (42, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.979Z","op":41,"prev_hash":"8f40e873e5dd0ce2a79b6c2f54586a9edab9ad029aeaf5dddf710d5b17dba445","seq":42,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x9d224397249fe08273993321b3196c57e0b959b98094eee7913956be9c6c83d2', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.979Z', 41, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (43, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.979Z","op":41,"prev_hash":"9d224397249fe08273993321b3196c57e0b959b98094eee7913956be9c6c83d2","seq":43,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x8bb00cd0b1eaafc214ef747fffe0dec73672a390c5e989cabe7e6bd9c35aecc7', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.979Z', 41, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', NULL);
INSERT INTO public.log_events VALUES (44, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:56.979Z","op":41,"prev_hash":"8bb00cd0b1eaafc214ef747fffe0dec73672a390c5e989cabe7e6bd9c35aecc7","seq":44,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.derived","v":1}', '\x80a94675d9d70770e8df674f2dbffd9112a4db95cf524faa04e390a82c4bb12d', NULL, 'write.derived', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:56.979Z', 41, 'sl_75A7VR6RCTTD7NW7', 't5', NULL, NULL);
INSERT INTO public.log_events VALUES (45, '{"actor":"ci_Y4CPPBYXTNNWGDYS53V7EZTAAK","at":"2026-12-11T09:12:56.992Z","prev_hash":"80a94675d9d70770e8df674f2dbffd9112a4db95cf524faa04e390a82c4bb12d","seq":45,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\x7964e3b1f6eb7be4a380db811ec7a6b6cf4ce1883931abdcbce6921727c76aea', NULL, 'write.head', 'ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', '2026-12-11T09:12:56.992Z', 45, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (46, '{"actor":"ci_Y4CPPBYXTNNWGDYS53V7EZTAAK","at":"2026-12-11T09:12:56.992Z","op":45,"prev_hash":"7964e3b1f6eb7be4a380db811ec7a6b6cf4ce1883931abdcbce6921727c76aea","seq":46,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x37ac8a5a3877fbc17d0457656801b5c233874ea8921eb5e2027bde4335121013', NULL, 'source.recorded', 'ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', '2026-12-11T09:12:56.992Z', 45, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (47, '{"actor":"ci_Y4CPPBYXTNNWGDYS53V7EZTAAK","at":"2026-12-11T09:12:56.992Z","op":45,"prev_hash":"37ac8a5a3877fbc17d0457656801b5c233874ea8921eb5e2027bde4335121013","seq":47,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\xb261cbc3a713f9d983ee6d5d2f409c295c13f802c19197badac0ba27bcab770a', NULL, 'write.base', 'ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', '2026-12-11T09:12:56.992Z', 45, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', NULL);
INSERT INTO public.log_events VALUES (48, '{"actor":"ci_Y4CPPBYXTNNWGDYS53V7EZTAAK","at":"2026-12-11T09:12:56.992Z","op":45,"prev_hash":"b261cbc3a713f9d983ee6d5d2f409c295c13f802c19197badac0ba27bcab770a","seq":48,"slot":"sl_75A7VR6RCTTD7NW7","type":"item.created","v":1}', '\x5e19949b4366d4b87247bed13f51577a2355a262ad2903b681e7662404267776', NULL, 'item.created', 'ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', '2026-12-11T09:12:56.992Z', 45, 'sl_75A7VR6RCTTD7NW7', 't1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', 47);
INSERT INTO public.log_events VALUES (49, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.008Z","prev_hash":"5e19949b4366d4b87247bed13f51577a2355a262ad2903b681e7662404267776","seq":49,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xd65c849f37bcaa9dd7581506350a8d3244dd477699a25d56949125c9ee9f2ebc', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.008Z', 49, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (50, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.008Z","op":49,"prev_hash":"d65c849f37bcaa9dd7581506350a8d3244dd477699a25d56949125c9ee9f2ebc","seq":50,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x3e360c2ebbbf1a99cbfcccc27df096852db7f069cc445b4d313071ee53fe6862', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.008Z', 49, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (51, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.008Z","op":49,"prev_hash":"3e360c2ebbbf1a99cbfcccc27df096852db7f069cc445b4d313071ee53fe6862","seq":51,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x8223144882b6956e7e91fa147b93f029a027ebed9fc1777c1552fb22b1cd924f', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.008Z', 49, 'sl_75A7VR6RCTTD7NW7', 't4', 'r_MX6FW421KZR79KC44JFJ4SQBSF', NULL);
INSERT INTO public.log_events VALUES (52, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.023Z","prev_hash":"8223144882b6956e7e91fa147b93f029a027ebed9fc1777c1552fb22b1cd924f","seq":52,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\x857527f98762e33254cfd2758dfee0b10a00c86bf0d14b3db4c2185d80d63967', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.023Z', 52, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (53, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.023Z","op":52,"prev_hash":"857527f98762e33254cfd2758dfee0b10a00c86bf0d14b3db4c2185d80d63967","seq":53,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x6d6b8e809c93cd27a6e1eb20675a83c3de9de974d05c8b1a7faeb0828be92f2d', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.023Z', 52, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (54, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.023Z","op":52,"prev_hash":"6d6b8e809c93cd27a6e1eb20675a83c3de9de974d05c8b1a7faeb0828be92f2d","seq":54,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\xdc1dfa29145de5379268148129f56082d5ef33a28b524d5fe159739dfb393e52', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.023Z', 52, 'sl_75A7VR6RCTTD7NW7', 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', NULL);
INSERT INTO public.log_events VALUES (55, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.033Z","prev_hash":"dc1dfa29145de5379268148129f56082d5ef33a28b524d5fe159739dfb393e52","seq":55,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xc16f5fe6281fa0f0c09d50c897064454dbed4d3c7f67cd81c7d47b492445e9eb', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.033Z', 55, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (56, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.033Z","op":55,"prev_hash":"c16f5fe6281fa0f0c09d50c897064454dbed4d3c7f67cd81c7d47b492445e9eb","seq":56,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x928e497ae61949d40cc8cfc8724b4299d3722da17e0a02f0feca730685b56e8b', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.033Z', 55, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (57, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.033Z","op":55,"prev_hash":"928e497ae61949d40cc8cfc8724b4299d3722da17e0a02f0feca730685b56e8b","seq":57,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x5ad05f19966febfeaaee4ef207e5e4e28cdbd682c8963c0abf0e5b8c0591d7c6', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.033Z', 55, 'sl_75A7VR6RCTTD7NW7', 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', NULL);
INSERT INTO public.log_events VALUES (58, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.044Z","prev_hash":"5ad05f19966febfeaaee4ef207e5e4e28cdbd682c8963c0abf0e5b8c0591d7c6","seq":58,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\xf5957a961d43299b309659daf0f12e42b96a022218c90f260a4c609d570869f6', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.044Z', 58, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (59, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.044Z","op":58,"prev_hash":"f5957a961d43299b309659daf0f12e42b96a022218c90f260a4c609d570869f6","seq":59,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x3356f8c8f3b5271cdaa882c9ca81f47c8697219cd870072adf3f1182ccd70151', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.044Z', 58, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (60, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.044Z","op":58,"prev_hash":"3356f8c8f3b5271cdaa882c9ca81f47c8697219cd870072adf3f1182ccd70151","seq":60,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x9884ea28d50d8abe3b673895d0eed4e5afcf3128d3111e1a5d8bc03807844085', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.044Z', 58, 'sl_75A7VR6RCTTD7NW7', 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', NULL);
INSERT INTO public.log_events VALUES (61, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.044Z","op":58,"prev_hash":"9884ea28d50d8abe3b673895d0eed4e5afcf3128d3111e1a5d8bc03807844085","seq":61,"slot":"sl_75A7VR6RCTTD7NW7","type":"item.created","v":1}', '\x00f993cdb03841d8f4e8bb9d2484199cec64ad6ba367fea2ecb27e08daf6eb35', NULL, 'item.created', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.044Z', 58, 'sl_75A7VR6RCTTD7NW7', 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 60);
INSERT INTO public.log_events VALUES (62, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.059Z","prev_hash":"00f993cdb03841d8f4e8bb9d2484199cec64ad6ba367fea2ecb27e08daf6eb35","seq":62,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\x9cb247a1c61964f38faf6cf9511fab6cb5007eac990538855260f68a5d9c32da', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.059Z', 62, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (63, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.059Z","op":62,"prev_hash":"9cb247a1c61964f38faf6cf9511fab6cb5007eac990538855260f68a5d9c32da","seq":63,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x7f84e0b805235c3f794006ea6540444aef4861a45c34efb400cd6b81a50021fd', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.059Z', 62, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (64, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.059Z","op":62,"prev_hash":"7f84e0b805235c3f794006ea6540444aef4861a45c34efb400cd6b81a50021fd","seq":64,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\x1118f07dba8c97d28ba9def26b7004f9f666630264807642f6bf34fe0bbe55ec', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.059Z', 62, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (65, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.059Z","op":62,"prev_hash":"1118f07dba8c97d28ba9def26b7004f9f666630264807642f6bf34fe0bbe55ec","seq":65,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x4b1347373adc18e12ea916898109488a15ef38e56bb6190435f1d2a6c1399d7a', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.059Z', 62, 'sl_75A7VR6RCTTD7NW7', 't3', 'r_S5JM2HPKNE907RGW6GR8M8J251', NULL);
INSERT INTO public.log_events VALUES (66, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.059Z","op":62,"prev_hash":"4b1347373adc18e12ea916898109488a15ef38e56bb6190435f1d2a6c1399d7a","seq":66,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\x17f12ce98d6047a107abbbb659508a941e008055ab5f0218bc334664f9ca32c0', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.059Z', 62, 'sl_75A7VR6RCTTD7NW7', 't3', 'r_9HE37G235YFMJY9VTMYME5HDWZ', NULL);
INSERT INTO public.log_events VALUES (67, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.069Z","prev_hash":"17f12ce98d6047a107abbbb659508a941e008055ab5f0218bc334664f9ca32c0","seq":67,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.head","v":1}', '\x36db30701dcb5ef3248698b58fc5b26beadb6edfaa0244ef783fdc17fe56b11a', NULL, 'write.head', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.069Z', 67, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (68, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.069Z","op":67,"prev_hash":"36db30701dcb5ef3248698b58fc5b26beadb6edfaa0244ef783fdc17fe56b11a","seq":68,"slot":"sl_75A7VR6RCTTD7NW7","type":"source.recorded","v":1}', '\xc1e1cba8d132c0c662e75f476d2ecd32eace915e3fc7c51627d2244a62cb1598', NULL, 'source.recorded', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.069Z', 67, 'sl_75A7VR6RCTTD7NW7', NULL, NULL, NULL);
INSERT INTO public.log_events VALUES (69, '{"actor":"ci_2KX9Y7NEZCWM8BF46Z49FY2118","at":"2026-12-11T09:12:57.069Z","op":67,"prev_hash":"c1e1cba8d132c0c662e75f476d2ecd32eace915e3fc7c51627d2244a62cb1598","seq":69,"slot":"sl_75A7VR6RCTTD7NW7","type":"write.base","v":1}', '\xecaafc3a295305530b7b1269bed2e0873bf8b58ffb4add8f11fb2544cd750b09', NULL, 'write.base', 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', '2026-12-11T09:12:57.069Z', 67, 'sl_75A7VR6RCTTD7NW7', 't3', 'r_S5JM2HPKNE907RGW6GR8M8J251', NULL);


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '6');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_TJTRGTSAG1RY9YCDEZK58NF38P');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_KQ3H8FQKD02V076Y', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_XS0B5HQ3MQA31K0E', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_PTDCA8Q454Z0M44J', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_2SXSVQFBS8JXDZWB', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_2SXSVQFBS8JXDZWB', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_2SXSVQFBS8JXDZWB', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_2SXSVQFBS8JXDZWB', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_AVY42A95XRJ192ZM', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_AVY42A95XRJ192ZM', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_AVY42A95XRJ192ZM', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_AVY42A95XRJ192ZM', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_AVY42A95XRJ192ZM', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_AVY42A95XRJ192ZM', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_2SXSVQFBS8JXDZWB', 'conflict', 'sl_75A7VR6RCTTD7NW7', 't1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', 'open', NULL, 45, false);
INSERT INTO public.pending_items VALUES ('pi_AVY42A95XRJ192ZM', 'awaiting_confirmation', 'sl_75A7VR6RCTTD7NW7', 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 'open', NULL, 58, false);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_MX6FW421KZR79KC44JFJ4SQBSF', 't1', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_2KX9Y7NEZCWM8BF46Z49FY2118');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_GHSFBP7SWNMJCXGAVWD227RKW4', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_2KX9Y7NEZCWM8BF46Z49FY2118', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_5TFNWC6MH9TB4W0F', 1, 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', NULL, '2026-12-11T09:12:57.079Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_KQA7HSQWG3A01FY2', 2, 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', NULL, '2026-12-11T09:12:57.087Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-11"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_4ZC14QKXMSBQR0C4', 3, 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', NULL, '2026-12-11T09:12:57.093Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_A6XKFXXT93ECMWA3', 4, 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', NULL, '2026-12-11T09:12:57.099Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_J5SF3X0W3BM114EE', 5, 'ci_2KX9Y7NEZCWM8BF46Z49FY2118', NULL, '2026-12-11T09:12:57.105Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_P6W8SZ9XZWVBY3C6', 6, 'ci_Y4CPPBYXTNNWGDYS53V7EZTAAK', NULL, '2026-12-11T09:12:57.110Z', 67, 'history', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_YE60CAVHP9VJ11JXKNQD1GYAGK"}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_FY8CP0JXJEEM8ASB', 7, 'u_GHSFBP7SWNMJCXGAVWD227RKW4', NULL, '2026-12-11T09:12:57.116Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_MW42EDEX0G01YD3P', 8, 'u_GHSFBP7SWNMJCXGAVWD227RKW4', NULL, '2026-12-11T09:12:57.121Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_8QPK93FS7TP5466V', 9, 'u_GHSFBP7SWNMJCXGAVWD227RKW4', NULL, '2026-12-11T09:12:57.126Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_6RAWFNBK3831RJQW', 10, 'u_GHSFBP7SWNMJCXGAVWD227RKW4', NULL, '2026-12-11T09:12:57.132Z', 67, 'query', false, false, 'sl_75A7VR6RCTTD7NW7', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_AX7TNGGKVXSMYNNR', 11, 'u_GHSFBP7SWNMJCXGAVWD227RKW4', NULL, '2026-12-11T09:12:57.137Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_5TFNWC6MH9TB4W0F', 0, 't1', 'r_SBQRMD46B21M8E2PWRKF83VXK8', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_5TFNWC6MH9TB4W0F', 1, 't1', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_5TFNWC6MH9TB4W0F', 2, 't1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_KQA7HSQWG3A01FY2', 0, 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_4ZC14QKXMSBQR0C4', 0, 't3', 'r_S5JM2HPKNE907RGW6GR8M8J251', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_4ZC14QKXMSBQR0C4', 1, 't3', 'r_9HE37G235YFMJY9VTMYME5HDWZ', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_A6XKFXXT93ECMWA3', 0, 't4', 'r_MX6FW421KZR79KC44JFJ4SQBSF', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_J5SF3X0W3BM114EE', 0, 't5', 'p_KQ3H8FQKD02V076Y', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_J5SF3X0W3BM114EE', 1, 't5', 'p_PTDCA8Q454Z0M44J', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_P6W8SZ9XZWVBY3C6', 0, 't1', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_FY8CP0JXJEEM8ASB', 0, 't1', 'r_SBQRMD46B21M8E2PWRKF83VXK8', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_FY8CP0JXJEEM8ASB', 1, 't1', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_FY8CP0JXJEEM8ASB', 2, 't1', 'r_ZDR6ZB806X9YG96AWX3P925W8P', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_MW42EDEX0G01YD3P', 0, 't3', 'r_S5JM2HPKNE907RGW6GR8M8J251', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_MW42EDEX0G01YD3P', 1, 't3', 'r_9HE37G235YFMJY9VTMYME5HDWZ', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_8QPK93FS7TP5466V', 0, 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_6RAWFNBK3831RJQW', 0, 't2', 'e_GAAC6TFBB1SN08NYTM3X863RTV', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('18bc152d1d2985feaa3037d2b46537269452892d438d851bb9d1345b521124ae', 2, '2026-12-11T09:12:56.864Z', NULL);
INSERT INTO public.request_keys VALUES ('a8158e45504b0a2023d42feba0e98cc40bf955b02452adc8b95274ce3342ba4c', 9, '2026-12-11T09:12:56.886Z', NULL);
INSERT INTO public.request_keys VALUES ('e497b91e32c917d5488c53b600f704d6a453938caf5ca6fdd15ac9d056cedfe6', 13, '2026-12-11T09:12:56.898Z', NULL);
INSERT INTO public.request_keys VALUES ('61225bb25877e3ad3aec7705b92354d59aac73a694a9f5ff2b0be4fb4d6d5b86', 17, '2026-12-11T09:12:56.907Z', NULL);
INSERT INTO public.request_keys VALUES ('46c9d30f7ea377e393e1111d1d77cbb362c2ab7d01d88d027887fb43825c82e0', 21, '2026-12-11T09:12:56.916Z', NULL);
INSERT INTO public.request_keys VALUES ('4082fcf76840858043cebeb35c6326937d0e70603686d0d7571783c0a601e417', 25, '2026-12-11T09:12:56.929Z', NULL);
INSERT INTO public.request_keys VALUES ('5d0de4751eeb4d55a3a5d4d69ef24e7730030472b395d2366572086515261609', 29, '2026-12-11T09:12:56.942Z', NULL);
INSERT INTO public.request_keys VALUES ('3ba9c38cc066ea45103d21466922fa8a68452af332caa39cd76a68bcb96dc368', 33, '2026-12-11T09:12:56.952Z', NULL);
INSERT INTO public.request_keys VALUES ('bd3f4d011207cb0d3b4d72875f496b51ad4ec3b065bad8784463bb4a196d4af7', 37, '2026-12-11T09:12:56.965Z', NULL);
INSERT INTO public.request_keys VALUES ('94bb55dd28b82e370c6fe6bd7a0e5b6525f21cab17d6afef1831525a5457ef83', 41, '2026-12-11T09:12:56.979Z', NULL);
INSERT INTO public.request_keys VALUES ('402f5d8423255fdc7430fd2836dc6a2e62a66d94244ad246db3c6da9f1922d5e', 45, '2026-12-11T09:12:56.992Z', NULL);
INSERT INTO public.request_keys VALUES ('374d2441d9c7dd30ba2bba06326a08939be43a5f1eec4684ae48b274aa16183b', 49, '2026-12-11T09:12:57.008Z', NULL);
INSERT INTO public.request_keys VALUES ('ef96552254eba2dc53eeca155809cc0c822afe0c4c5e0383ac9da1d53187e3c3', 52, '2026-12-11T09:12:57.023Z', NULL);
INSERT INTO public.request_keys VALUES ('4f4463506a8e098fc279061f917c229ae475b154dfafdb1c10bb4b4198fae4c6', 55, '2026-12-11T09:12:57.033Z', NULL);
INSERT INTO public.request_keys VALUES ('a355d35443000ce574667d49259a6ccdb972a5b6f14a994af46f826e85defedb', 58, '2026-12-11T09:12:57.044Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_YE60CAVHP9VJ11JXKNQD1GYAGK', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_ZDR6ZB806X9YG96AWX3P925W8P', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_SBQRMD46B21M8E2PWRKF83VXK8', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_MX6FW421KZR79KC44JFJ4SQBSF', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_S5JM2HPKNE907RGW6GR8M8J251', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_9HE37G235YFMJY9VTMYME5HDWZ', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_75A7VR6RCTTD7NW7', 1, 3, 'd_W068QQ0JDGVJD1FB', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_75A7VR6RCTTD7NW7', 'household', 'Asia/Shanghai', 1, 5, 1, NULL);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_M8NHVMQ1XDB3AHEB', 'user_message', 'user_stated', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (14, 's_NTN83TGRQCJ1H4RZ', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (18, 's_RXQF4A833NP71WWT', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (22, 's_WMNKD18C1F6QK1DJ', 'user_message', 'user_stated', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (26, 's_RAN856N8410KEVBA', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (30, 's_B356FKYN1BWGFVA1', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (34, 's_WHF00KSHBSG18165', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (38, 's_XA4KK3QKD4D2CHMM', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (42, 's_PXT0GAYRABSCQY5G', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (46, 's_ZYDGS2G3CPJS9WG1', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (50, 's_25176CRXMM1CW3J1', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (53, 's_M7JSJ2M3GYBCETFM', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (56, 's_8PET2ATQWNHRBJ65', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (59, 's_KJ0R1SAZBKE3Y8F0', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (63, 's_R7XGZVQBC0EDEZPT', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (64, 's_SXG8RRREDKYQWHNT', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');
INSERT INTO public.sources VALUES (68, 's_VAXKCZFNZNMES8KF', 'api_call', 'agent_inferred', 'sl_75A7VR6RCTTD7NW7', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_YE60CAVHP9VJ11JXKNQD1GYAGK', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_SBQRMD46B21M8E2PWRKF83VXK8', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_ZDR6ZB806X9YG96AWX3P925W8P', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZDR6ZB806X9YG96AWX3P925W8P', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZDR6ZB806X9YG96AWX3P925W8P', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_YE60CAVHP9VJ11JXKNQD1GYAGK', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_Z31YR8DT1Q5WH5DP2G75E8NZ0R', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SBQRMD46B21M8E2PWRKF83VXK8', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SBQRMD46B21M8E2PWRKF83VXK8', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SBQRMD46B21M8E2PWRKF83VXK8', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_SBQRMD46B21M8E2PWRKF83VXK8', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_SBQRMD46B21M8E2PWRKF83VXK8', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZDR6ZB806X9YG96AWX3P925W8P', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_ZDR6ZB806X9YG96AWX3P925W8P', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_GAAC6TFBB1SN08NYTM3X863RTV', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_9HE37G235YFMJY9VTMYME5HDWZ', false, 'app', 'k-2', 21, 62);
INSERT INTO public.t_t3_v1 VALUES ('r_S5JM2HPKNE907RGW6GR8M8J251', false, 'app', 'k-1', 12, 67);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_S5JM2HPKNE907RGW6GR8M8J251', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_S5JM2HPKNE907RGW6GR8M8J251', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9HE37G235YFMJY9VTMYME5HDWZ', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9HE37G235YFMJY9VTMYME5HDWZ', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9HE37G235YFMJY9VTMYME5HDWZ', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_S5JM2HPKNE907RGW6GR8M8J251', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_S5JM2HPKNE907RGW6GR8M8J251', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_MX6FW421KZR79KC44JFJ4SQBSF', false, 'half of lunch', 'r_YE60CAVHP9VJ11JXKNQD1GYAGK', 49);


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_MX6FW421KZR79KC44JFJ4SQBSF', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_MX6FW421KZR79KC44JFJ4SQBSF', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_YE60CAVHP9VJ11JXKNQD1GYAGK');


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

\unrestrict I5zooeLUbIFkGjA199oCMOMFXjB1jpQljB3gruLQgvRSMEghguW6mb0r4wFT8VY

