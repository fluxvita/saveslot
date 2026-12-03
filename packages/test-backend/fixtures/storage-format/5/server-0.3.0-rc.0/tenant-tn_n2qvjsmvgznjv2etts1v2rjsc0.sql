--
-- PostgreSQL database dump
--

\restrict 1WB0w375npYEHdwSgVflDAXIMdHLqXyrzFDTOGX4SOatkOnh0luidA4xJhWkP5Y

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
-- Name: content; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content (
    seq bigint NOT NULL,
    path text NOT NULL COLLATE pg_catalog."C",
    body text COLLATE pg_catalog."C",
    checksum text COLLATE pg_catalog."C",
    removed_by bigint,
    key_id text COLLATE pg_catalog."C",
    placeholder_of bigint,
    CONSTRAINT content_check CHECK (((body IS NULL) = (checksum IS NULL))),
    CONSTRAINT content_check1 CHECK (((removed_by IS NULL) OR (body IS NULL))),
    CONSTRAINT content_check2 CHECK (((placeholder_of IS NULL) OR ((body IS NULL) AND (removed_by IS NULL))))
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
-- Name: deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deletions (
    id text NOT NULL COLLATE pg_catalog."C",
    kind text NOT NULL COLLATE pg_catalog."C",
    state text NOT NULL COLLATE pg_catalog."C",
    due_at text NOT NULL COLLATE pg_catalog."C",
    confirmed_seq bigint NOT NULL,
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
-- Name: events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.events (
    seq bigint NOT NULL,
    header text NOT NULL COLLATE pg_catalog."C",
    header_hash text NOT NULL COLLATE pg_catalog."C",
    type text NOT NULL COLLATE pg_catalog."C",
    actor text NOT NULL COLLATE pg_catalog."C",
    at text NOT NULL COLLATE pg_catalog."C",
    op bigint NOT NULL,
    slot text COLLATE pg_catalog."C",
    target_table text COLLATE pg_catalog."C",
    target_row text COLLATE pg_catalog."C",
    target_event bigint,
    CONSTRAINT events_seq_check CHECK ((seq >= 1))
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
    version_op bigint NOT NULL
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
    policy_version integer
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
    f_f3 bigint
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
    f_f2 text COLLATE pg_catalog."C"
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

INSERT INTO public.base_sources VALUES (11, 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_H65G22XG2WYJ6A88J02KC7SM6F', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_H65G22XG2WYJ6A88J02KC7SM6F', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_H65G22XG2WYJ6A88J02KC7SM6F', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_H65G22XG2WYJ6A88J02KC7SM6F', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_H65G22XG2WYJ6A88J02KC7SM6F', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_CR3GEPX0P414P9E55QDKEP56TJ', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_CR3GEPX0P414P9E55QDKEP56TJ', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_4863PJM0T2F6P28C', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_4863PJM0T2F6P28C', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_4863PJM0T2F6P28C', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_4863PJM0T2F6P28C', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_4863PJM0T2F6P28C', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.content VALUES (1, 'system', '{"kind":"system","principal":"system"}', 'a2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'tenant', '{"event_format":1,"storage_format":5,"tenant_id":"tn_N2QVJSMVGZNJV2ETTS1V2RJSC0"}', 'e35c443a7f83e94cf5e50ccc11bef59ee71cfcfe6b78e3f6d4e22587d32fbcbb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'user', '{"kind":"user","principal":"u_NKQEWMKSZM06B1YTF9N9N8BPR7"}', '7494047ab0dbc6e6cc34086b90e8008645ce01473986d9b5296fb8a214163c00', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'ctx', '{"now":"2026-12-03T12:13:31.279Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '1723c9975ad0aad16fb190e0c34fbb338dc65489bbee09eb5f3f76f272bc10b4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'request_key', '{"key":"55bb33f8dc21abbf8c2713c24a4bb150e76ec4f269fb979c04939e39eff625aa"}', '5e9bd1e677889b43d3e55f8d0da68448e0f8e13a0414923fdbd6bc5597c1fccd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_DBEPZ9ES2Q1TJ0KY"}', '259b862ad602ff3f4a42fbff8c3b273a03f18bb790f8e157067f1d1b2402d456', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_4863PJM0T2F6P28C","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '38157d9875212c4857effae20bf74103a7376d43bc53bc555ab3da1545396922', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'target', '{"draft_id":"d_DBEPZ9ES2Q1TJ0KY","outcome":"applied","target_version":1}', 'eab3bad920a5a14714de2cc77adb4d39e56ee7c955bd6984b9f35ded118c95d8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (4, 'target', '{"by":"auto","draft_id":"d_DBEPZ9ES2Q1TJ0KY","target_version":1}', 'a6a8fd441bc2a69ee1a56efc7c951568e81bd37bc7a475edf784e9e710c5f9d9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL);
INSERT INTO public.content VALUES (6, 'target', '{"draft_id":"d_DBEPZ9ES2Q1TJ0KY","rebuilt_tables":[],"to_version":1}', '6c196ae61a4c204708120970b5f3e33cd74c0acb4db58b7ce01360aa01e42a06', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'ctx', '{"now":"2026-12-03T12:13:31.319Z","ruleset_version":1}', '93f7ff8d4131ce86cb04dd6583bdb45a4ddb46aaedd76be246a234bab7c609c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'name', '{"name":"sample agent"}', '0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_W2THKYK3MGWXTSV9AEABP0D63P","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'cb2e711355ca81eccd11abcd5c269ddaa790a9957a99c790ddf73510c8f6f8f7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'ctx', '{"now":"2026-12-03T12:13:31.325Z","ruleset_version":1}', 'c4b9d9ea406b5c9931b7c24502b26da635f17e76a03a56a70e5a08a5813f4f60', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'name', '{"name":"another agent"}', '95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_DJF9CDBHXY0EA7ZFR8PCKP78J1","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'a7d9fc16d6adfb78798c73524b59f05451a1a6ed362a595074970197f69e3555', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.330Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'e68443d405cea0a13bdf374052884f4a9bda2fefe3f55b974703a5b548a18375', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f2', '"45"', '2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f3', '"lunch"', '861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_MC09Z6Q61J3AGSW16WYF6JS5CC","table":"t1"}', 'af3d86ecd07557f042ae20fcdd30f82bcfaff1131e9e8f4e3605bbe1f6d3844b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request_key', '{"key":"2e672e2e275daf239e5136591a0cad13731342cfd37b3eec48037d75a089d89a"}', '1f9b0e4d7b783cce298313fa7bb7bf3b7c2479fd96b6bd4465fdf4b9ea34799c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_R49K77PA4646DAT5"}', '40f1aa0f07e9035595ae34e49f2f2a0b5f620e4f2ae98b0fc9872044eb6ba7a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'text', '{"text":"lunch today was 45"}', '05764f12b83ee14c7656f6c9318bcbf3263b9ff62c3978b5ca981345c32d77fe', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'fields/f2/0', '{"status":"applied","value":"45"}', '722970ab881557000fdee70432bcc50947f6ebc34f3ef6471ec92cdb8f584098', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'fields/f3/0', '{"status":"applied","value":"lunch"}', 'a8db5f8cb5beb8cfabf3f12f93582fbff4f01c4d1eb78418794404af42f5b882', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'literal/f1/0', '{"segments":[{"result":"miss","source":10}]}', 'd40163ea50886b735cebae711da4775770d9d3f7c631548604491e586af0abe5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'literal/f2/0', '{"segments":[{"result":"hit","source":10}]}', '7946502cc03816811ce8af0d783ff68b150108a3f193a859678565aaacbdd8bd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'literal/f3/0', '{"segments":[{"result":"hit","source":10}]}', '7946502cc03816811ce8af0d783ff68b150108a3f193a859678565aaacbdd8bd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'sources/f1/0', '[{"kind":"value","source":10}]', 'ddb9f4e65988011f996dc2904d2daf9f005473ece6547b5cc824419535896e5d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'sources/f2/0', '[{"kind":"value","source":10}]', 'ddb9f4e65988011f996dc2904d2daf9f005473ece6547b5cc824419535896e5d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'sources/f3/0', '[{"kind":"value","source":10}]', 'ddb9f4e65988011f996dc2904d2daf9f005473ece6547b5cc824419535896e5d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_MC09Z6Q61J3AGSW16WYF6JS5CC","sv":1,"table":"t1"}', 'c816d81b73401a0dabe3bbccc16c082741c037de8ad6c12c53db3502ffe09119', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'key', '{"values":["2026-11-02"]}', 'cc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'target', '{"emptied":false,"partition":"p_SZX5319FQ5B5X447","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '30834388a9264914e759ad84f745943fce28e17fcb1ffb4d803985e4867d8d48', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.364Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '1d7f048d5853e2b21a6819e0df1833384391232bec3da0d88db26bc38b36b1d2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f2', '"30"', 'f20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f3', '"taxi"', '7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","table":"t1"}', '866431714c0db512906bdbcfbf89dec02604178f08196102670f3718a8d71dd4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request_key', '{"key":"6a37572f2ec0d39821e48d204c573f6bc02bb90db4d9c58b929814c6c5e13a12"}', 'deafe3eb0b4ebdf4625112820f1c04009df58330844d8f914579a512bcb68172', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', 'd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_7SNAE5AADPC5AXBP"}', 'f3d8d25ffb1abf1c0e67ff40054afd1ddb38dbc152b7449aa16057769ee26856', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', 'ca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","sv":1,"table":"t1"}', '6d3663db30c415030b256b09c9855d73392b3db2a5c0da401e079b3e966d84a4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'target', '{"emptied":false,"partition":"p_SZX5319FQ5B5X447","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '2917c6f61a9423252635c52b5df95390ee95b9ec36fefe132018b1ea6db41089', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.382Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '007a83392f02771ff2707d048f79534db0cc00e6b31f5a1bd44a1f3f89f762c5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', 'd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f2', '"18"', '0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f3', '"coffee"', '0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ","table":"t1"}', '914f748b6cd26b598e666c15a36cd300e61d86e3852fee816ae0a1b254d5f50f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request_key', '{"key":"1afe10a714b9aa528371490ad453ea09b5ca09fefa5d9d573ac8f1b9c63f4e72"}', '9168a4aa9c4676e88d981bae1d51c2c0d7a62b694919a2bd8d41d7f7bda1602c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Q1P44A7S7ZBJMDN6"}', '9ae4a44a9ba2472f7ddcd7fc53a9f3870a895eee9944d2ca91deec59afe0a94e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ","sv":1,"table":"t1"}', 'b87df675b48a78c567408feab6374617a85b8e019b66a1e623d088875d757c9b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'key', '{"values":["2026-11-03"]}', '197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'target', '{"emptied":false,"partition":"p_R5VG913XB1HT3VV5","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'f6805f44584abea1c34a0226af578e73d3657250d4441b80b27c21c417d933ce', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.401Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'b45e4ddf2e372078c588d595a975aea4a0fa8d93173a2550ba03af47938a42d5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/set/f2', '"54"', '6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_MC09Z6Q61J3AGSW16WYF6JS5CC","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '6e518bcf9e1b641ca05e3d347dd65e74a85a64839506182d1b6277249dc074fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request_key', '{"key":"069381ab72afcf661ca4620184cb30b17818d5dd213b2ccd95fe04139a9eb617"}', '23ae04faf32fbc49345a6e71e3e195ec95de1b35049865d4e9bd9bf95b299425', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_Q5RDQ4YPGFTDNZEB"}', '7d089b7a9cf4dfe35f76cc63f7c90edabcdf8a378290cda58103cfa17316ac8c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_MC09Z6Q61J3AGSW16WYF6JS5CC","sv":1,"table":"t1"}', 'c330aebec7ceb7d7b203d20bd1c37be42da0a30d44555c3b5bd5c60112d510d0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'target', '{"emptied":false,"partition":"p_SZX5319FQ5B5X447","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'c7f4380a3084263f18faf3aff8e8c9c239a2832b04e00d3f9747e96d6dfbf557', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.416Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '6c1855e3a325dce234c6e724676233bfaa15bd2dac79ca63abe7a87e56b1b5ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '3ad4037e21b60c74377c178ccc6f4fcc3141c90071ab923f5f5b449829c44508', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request_key', '{"key":"09ef77ca77da71f3c7bb0fefd94e13c6fc140d25ee58b4abf8ea1af1bbdafc71"}', 'f3a021416afa94549787158e972b06d21478cf7a52e86f60d6d0c67d56d62a3d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'request', '{"intent":"revoke","row":"r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ","table":"household.expenses","ver":"v17.0"}', '38831529055166b64d10a68cf9547eac6faca688ae282232158e2910bfa626e0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ARKVPTEFRDXCQZ1M"}', '5d2261180ab715665066c15a5bca22567699d44b5b6d79d1bbfe0f6b53de2ea0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'op_sources', '[26]', '9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ","sv":1,"table":"t1"}', '4bf668b7aeef16664baaa42d7201bb31ea3e3c3f3966ba2dcb6c79341c0e635b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (28, 'target', '{"emptied":true,"partition":"p_R5VG913XB1HT3VV5","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '4e68951c860f2601b194a28e142020e44fbbcdbdd84922a0c35f21f448b6b7dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.432Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'd88b3e5cb9e0071a7a57e1a84c02942e0074f2f808cf6f42d9e9d1e2f4246704', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', 'ba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f2', '"9"', '986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f3', '"snack"', '176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_H65G22XG2WYJ6A88J02KC7SM6F","table":"t1"}', 'dc08b51b6bca0fbbc9ac031545823d9d5bb6e6dff160357f476d6c2786382d3e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request_key', '{"key":"b6872c05559936116b1765f4852526ebcdb35ae9c46c4593cb7948a02aef1173"}', '42e6871928f7fbd8aa2289aaafa558c91c49efced88a5b807821dca48d26d512', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RAPKA2PP3B86JEWR"}', '6cd2aa488256bbefb844c054652b557031741fd814126e5be3aef2df89a857a1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_H65G22XG2WYJ6A88J02KC7SM6F","sv":1,"table":"t1"}', '93ed15bcb86229635b12d3540852960c5c3cebf2270150971c41f46500fb35e0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'key', '{"values":["2026-11-04"]}', '604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'target', '{"emptied":false,"partition":"p_VNN4EWCGW6G7PCDG","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '66f1d858cadfd8b84cac8d7934ff5bf0bf9ba3cb397042c3073ad87b69db88fc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.447Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'f2a31e4fbe6ba24e624f2142d09c626296f6c6f912981a3075d270414ea7a202', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_H65G22XG2WYJ6A88J02KC7SM6F","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', 'dc6666331fff239bd288c8f198703bd46bbcce49daa0b8d8530b0f94c641fb4d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request_key', '{"key":"a7117efcd6d34d60eef5ae954bc16a28207a08b701dfaa3afe2584d97bc11691"}', '007dfed39491bcc90a76fd9a9c80540c0579f970cbc4458c30ca25c58d16053a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'request', '{"intent":"revoke","row":"r_H65G22XG2WYJ6A88J02KC7SM6F","table":"household.expenses","ver":"v29.0"}', '436cc8dd5556d0553ff3d5177ca6c1e7a10ffdbcd99d70b286a16805fe4fec72', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_VMEKH1VFJJ5KKV06"}', 'ef3d34ed67e067d424cc4be8558313696c6fd1ad9edfd25b550a4d506b71f3fb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'op_sources', '[34]', 'cf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_H65G22XG2WYJ6A88J02KC7SM6F","sv":1,"table":"t1"}', '55a78633782e3ef80a7e5925dcb886e621725b4518368a9a31d001ee7b8ed916', NULL, NULL, NULL);
INSERT INTO public.content VALUES (36, 'target', '{"emptied":true,"partition":"p_VNN4EWCGW6G7PCDG","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '99f534879055570b5708edf61d4c1a744f20bbed3d7f955051d7be64f41efbfa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.460Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'b7f2b709f9f19f213bb7cae115741559449ab6af7cf5294065985cde18851b89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_H65G22XG2WYJ6A88J02KC7SM6F","table":"t1"}', 'b87fbb889032f4755ee6802ec95dcb3d12c0fe7fbfca70b31a2ca0ae9c60e8fc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request_key', '{"key":"0404aa3910adab8cb95198e8e1b2d8c91d292bb80bf5214d5fc17a85fe5beee1"}', '85aaf72c45ff722f113278619a0dec711c4008778dfe2bc394df3836bb2a1b93', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_H65G22XG2WYJ6A88J02KC7SM6F","table":"household.expenses"}', '47bf5e7e28ccce19872d9cc804337ea9b8fa6795b6ef49bdc2a8e0f35c511bae', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RFZ2DGX42D16JBG4"}', 'affd1ac5b2a7757bda7fa516f816feb04744291ca3c60d555d4d2ac31d802a12', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'op_sources', '[38]', '3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', 'dcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_H65G22XG2WYJ6A88J02KC7SM6F","sv":1,"table":"t1"}', '55a78633782e3ef80a7e5925dcb886e621725b4518368a9a31d001ee7b8ed916', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'target', '{"emptied":false,"partition":"p_VNN4EWCGW6G7PCDG","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '301fe7f291a6a8410ce61859e1d7f4b2452e638f0ce8710af306008b2091cb46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.475Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'afeed90e5d2aa31d7140acf6007f26e6d38d5e50027722788ef9567516b151a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/set/f2', '"32"', 'ca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', 'c14c2c0e8bdb82144dee32a42377f6222fca930302d5beb66bdb80644b2f2463', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request_key', '{"key":"7f31db12446d1fc0de8fc5ef69aee51c5c5e35039f749b6f0a6f7162e5b72631"}', 'adce36730c5053e51bdbd5153923405c65c56e09e5850283b39fb3d72a5ffdf3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'request', '{"intent":"update","row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', 'daa1de63c429627ea895e41fe9cb8ba3cca705dfac55fb1455ff27ad5de43bce', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_C1WH3HWA9DZ19M8M"}', '74b397260f76250a66bf08029fe25b3c2579fb983ef8c1da3bcb3be443f47b8a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', 'd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","sv":1,"table":"t1"}', '17e8904f3bdc134e22e49747cfbf9a9087ebd992dfca3c674e5bbfd8b2631783', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', 'a21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'target', '{"emptied":false,"partition":"p_SZX5319FQ5B5X447","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '2f49fb26b5f35a1d38b36577af0b4decb3975e8834400815c3c7afc1a49e5108', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.489Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'd6bf8421a7c71870266709f55c3313d520587138e78b1f750835b9ee95ec78e2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/set/f2', '"35"', '4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '119a82bebeedfa2b473ef8d4ab5e4cb16ed281927b869c17dfc0e350b53492fc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request_key', '{"key":"ab50b160bafaa83090d5bd6da659650a31319212f1d8db468cf1fb8cf8362585"}', '1648ddcaae53bb112b166d94c63fbc3918e9deb74445ad856744546e50ab3631', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'request', '{"intent":"update","row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', '0f7135a2d99a6142322592721156f0af181a12cd51b3e42d343dc97672b89843', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_B7HZ0TGYPHBB8A2P"}', '90fe710390a85d00c2230f3c0b749ac4cf51bf5b9e6cbd0e8f001e7fe0f0d018', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', 'ec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', 'b073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","sv":1,"table":"t1"}', '17e8904f3bdc134e22e49747cfbf9a9087ebd992dfca3c674e5bbfd8b2631783', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', 'fae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'target', '{"item":"pi_VVZ8BZ3RH4NYRRX4","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_B9JH2YW8AN7AH2SG7NM5NY0V7Y","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '6f11b94f0e77794c7121a5c6b80d4f2df5b1491c13288b3503391d2baaa210eb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.506Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '18bde6dcc01b32d513372b5ad4ec88d0b7e3f728382a5b3a891a60416175525d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_MC09Z6Q61J3AGSW16WYF6JS5CC","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '0aa24e137732e4bf9e5ee05c2a0011765ddbc9b68846ac9fbf85e0b3c124c3f6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f1', '"half of lunch"', 'c41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f2', '"r_MC09Z6Q61J3AGSW16WYF6JS5CC"', '3c239ba729cbb8f4c9bd0ab1691e72354562672196bd07b31ee84488e644f75d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_CR3GEPX0P414P9E55QDKEP56TJ","table":"t4"}', 'd4ccecfb811ba29f284b74c5c3c30e719a354059bf29c9ea25ac822dc53b25dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request_key', '{"key":"1852552adf200373e4ed8807a63638731461c1265dd9f18741058716c8152914"}', 'f3adeab1f14e765eb8576a8c8c155592b71e9ba75372f1d9ce70d345d590c7d7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_MC09Z6Q61J3AGSW16WYF6JS5CC","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_MC09Z6Q61J3AGSW16WYF6JS5CC","note":"half of lunch"},"table":"household.refunds"}', 'b51211a10de2b6c10fe50de755be85b2f6938e18d827bbf4a49af741695a8dad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_NK8SGR3PM52KEWRJ"}', 'f88219e5b8ce3a5b859ea3468b98cb792f1eacc60627d6400db85f5f7f742cda', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_MC09Z6Q61J3AGSW16WYF6JS5CC"}', '7e23bbb633b981b95c78844cacb002f94a545964dbc6f9013b3bb3805865eb70', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_CR3GEPX0P414P9E55QDKEP56TJ","sv":1,"table":"t4"}', '12521db52de4afac1397d20742abfbd601f2e0a0541f6dff3d594a26c108943f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.520Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '6bbee4a2cef5f69ab09fe933e171716512aecc993ca4c1f938192f02096038de', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f1', '"food"', '90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f2', '"5000"', '804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_PDS4KD1XVWZ0CT7FS6YBP9HDTX","intent":"update","table":"t2"}', '68af232810ecadcdc97fbeac147508833af1d72662b8ab7227171f85f5d17617', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request_key', '{"key":"f336efdcc878e015bd1ff77e436367142f01e24ea98218178d60e970f401728e"}', '532200100dc988d3165e9d47af550e663362f27f30866b8cb1a4d312d32c49c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', 'e8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_TZEWM17H5SW8FHHQ"}', '0888f9b064830ffb2f9365146429f95705a4dbdb13f65c7239f33c00717ddc52', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_PDS4KD1XVWZ0CT7FS6YBP9HDTX","intent":"update","op_index":0,"sv":1,"table":"t2"}', '970c1330478d5ae3053d33e4739693fd045ce172bdb75d9a2bdb8acedf0fed10', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'valid_sources', '[53]', '17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.534Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '5d967541084a0f7d4a0a51e73e9e1b45fb53315447cd381e2cd6d6da68d305b1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/set/f2', '"4000"', '91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_PDS4KD1XVWZ0CT7FS6YBP9HDTX","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '1e6847bca5e55ac91308e55870b533318464bfa3a3eed1e2e0a961302bd0a9e3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request_key', '{"key":"0d56050b855f1f43b345f17841773aba2f1b054b7e1f3d87e34413d392895ef0"}', 'c891d2bf69354f30361c80fe0fffb63254cd2de2007304c6b89b21b40839b54f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WP0VVFJ096B6FRKA"}', '6f26d1e5fdd0c30b5a957738dac9183af924e59d0204481a12c7d9059fcf83db', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', 'b903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'target', '{"cause":"request","entity":"e_PDS4KD1XVWZ0CT7FS6YBP9HDTX","intent":"update","op_index":0,"sv":1,"table":"t2"}', 'ce2e0ba08cc7abe1eb1050b48d77994145a6049ef4a4a3a6a98cf978cce28913', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'valid_sources', '[56]', '0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.549Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '54ec26181383c3853db6d4a11afd4b05cf3b4e35b1bf3269ce5bebff25848b38', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/set/f2', '"4500"', 'bf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_PDS4KD1XVWZ0CT7FS6YBP9HDTX","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '81573881cc7b1ccf939d3350a6b2add96768d557b586640706a1453cef683349', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request_key', '{"key":"54ce4d1f95b6ee9b2fbee7ac3d629b0ba786aacba2f9025fa2c908052cc314dc"}', '4c782c2b3adcd25f724eb3327e67d5323c2f70135ed48e8f85779e0d84f1c48c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', 'c5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ZR41N6W9XXFEWDZV"}', '92b6018d238a23158acbaa6f72b26b0cacd406f0e11beea1f7f2c66ee09b3715', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', 'f288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', 'ef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', 'ee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', 'e6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'target', '{"cause":"request","entity":"e_PDS4KD1XVWZ0CT7FS6YBP9HDTX","intent":"update","op_index":0,"sv":1,"table":"t2"}', 'ce2e0ba08cc7abe1eb1050b48d77994145a6049ef4a4a3a6a98cf978cce28913', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'valid_sources', '[59]', '8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/set/f3', '"12"', 'f9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', 'e2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', 'f6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', 'f698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'target', '{"entity":"e_PDS4KD1XVWZ0CT7FS6YBP9HDTX","item":"pi_Z5AJE6Q4MQKC3Z1R","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', 'd8eaf3f52a40b565a40be2dafff300b4a4ce1eac3af7f64e82b74a7d23f2f68f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.568Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '88318fc50c78d347ea594524ca6ca9a3247de69f3210217ef486ac7c81b51b0b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f2', '"k-1"', 'f613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f3', '"10"', '536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9","table":"t3"}', '5e3de94456e2a82c30578c9dbe9abb072b1a7a193b74b360ebb8ace74ff70b89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f2', '"k-2"', '242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f3', '"21"', '6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_GQQ6JZ2060A21TW2N3JSKP3QBT","table":"t3"}', '0efd14e1389ce673c64328a3cb0bc183e8c62f59e63d71d0d9df500f8bd1201e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', 'e0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_MM9N582E9PXHYFQC"}', '98ff30025e83fbef5df36b4e897bbc86fc2a96ab738292044f78bf980a7ed5f0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_05RZM169MM1RKESE"}', '195b82bdd94481dd31660b46e804ac9cffce40733ffe60a06711c00e591dec11', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', 'f1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', 'c5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9","sv":1,"table":"t3"}', '0454305743af5db8fbda94d4012a09cc784fe182e9dd59a0c7768a87f333bc75', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', 'a00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', 'db2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_GQQ6JZ2060A21TW2N3JSKP3QBT","sv":1,"table":"t3"}', 'f7a30547b04ec17c7e03872e1f7cbf97a24a65edb220ceb3bfb494cce4a280f3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.582Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'a640ee0aa1b32feb324053946b968cb4a6b8d24c90ba1099459125437c4a9ef1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/baseline', '{"f3":62}', '850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/noop', '["f1","f2"]', '8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '3e19dfe11ae31e019b050d098c1a3085351294985d7d3c6fd9c29a52a2780905', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_FS7RBJAWZ40084EX"}', '00d12b4308751752f9b9f96795af2c6bc8a5b54e9a24fc8a6bd781145b2c1f33', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', 'ea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', 'a85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9","sv":1,"table":"t3"}', '077c656339f0a5b0e97f1dd921adf410828d5dec75f33603ee70a3b3e0319123', NULL, NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_VNN4EWCGW6G7PCDG', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_SZX5319FQ5B5X447', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_SZX5319FQ5B5X447', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_SZX5319FQ5B5X447', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_R5VG913XB1HT3VV5', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_SZX5319FQ5B5X447', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_R5VG913XB1HT3VV5', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_VNN4EWCGW6G7PCDG', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_VNN4EWCGW6G7PCDG', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_VNN4EWCGW6G7PCDG', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_SZX5319FQ5B5X447', 1, 43);


--
-- Data for Name: events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.events VALUES (1, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.019Z","node_id":"n_SDF67RMQV8T74PVNMJNKG9G7J6","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', 'e7f95c29d5a80eccabef672ab008d053d031d533023cb8547faa5e7b5c95ac5c', 'tenant.genesis', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.019Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (2, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.279Z","prev_hash":"e7f95c29d5a80eccabef672ab008d053d031d533023cb8547faa5e7b5c95ac5c","seq":2,"slot":"sl_4863PJM0T2F6P28C","type":"schema.draft_submitted","v":1}', 'a571af3fff785f279454b531c884d6ff85ec0685835581cc12d2f2ae0b1e5908', 'schema.draft_submitted', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.279Z', 2, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (3, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.279Z","op":2,"prev_hash":"a571af3fff785f279454b531c884d6ff85ec0685835581cc12d2f2ae0b1e5908","seq":3,"slot":"sl_4863PJM0T2F6P28C","type":"schema.compiled","v":1}', '348c5999e55a178bbad9a5c769d12ae4f6b351fe2b5a815037392cb99bd8ea1e', 'schema.compiled', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.279Z', 2, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (4, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.279Z","op":2,"prev_hash":"348c5999e55a178bbad9a5c769d12ae4f6b351fe2b5a815037392cb99bd8ea1e","seq":4,"slot":"sl_4863PJM0T2F6P28C","type":"schema.confirmed","v":1}', 'e3c40c2c4d944b678e81671679f4feebf8bedeb0a9cf333d347d208344fa0966', 'schema.confirmed', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.279Z', 2, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (5, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.279Z","op":2,"prev_hash":"e3c40c2c4d944b678e81671679f4feebf8bedeb0a9cf333d347d208344fa0966","seq":5,"slot":"sl_4863PJM0T2F6P28C","type":"slot.policy_set","v":1}', 'a55567fbed25ccfb63d6d01da37e8837fbc97a35e803c6874fb7fa61c9e124ea', 'slot.policy_set', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.279Z', 2, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (6, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.279Z","op":2,"prev_hash":"a55567fbed25ccfb63d6d01da37e8837fbc97a35e803c6874fb7fa61c9e124ea","seq":6,"slot":"sl_4863PJM0T2F6P28C","type":"schema.switched","v":1}', '492a09176ca321abc8746d9f65d60f5222b8e4e91d2064522c110031e715641d', 'schema.switched', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.279Z', 2, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (7, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.319Z","prev_hash":"492a09176ca321abc8746d9f65d60f5222b8e4e91d2064522c110031e715641d","seq":7,"type":"principal.registered","v":1}', 'dc1cf78b008c7555fd31e8736baf7f25fd1a548ad873cca394d6504da60383d4', 'principal.registered', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.319Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (8, '{"actor":"u_NKQEWMKSZM06B1YTF9N9N8BPR7","at":"2026-12-03T12:13:31.325Z","prev_hash":"dc1cf78b008c7555fd31e8736baf7f25fd1a548ad873cca394d6504da60383d4","seq":8,"type":"principal.registered","v":1}', 'b5337ac8770921a6eb695d756644f25eeb36390162c2e73a3e70bcc0bda7c0cf', 'principal.registered', 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', '2026-12-03T12:13:31.325Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (9, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.330Z","prev_hash":"b5337ac8770921a6eb695d756644f25eeb36390162c2e73a3e70bcc0bda7c0cf","seq":9,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '1a2bef2e73818f5b6b483203744a6387b81d57900f3599a22a70be0b707d8527', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.330Z', 9, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (10, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.330Z","op":9,"prev_hash":"1a2bef2e73818f5b6b483203744a6387b81d57900f3599a22a70be0b707d8527","seq":10,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '2d5a9310c3d8ea2995f4035ca93f819fe529194d1dd03cd51100a70532d1a50d', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.330Z', 9, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (11, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.330Z","op":9,"prev_hash":"2d5a9310c3d8ea2995f4035ca93f819fe529194d1dd03cd51100a70532d1a50d","seq":11,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', 'cfa9de807342df60691292fb79954a9052d0ccae7b1d054e2c120d80a2a3d23e', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.330Z', 9, 'sl_4863PJM0T2F6P28C', 't1', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', NULL);
INSERT INTO public.events VALUES (12, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.330Z","op":9,"prev_hash":"cfa9de807342df60691292fb79954a9052d0ccae7b1d054e2c120d80a2a3d23e","seq":12,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', 'a5feb5f2b5cccb0c2f903f7f6c812c11778a21848833077d7e849e27488bb308', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.330Z', 9, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (13, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.364Z","prev_hash":"a5feb5f2b5cccb0c2f903f7f6c812c11778a21848833077d7e849e27488bb308","seq":13,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', 'faeca0b3f4d62c484fe58c5b60c476aa7a75b70aecd2d5830d86bd1159164801', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.364Z', 13, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (14, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.364Z","op":13,"prev_hash":"faeca0b3f4d62c484fe58c5b60c476aa7a75b70aecd2d5830d86bd1159164801","seq":14,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '41d5ce1bd01f3dfdd66dd5692039f976f54508c04727b5f0df265697d2f9557d', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.364Z', 13, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (15, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.364Z","op":13,"prev_hash":"41d5ce1bd01f3dfdd66dd5692039f976f54508c04727b5f0df265697d2f9557d","seq":15,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '76022467d2ae956f09cd83507323d923637d20f2b4b3be2bb3988556e4b38f8e', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.364Z', 13, 'sl_4863PJM0T2F6P28C', 't1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', NULL);
INSERT INTO public.events VALUES (16, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.364Z","op":13,"prev_hash":"76022467d2ae956f09cd83507323d923637d20f2b4b3be2bb3988556e4b38f8e","seq":16,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', 'ebb24f1db957daeeaff81e99099d5fc875622475e354fc9034d5b70c8d921bfe', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.364Z', 13, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (17, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.382Z","prev_hash":"ebb24f1db957daeeaff81e99099d5fc875622475e354fc9034d5b70c8d921bfe","seq":17,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '82c0605147eec773b96e0dd8f5694c77461c8f3a65599219b5c3701d3c9b15b0', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.382Z', 17, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (18, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.382Z","op":17,"prev_hash":"82c0605147eec773b96e0dd8f5694c77461c8f3a65599219b5c3701d3c9b15b0","seq":18,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', 'b9df25f7ac8cc386d6e24d517a70ad4cdb6c26c379f98eb327b7b56416e7fe75', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.382Z', 17, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (19, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.382Z","op":17,"prev_hash":"b9df25f7ac8cc386d6e24d517a70ad4cdb6c26c379f98eb327b7b56416e7fe75","seq":19,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', 'b3673cbb3a87bad80a3f973c9a5220f6b7889874021a21373e9ad0a58874afd0', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.382Z', 17, 'sl_4863PJM0T2F6P28C', 't1', 'r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', NULL);
INSERT INTO public.events VALUES (20, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.382Z","op":17,"prev_hash":"b3673cbb3a87bad80a3f973c9a5220f6b7889874021a21373e9ad0a58874afd0","seq":20,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', '33f143a3b0224efa14b9d2f1275c60df58711dcf9a9c5ffa3bfd2d4daf5f2464', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.382Z', 17, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (21, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.401Z","prev_hash":"33f143a3b0224efa14b9d2f1275c60df58711dcf9a9c5ffa3bfd2d4daf5f2464","seq":21,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '4dad443a2cea73885bbb60e67dd9481d373847d45e271a3d12af6d29e603a481', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.401Z', 21, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (22, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.401Z","op":21,"prev_hash":"4dad443a2cea73885bbb60e67dd9481d373847d45e271a3d12af6d29e603a481","seq":22,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', 'ed643937fa9c12e985ab5937cc50f69d200d4a55760dd72cf0a8cfbb4707b248', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.401Z', 21, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (23, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.401Z","op":21,"prev_hash":"ed643937fa9c12e985ab5937cc50f69d200d4a55760dd72cf0a8cfbb4707b248","seq":23,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '4919bd3ac4da82b684bb27b23016bbb74e32fd1103e7fb90292b466e2f437e74', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.401Z', 21, 'sl_4863PJM0T2F6P28C', 't1', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', NULL);
INSERT INTO public.events VALUES (24, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.401Z","op":21,"prev_hash":"4919bd3ac4da82b684bb27b23016bbb74e32fd1103e7fb90292b466e2f437e74","seq":24,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', 'ff1bfc93cd79e7806622b1a8c68385836275b1189b0083af5b85cbec9148f08d', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.401Z', 21, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (25, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.416Z","prev_hash":"ff1bfc93cd79e7806622b1a8c68385836275b1189b0083af5b85cbec9148f08d","seq":25,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '9c88cb9ba7b389342de2b263f1008356394404dbd37c76e23eeb29f37acc7818', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.416Z', 25, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (26, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.416Z","op":25,"prev_hash":"9c88cb9ba7b389342de2b263f1008356394404dbd37c76e23eeb29f37acc7818","seq":26,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', 'ad26425b6f3e4c5a137ed84e0fb20813203016344c7e1c0af62919c4105fa601', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.416Z', 25, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (27, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.416Z","op":25,"prev_hash":"ad26425b6f3e4c5a137ed84e0fb20813203016344c7e1c0af62919c4105fa601","seq":27,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '0a8b2b523678c4635497fb1477f63f86a81e96886b398e6fb27b67f24d9413a9', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.416Z', 25, 'sl_4863PJM0T2F6P28C', 't1', 'r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', NULL);
INSERT INTO public.events VALUES (28, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.416Z","op":25,"prev_hash":"0a8b2b523678c4635497fb1477f63f86a81e96886b398e6fb27b67f24d9413a9","seq":28,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', '11ad5a7d73a45d2a44b39914be53a30fad83450e2890fb3efcbdfbb1f085a483', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.416Z', 25, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (29, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.432Z","prev_hash":"11ad5a7d73a45d2a44b39914be53a30fad83450e2890fb3efcbdfbb1f085a483","seq":29,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '598585e4cd2bcd66823ccfdb5e30d7e86a97e5876266cba2382666fa79654008', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.432Z', 29, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (30, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.432Z","op":29,"prev_hash":"598585e4cd2bcd66823ccfdb5e30d7e86a97e5876266cba2382666fa79654008","seq":30,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '32e953a58058583d7d8bdde1aaa371a72d1c17267748172ffe5a02d77ba5e111', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.432Z', 29, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (31, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.432Z","op":29,"prev_hash":"32e953a58058583d7d8bdde1aaa371a72d1c17267748172ffe5a02d77ba5e111","seq":31,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '3a6c682b9495df6d0c64a112b33c741d24cfa91b73c6ba73cda62888bbaae5f3', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.432Z', 29, 'sl_4863PJM0T2F6P28C', 't1', 'r_H65G22XG2WYJ6A88J02KC7SM6F', NULL);
INSERT INTO public.events VALUES (32, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.432Z","op":29,"prev_hash":"3a6c682b9495df6d0c64a112b33c741d24cfa91b73c6ba73cda62888bbaae5f3","seq":32,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', 'fe7a32125f729ae29fc83f32e44007c19979e7d7ce55e865b0f3ffb1e59a906c', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.432Z', 29, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (33, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.447Z","prev_hash":"fe7a32125f729ae29fc83f32e44007c19979e7d7ce55e865b0f3ffb1e59a906c","seq":33,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', 'c99eace93c58c7157f8406dee56689953b45a24c08fe7907e3ae8ccbb74dbde5', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.447Z', 33, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (34, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.447Z","op":33,"prev_hash":"c99eace93c58c7157f8406dee56689953b45a24c08fe7907e3ae8ccbb74dbde5","seq":34,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '616c9cbacbf96686aeb7f5d676ba5400615612fee70cbc10d143a151f5171524', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.447Z', 33, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (35, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.447Z","op":33,"prev_hash":"616c9cbacbf96686aeb7f5d676ba5400615612fee70cbc10d143a151f5171524","seq":35,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', 'a153854c57efd6c8254b458dde4cc71f3f69f44e2f800a75ec16e9c23d1adf37', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.447Z', 33, 'sl_4863PJM0T2F6P28C', 't1', 'r_H65G22XG2WYJ6A88J02KC7SM6F', NULL);
INSERT INTO public.events VALUES (36, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.447Z","op":33,"prev_hash":"a153854c57efd6c8254b458dde4cc71f3f69f44e2f800a75ec16e9c23d1adf37","seq":36,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', '75a80194b54a73858bc70ffc92b42a1cd608340aebcfe4cc8970cb8a0d3d5b00', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.447Z', 33, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (37, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.460Z","prev_hash":"75a80194b54a73858bc70ffc92b42a1cd608340aebcfe4cc8970cb8a0d3d5b00","seq":37,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '5cec734eef2043a92b4fc45914f4c21b6a68ff427e3be67f32ed271c7b6c1e29', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.460Z', 37, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (38, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.460Z","op":37,"prev_hash":"5cec734eef2043a92b4fc45914f4c21b6a68ff427e3be67f32ed271c7b6c1e29","seq":38,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', 'b283db37945c9949831ca01cc56f7a8d7020e55c856e5e5320990c00c16d8e60', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.460Z', 37, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (39, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.460Z","op":37,"prev_hash":"b283db37945c9949831ca01cc56f7a8d7020e55c856e5e5320990c00c16d8e60","seq":39,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', 'cf2ccae332d11986efe548cd45bc5ea318a975500eee894f4563b6442af22a5d', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.460Z', 37, 'sl_4863PJM0T2F6P28C', 't1', 'r_H65G22XG2WYJ6A88J02KC7SM6F', NULL);
INSERT INTO public.events VALUES (40, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.460Z","op":37,"prev_hash":"cf2ccae332d11986efe548cd45bc5ea318a975500eee894f4563b6442af22a5d","seq":40,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', '8ffd442af4696d289c9e25551c26a5b1c896fa333132fb84e778405c70a84ff4', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.460Z', 37, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (41, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.475Z","prev_hash":"8ffd442af4696d289c9e25551c26a5b1c896fa333132fb84e778405c70a84ff4","seq":41,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '9462502bf04e5007011d15a1f73411ccec653d9c447c52f07dbcff30c4ae037e', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.475Z', 41, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (42, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.475Z","op":41,"prev_hash":"9462502bf04e5007011d15a1f73411ccec653d9c447c52f07dbcff30c4ae037e","seq":42,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', 'de3b73f9cb0e8e1ca4d0f79f98c3310fad915a4115084c318e3c82c84b6090b6', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.475Z', 41, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (43, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.475Z","op":41,"prev_hash":"de3b73f9cb0e8e1ca4d0f79f98c3310fad915a4115084c318e3c82c84b6090b6","seq":43,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '6d258a05a146d3b78b993ac07620fb39b76191be68bd9dbd40107da8ab4e874d', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.475Z', 41, 'sl_4863PJM0T2F6P28C', 't1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', NULL);
INSERT INTO public.events VALUES (44, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.475Z","op":41,"prev_hash":"6d258a05a146d3b78b993ac07620fb39b76191be68bd9dbd40107da8ab4e874d","seq":44,"slot":"sl_4863PJM0T2F6P28C","type":"write.derived","v":1}', '13cc182ea4438c4e2476a4b2816256011820afdfe0d03689dd94a429dd35af39', 'write.derived', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.475Z', 41, 'sl_4863PJM0T2F6P28C', 't5', NULL, NULL);
INSERT INTO public.events VALUES (45, '{"actor":"ci_DJF9CDBHXY0EA7ZFR8PCKP78J1","at":"2026-12-03T12:13:31.489Z","prev_hash":"13cc182ea4438c4e2476a4b2816256011820afdfe0d03689dd94a429dd35af39","seq":45,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '6650afde9c7206db4c1a5907edf55f44422de5e86aa947c5ccf68a2c97bd5727', 'write.head', 'ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', '2026-12-03T12:13:31.489Z', 45, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (46, '{"actor":"ci_DJF9CDBHXY0EA7ZFR8PCKP78J1","at":"2026-12-03T12:13:31.489Z","op":45,"prev_hash":"6650afde9c7206db4c1a5907edf55f44422de5e86aa947c5ccf68a2c97bd5727","seq":46,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '4133c19c2fb8ea2a115044f7257736211adb9f976200bd1b5688adbad0b123fa', 'source.recorded', 'ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', '2026-12-03T12:13:31.489Z', 45, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (47, '{"actor":"ci_DJF9CDBHXY0EA7ZFR8PCKP78J1","at":"2026-12-03T12:13:31.489Z","op":45,"prev_hash":"4133c19c2fb8ea2a115044f7257736211adb9f976200bd1b5688adbad0b123fa","seq":47,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', 'b39c33d92349c7579e9d022c4bbaac639800f6cffb381d2cab9db5767d197f88', 'write.base', 'ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', '2026-12-03T12:13:31.489Z', 45, 'sl_4863PJM0T2F6P28C', 't1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', NULL);
INSERT INTO public.events VALUES (48, '{"actor":"ci_DJF9CDBHXY0EA7ZFR8PCKP78J1","at":"2026-12-03T12:13:31.489Z","op":45,"prev_hash":"b39c33d92349c7579e9d022c4bbaac639800f6cffb381d2cab9db5767d197f88","seq":48,"slot":"sl_4863PJM0T2F6P28C","type":"item.created","v":1}', '14fb2d5bf4672327c099bdd928b63e6c4e7f754c74af8de5679722283ae48378', 'item.created', 'ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', '2026-12-03T12:13:31.489Z', 45, 'sl_4863PJM0T2F6P28C', 't1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 47);
INSERT INTO public.events VALUES (49, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.506Z","prev_hash":"14fb2d5bf4672327c099bdd928b63e6c4e7f754c74af8de5679722283ae48378","seq":49,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', 'f3fb7f90d38f9812c2ce6dd1faa12e09944ddcbc2fd34a37a768d4dc0ca60d49', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.506Z', 49, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (50, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.506Z","op":49,"prev_hash":"f3fb7f90d38f9812c2ce6dd1faa12e09944ddcbc2fd34a37a768d4dc0ca60d49","seq":50,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '29c7ca1e8b96073426097a03c1bf39099e4fca8de5c297b20677a870e630645e', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.506Z', 49, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (51, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.506Z","op":49,"prev_hash":"29c7ca1e8b96073426097a03c1bf39099e4fca8de5c297b20677a870e630645e","seq":51,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '67f23f403766fefb03bbea6739477b46994b190ca0cd09086f34ebfb46e37131', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.506Z', 49, 'sl_4863PJM0T2F6P28C', 't4', 'r_CR3GEPX0P414P9E55QDKEP56TJ', NULL);
INSERT INTO public.events VALUES (52, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.520Z","prev_hash":"67f23f403766fefb03bbea6739477b46994b190ca0cd09086f34ebfb46e37131","seq":52,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '7413f92c0f23d58f0bfce42e063fd55e5945c87c22b2348c6aef7a9e3ca30723', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.520Z', 52, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (53, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.520Z","op":52,"prev_hash":"7413f92c0f23d58f0bfce42e063fd55e5945c87c22b2348c6aef7a9e3ca30723","seq":53,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', 'db31fd0fd1ec58095163f5fdfe1324c13d77c467a44bf0a6301201639e7d687f', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.520Z', 52, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (54, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.520Z","op":52,"prev_hash":"db31fd0fd1ec58095163f5fdfe1324c13d77c467a44bf0a6301201639e7d687f","seq":54,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '60ced905b063800a8a3912576ab2960f54f19286fb0186f7567f4db96f580026', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.520Z', 52, 'sl_4863PJM0T2F6P28C', 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', NULL);
INSERT INTO public.events VALUES (55, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.534Z","prev_hash":"60ced905b063800a8a3912576ab2960f54f19286fb0186f7567f4db96f580026","seq":55,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '19592d15bf875c3c4d5d3d3b19ac57689d0425bdd30536736df64e04679771ec', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.534Z', 55, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (56, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.534Z","op":55,"prev_hash":"19592d15bf875c3c4d5d3d3b19ac57689d0425bdd30536736df64e04679771ec","seq":56,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '8555fc259edf482cea2543354f2addb76682a995c436a2c0ea97d8a073658939', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.534Z', 55, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (57, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.534Z","op":55,"prev_hash":"8555fc259edf482cea2543354f2addb76682a995c436a2c0ea97d8a073658939","seq":57,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '3786082d0fa574dca63627d54b5e13c9b5b045b56dfd9276945105044c0c07fc', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.534Z', 55, 'sl_4863PJM0T2F6P28C', 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', NULL);
INSERT INTO public.events VALUES (58, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.549Z","prev_hash":"3786082d0fa574dca63627d54b5e13c9b5b045b56dfd9276945105044c0c07fc","seq":58,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', 'c50f2bf53f6777ff51089bf8693e4a0087f1f80f892764ec79430c019b0076b4', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.549Z', 58, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (59, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.549Z","op":58,"prev_hash":"c50f2bf53f6777ff51089bf8693e4a0087f1f80f892764ec79430c019b0076b4","seq":59,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '94c40f837ca4f7262e5fae4622c81303b732dd5fc7605884addf2616bf049768', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.549Z', 58, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (60, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.549Z","op":58,"prev_hash":"94c40f837ca4f7262e5fae4622c81303b732dd5fc7605884addf2616bf049768","seq":60,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', 'e9bd14d7ad7c944365c9bd70dfe2ef0b6a4b8a4d384b968ccfdac5caca44ff79', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.549Z', 58, 'sl_4863PJM0T2F6P28C', 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', NULL);
INSERT INTO public.events VALUES (61, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.549Z","op":58,"prev_hash":"e9bd14d7ad7c944365c9bd70dfe2ef0b6a4b8a4d384b968ccfdac5caca44ff79","seq":61,"slot":"sl_4863PJM0T2F6P28C","type":"item.created","v":1}', 'a80ae447ef620037d4ecb2e0274a12dc7972452d7cb968f5adb39da96367cdc2', 'item.created', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.549Z', 58, 'sl_4863PJM0T2F6P28C', 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 60);
INSERT INTO public.events VALUES (62, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.568Z","prev_hash":"a80ae447ef620037d4ecb2e0274a12dc7972452d7cb968f5adb39da96367cdc2","seq":62,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', '63c24243d583004ea56bc4f7b270684f2969b1f8b8899beec54a17983f7535a9', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.568Z', 62, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (63, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.568Z","op":62,"prev_hash":"63c24243d583004ea56bc4f7b270684f2969b1f8b8899beec54a17983f7535a9","seq":63,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '3594c2203a0f2504162f730b7f12e958663eb5af89f12353f2552cca96bc6eb1', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.568Z', 62, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (64, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.568Z","op":62,"prev_hash":"3594c2203a0f2504162f730b7f12e958663eb5af89f12353f2552cca96bc6eb1","seq":64,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', 'edc5ca97f46afd226cf22b0099cf4854b351ebeb1045488dcf719d503b5c5167', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.568Z', 62, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (65, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.568Z","op":62,"prev_hash":"edc5ca97f46afd226cf22b0099cf4854b351ebeb1045488dcf719d503b5c5167","seq":65,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', 'b7e47af21bf098698ee959e463b91ac37756a30de9384fd6aa878650525c07b6', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.568Z', 62, 'sl_4863PJM0T2F6P28C', 't3', 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', NULL);
INSERT INTO public.events VALUES (66, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.568Z","op":62,"prev_hash":"b7e47af21bf098698ee959e463b91ac37756a30de9384fd6aa878650525c07b6","seq":66,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '0144202196df7f1061dd1d2e91542494c109c23b31c93894d4546e835d18af89', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.568Z', 62, 'sl_4863PJM0T2F6P28C', 't3', 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', NULL);
INSERT INTO public.events VALUES (67, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.582Z","prev_hash":"0144202196df7f1061dd1d2e91542494c109c23b31c93894d4546e835d18af89","seq":67,"slot":"sl_4863PJM0T2F6P28C","type":"write.head","v":1}', 'fa96a8c318c6a41512810565e13c5b7676b5f4ea870561c82c8165aab4accace', 'write.head', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.582Z', 67, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (68, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.582Z","op":67,"prev_hash":"fa96a8c318c6a41512810565e13c5b7676b5f4ea870561c82c8165aab4accace","seq":68,"slot":"sl_4863PJM0T2F6P28C","type":"source.recorded","v":1}', '882004846f4db280f05b44d3f165f96656d57c7123d8dc9695e890725807516b', 'source.recorded', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.582Z', 67, 'sl_4863PJM0T2F6P28C', NULL, NULL, NULL);
INSERT INTO public.events VALUES (69, '{"actor":"ci_W2THKYK3MGWXTSV9AEABP0D63P","at":"2026-12-03T12:13:31.582Z","op":67,"prev_hash":"882004846f4db280f05b44d3f165f96656d57c7123d8dc9695e890725807516b","seq":69,"slot":"sl_4863PJM0T2F6P28C","type":"write.base","v":1}', '0639d3a3e7cd6d9fa56b90b63296b5051854c3b4ec1eacec1528405a205a6a70', 'write.base', 'ci_W2THKYK3MGWXTSV9AEABP0D63P', '2026-12-03T12:13:31.582Z', 67, 'sl_4863PJM0T2F6P28C', 't3', 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', NULL);


--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'disputed', 'pi_VVZ8BZ3RH4NYRRX4', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'awaiting', 'pi_Z5AJE6Q4MQKC3Z1R', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'ver', 41, 0, 'rd_3P1P4ZEF9FP3S1XV');
INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'r_H65G22XG2WYJ6A88J02KC7SM6F', 'ver', 37, 0, 'rd_3P1P4ZEF9FP3S1XV');
INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'ver', 21, 0, 'rd_3P1P4ZEF9FP3S1XV');
INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'ver', 55, 0, 'rd_B1XBJNSW2MJSEEVC');
INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'ver', 67, 0, 'rd_49P0NNWQ0GWEQW7J');
INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'ver', 62, 0, 'rd_49P0NNWQ0GWEQW7J');
INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'r_CR3GEPX0P414P9E55QDKEP56TJ', 'ver', 49, 0, 'rd_45PK4S69JKYC86C3');
INSERT INTO public.last_read VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', '', 'sl_4863PJM0T2F6P28C', 'sv', 1, 0, 'rd_W3DG733505H4272F');
INSERT INTO public.last_read VALUES ('ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', '', 'sl_4863PJM0T2F6P28C', 'sv', 1, 0, 'rd_Y019WNZ6FJPY6JA4');
INSERT INTO public.last_read VALUES ('ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', '', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'ver', 21, 0, 'rd_Y019WNZ6FJPY6JA4');
INSERT INTO public.last_read VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', '', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'ver', 41, 0, 'rd_956JX96F6CNBYSMR');
INSERT INTO public.last_read VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', '', 'r_H65G22XG2WYJ6A88J02KC7SM6F', 'ver', 37, 0, 'rd_956JX96F6CNBYSMR');
INSERT INTO public.last_read VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', '', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'ver', 21, 0, 'rd_956JX96F6CNBYSMR');
INSERT INTO public.last_read VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', '', 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'ver', 67, 0, 'rd_Q4ACBWKSXPW7CKBN');
INSERT INTO public.last_read VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', '', 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'ver', 62, 0, 'rd_Q4ACBWKSXPW7CKBN');
INSERT INTO public.last_read VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', '', 'sl_4863PJM0T2F6P28C', 'sv', 1, 0, 'rd_JCR20F9MJR31TME0');
INSERT INTO public.last_read VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', '', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'ver', 55, 0, 'rd_JCR20F9MJR31TME0');


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '5');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_N2QVJSMVGZNJV2ETTS1V2RJSC0');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_SZX5319FQ5B5X447', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_R5VG913XB1HT3VV5', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_VNN4EWCGW6G7PCDG', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_VVZ8BZ3RH4NYRRX4', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_VVZ8BZ3RH4NYRRX4', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_VVZ8BZ3RH4NYRRX4', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_VVZ8BZ3RH4NYRRX4', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_Z5AJE6Q4MQKC3Z1R', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_Z5AJE6Q4MQKC3Z1R', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_Z5AJE6Q4MQKC3Z1R', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_Z5AJE6Q4MQKC3Z1R', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_Z5AJE6Q4MQKC3Z1R', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_Z5AJE6Q4MQKC3Z1R', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_VVZ8BZ3RH4NYRRX4', 'conflict', 'sl_4863PJM0T2F6P28C', 't1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'open', NULL, 45);
INSERT INTO public.pending_items VALUES ('pi_Z5AJE6Q4MQKC3Z1R', 'awaiting_confirmation', 'sl_4863PJM0T2F6P28C', 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'open', NULL, 58);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_CR3GEPX0P414P9E55QDKEP56TJ', 't1', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_W2THKYK3MGWXTSV9AEABP0D63P');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_NKQEWMKSZM06B1YTF9N9N8BPR7', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_W2THKYK3MGWXTSV9AEABP0D63P', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_3P1P4ZEF9FP3S1XV', 1, 'ci_W2THKYK3MGWXTSV9AEABP0D63P', NULL, '2026-12-03T12:13:31.592Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_B1XBJNSW2MJSEEVC', 2, 'ci_W2THKYK3MGWXTSV9AEABP0D63P', NULL, '2026-12-03T12:13:31.602Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-03"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_49P0NNWQ0GWEQW7J', 3, 'ci_W2THKYK3MGWXTSV9AEABP0D63P', NULL, '2026-12-03T12:13:31.609Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_45PK4S69JKYC86C3', 4, 'ci_W2THKYK3MGWXTSV9AEABP0D63P', NULL, '2026-12-03T12:13:31.615Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_W3DG733505H4272F', 5, 'ci_W2THKYK3MGWXTSV9AEABP0D63P', NULL, '2026-12-03T12:13:31.622Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_Y019WNZ6FJPY6JA4', 6, 'ci_DJF9CDBHXY0EA7ZFR8PCKP78J1', NULL, '2026-12-03T12:13:31.628Z', 67, 'history', false, false, 'sl_4863PJM0T2F6P28C', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_MC09Z6Q61J3AGSW16WYF6JS5CC"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_956JX96F6CNBYSMR', 7, 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', NULL, '2026-12-03T12:13:31.635Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_Q4ACBWKSXPW7CKBN', 8, 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', NULL, '2026-12-03T12:13:31.642Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_0A1WZ5RBX8GBFQDC', 9, 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', NULL, '2026-12-03T12:13:31.648Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_JCR20F9MJR31TME0', 10, 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', NULL, '2026-12-03T12:13:31.653Z', 67, 'query', false, false, 'sl_4863PJM0T2F6P28C', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_2ZDDKHBT621CQSDR', 11, 'u_NKQEWMKSZM06B1YTF9N9N8BPR7', NULL, '2026-12-03T12:13:31.658Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_3P1P4ZEF9FP3S1XV', 0, 't1', 'r_H65G22XG2WYJ6A88J02KC7SM6F', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_3P1P4ZEF9FP3S1XV', 1, 't1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_3P1P4ZEF9FP3S1XV', 2, 't1', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B1XBJNSW2MJSEEVC', 0, 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_49P0NNWQ0GWEQW7J', 0, 't3', 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_49P0NNWQ0GWEQW7J', 1, 't3', 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_45PK4S69JKYC86C3', 0, 't4', 'r_CR3GEPX0P414P9E55QDKEP56TJ', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_W3DG733505H4272F', 0, 't5', 'p_SZX5319FQ5B5X447', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_W3DG733505H4272F', 1, 't5', 'p_VNN4EWCGW6G7PCDG', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Y019WNZ6FJPY6JA4', 0, 't1', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_956JX96F6CNBYSMR', 0, 't1', 'r_H65G22XG2WYJ6A88J02KC7SM6F', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_956JX96F6CNBYSMR', 1, 't1', 'r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_956JX96F6CNBYSMR', 2, 't1', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Q4ACBWKSXPW7CKBN', 0, 't3', 'r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Q4ACBWKSXPW7CKBN', 1, 't3', 'r_GQQ6JZ2060A21TW2N3JSKP3QBT', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0A1WZ5RBX8GBFQDC', 0, 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JCR20F9MJR31TME0', 0, 't2', 'e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('55bb33f8dc21abbf8c2713c24a4bb150e76ec4f269fb979c04939e39eff625aa', 2, '2026-12-03T12:13:31.279Z', NULL);
INSERT INTO public.request_keys VALUES ('2e672e2e275daf239e5136591a0cad13731342cfd37b3eec48037d75a089d89a', 9, '2026-12-03T12:13:31.330Z', NULL);
INSERT INTO public.request_keys VALUES ('6a37572f2ec0d39821e48d204c573f6bc02bb90db4d9c58b929814c6c5e13a12', 13, '2026-12-03T12:13:31.364Z', NULL);
INSERT INTO public.request_keys VALUES ('1afe10a714b9aa528371490ad453ea09b5ca09fefa5d9d573ac8f1b9c63f4e72', 17, '2026-12-03T12:13:31.382Z', NULL);
INSERT INTO public.request_keys VALUES ('069381ab72afcf661ca4620184cb30b17818d5dd213b2ccd95fe04139a9eb617', 21, '2026-12-03T12:13:31.401Z', NULL);
INSERT INTO public.request_keys VALUES ('09ef77ca77da71f3c7bb0fefd94e13c6fc140d25ee58b4abf8ea1af1bbdafc71', 25, '2026-12-03T12:13:31.416Z', NULL);
INSERT INTO public.request_keys VALUES ('b6872c05559936116b1765f4852526ebcdb35ae9c46c4593cb7948a02aef1173', 29, '2026-12-03T12:13:31.432Z', NULL);
INSERT INTO public.request_keys VALUES ('a7117efcd6d34d60eef5ae954bc16a28207a08b701dfaa3afe2584d97bc11691', 33, '2026-12-03T12:13:31.447Z', NULL);
INSERT INTO public.request_keys VALUES ('0404aa3910adab8cb95198e8e1b2d8c91d292bb80bf5214d5fc17a85fe5beee1', 37, '2026-12-03T12:13:31.460Z', NULL);
INSERT INTO public.request_keys VALUES ('7f31db12446d1fc0de8fc5ef69aee51c5c5e35039f749b6f0a6f7162e5b72631', 41, '2026-12-03T12:13:31.475Z', NULL);
INSERT INTO public.request_keys VALUES ('ab50b160bafaa83090d5bd6da659650a31319212f1d8db468cf1fb8cf8362585', 45, '2026-12-03T12:13:31.489Z', NULL);
INSERT INTO public.request_keys VALUES ('1852552adf200373e4ed8807a63638731461c1265dd9f18741058716c8152914', 49, '2026-12-03T12:13:31.506Z', NULL);
INSERT INTO public.request_keys VALUES ('f336efdcc878e015bd1ff77e436367142f01e24ea98218178d60e970f401728e', 52, '2026-12-03T12:13:31.520Z', NULL);
INSERT INTO public.request_keys VALUES ('0d56050b855f1f43b345f17841773aba2f1b054b7e1f3d87e34413d392895ef0', 55, '2026-12-03T12:13:31.534Z', NULL);
INSERT INTO public.request_keys VALUES ('54ce4d1f95b6ee9b2fbee7ac3d629b0ba786aacba2f9025fa2c908052cc314dc', 58, '2026-12-03T12:13:31.549Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_MC09Z6Q61J3AGSW16WYF6JS5CC', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_H65G22XG2WYJ6A88J02KC7SM6F', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_CR3GEPX0P414P9E55QDKEP56TJ', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_GQQ6JZ2060A21TW2N3JSKP3QBT', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_4863PJM0T2F6P28C', 1, 3, 'd_DBEPZ9ES2Q1TJ0KY', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_4863PJM0T2F6P28C', 'household', 'Asia/Shanghai', 1, 5, 1);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_R49K77PA4646DAT5', 'user_message', 'user_stated', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (14, 's_7SNAE5AADPC5AXBP', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (18, 's_Q1P44A7S7ZBJMDN6', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (22, 's_Q5RDQ4YPGFTDNZEB', 'user_message', 'user_stated', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (26, 's_ARKVPTEFRDXCQZ1M', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (30, 's_RAPKA2PP3B86JEWR', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (34, 's_VMEKH1VFJJ5KKV06', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (38, 's_RFZ2DGX42D16JBG4', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (42, 's_C1WH3HWA9DZ19M8M', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (46, 's_B7HZ0TGYPHBB8A2P', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (50, 's_NK8SGR3PM52KEWRJ', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (53, 's_TZEWM17H5SW8FHHQ', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (56, 's_WP0VVFJ096B6FRKA', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (59, 's_ZR41N6W9XXFEWDZV', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (63, 's_MM9N582E9PXHYFQC', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (64, 's_05RZM169MM1RKESE', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');
INSERT INTO public.sources VALUES (68, 's_FS7RBJAWZ40084EX', 'api_call', 'agent_inferred', 'sl_4863PJM0T2F6P28C', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_MC09Z6Q61J3AGSW16WYF6JS5CC', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_H65G22XG2WYJ6A88J02KC7SM6F', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_MC09Z6Q61J3AGSW16WYF6JS5CC', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_NTRQ6EF31CMZQ9FXGBN9QVZZGJ', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_H65G22XG2WYJ6A88J02KC7SM6F', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_H65G22XG2WYJ6A88J02KC7SM6F', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_H65G22XG2WYJ6A88J02KC7SM6F', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_H65G22XG2WYJ6A88J02KC7SM6F', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_H65G22XG2WYJ6A88J02KC7SM6F', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_B9JH2YW8AN7AH2SG7NM5NY0V7Y', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_PDS4KD1XVWZ0CT7FS6YBP9HDTX', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_GQQ6JZ2060A21TW2N3JSKP3QBT', false, 'app', 'k-2', 21);
INSERT INTO public.t_t3_v1 VALUES ('r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', false, 'app', 'k-1', 12);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_GQQ6JZ2060A21TW2N3JSKP3QBT', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_7Z9QAKVDYMJ3FP6NY76ZNSVDC9', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_CR3GEPX0P414P9E55QDKEP56TJ', false, 'half of lunch', 'r_MC09Z6Q61J3AGSW16WYF6JS5CC');


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_CR3GEPX0P414P9E55QDKEP56TJ', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_CR3GEPX0P414P9E55QDKEP56TJ', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_MC09Z6Q61J3AGSW16WYF6JS5CC');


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
-- Name: content content_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content
    ADD CONSTRAINT content_pkey PRIMARY KEY (seq, path);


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
-- Name: events events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (seq);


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
    ADD CONSTRAINT request_keys_pkey PRIMARY KEY (key);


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
-- Name: events_op; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_op ON public.events USING btree (op);


--
-- Name: events_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_slot ON public.events USING btree (slot, seq);


--
-- Name: events_target_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_target_event ON public.events USING btree (target_event);


--
-- Name: events_target_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_target_row ON public.events USING btree (target_table, target_row, seq);


--
-- Name: events_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_type ON public.events USING btree (type);


--
-- Name: external_keys_holder; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_keys_holder ON public.external_keys USING btree (holder_row);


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
-- Name: t_t1_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t1_v1__ver_row ON public.t_t1_v1__ver USING btree (row_id, rec_from);


--
-- Name: t_t2_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t2_v1__ver_row ON public.t_t2_v1__ver USING btree (row_id, rec_from);


--
-- Name: t_t3_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t3_v1__ver_row ON public.t_t3_v1__ver USING btree (row_id, rec_from);


--
-- Name: t_t4_v1__ver_row; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX t_t4_v1__ver_row ON public.t_t4_v1__ver USING btree (row_id, rec_from);


--
-- PostgreSQL database dump complete
--

\unrestrict 1WB0w375npYEHdwSgVflDAXIMdHLqXyrzFDTOGX4SOatkOnh0luidA4xJhWkP5Y

