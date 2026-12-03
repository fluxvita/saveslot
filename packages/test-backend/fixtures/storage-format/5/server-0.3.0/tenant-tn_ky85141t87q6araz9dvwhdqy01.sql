--
-- PostgreSQL database dump
--

\restrict hxNiw2K1jaSVU5JmBzRybKx5HcvUlmAQC7WGWzWHO3uezLIeHZWuy0GYnMk0fdo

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

INSERT INTO public.base_sources VALUES (11, 'r_DQNCRK0SEEVR84ET135CT576HW', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_DQNCRK0SEEVR84ET135CT576HW', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_DQNCRK0SEEVR84ET135CT576HW', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_HGPRS297RE12GF4N1SW566E56T', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_HGPRS297RE12GF4N1SW566E56T', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_HGPRS297RE12GF4N1SW566E56T', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_DQNCRK0SEEVR84ET135CT576HW', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_HGPRS297RE12GF4N1SW566E56T', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_A5P4VKTFTDTRA7GM', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_A5P4VKTFTDTRA7GM', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_A5P4VKTFTDTRA7GM', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_A5P4VKTFTDTRA7GM', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_A5P4VKTFTDTRA7GM', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.content VALUES (1, 'system', '{"kind":"system","principal":"system"}', 'a2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'tenant', '{"event_format":1,"storage_format":5,"tenant_id":"tn_KY85141T87Q6ARAZ9DVWHDQY01"}', '6ca6322b4d8fd61f604b65ed520ec64935cd4b5ae303ea6c84f0874ed0a10c83', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'user', '{"kind":"user","principal":"u_GS74N25TY5KH3GKSB5WEK76K76"}', '7c64cc8587ac56a188715d6d4445703508c4b509c5979675ca38b43983f8610b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'ctx', '{"now":"2026-12-03T11:24:13.924Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'e25d6d6b590d21f87a34527106ceaa173ab1cbfe3dbfa78b7597ab7d431624db', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'request_key', '{"key":"6d18884775fc6ab1eff70aa455b67d1e625d605a35fe686af0cf5ce990968fb4"}', 'e87d49669116a1a81511d7235bfb1fdbf7bf5d4c8661207def79fb2ed7043121', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_V8VCXWPKAP0HRHTX"}', '6379c661bd5aea4dff49f0441bf91ded5a60d53b60dcc418ea1e4f65d32fbd11', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_A5P4VKTFTDTRA7GM","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '750c07c5c73bf5d5522e74897999f07b0097daa241536f939abbbd0787ab3bdf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'target', '{"draft_id":"d_V8VCXWPKAP0HRHTX","outcome":"applied","target_version":1}', '75cee62c2b3316640820a702eccae424795760583ea828e295ce1159ed591689', NULL, NULL, NULL);
INSERT INTO public.content VALUES (4, 'target', '{"by":"auto","draft_id":"d_V8VCXWPKAP0HRHTX","target_version":1}', 'bd27223d1dcc0854da7d5c85f939a5cf6f01f139bcd3522293b92f416644f322', NULL, NULL, NULL);
INSERT INTO public.content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL);
INSERT INTO public.content VALUES (6, 'target', '{"draft_id":"d_V8VCXWPKAP0HRHTX","rebuilt_tables":[],"to_version":1}', 'afb37c44e798650fc0002b1b80e9cfcf27a2011f9840b7665e2a45a22403cab6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'ctx', '{"now":"2026-12-03T11:24:13.937Z","ruleset_version":1}', '129efa4b444f7afd684255ec35b729063acf2c1d06831f31d2b1656ceac6c4f2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'name', '{"name":"sample agent"}', '0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'dc3ff67dba2a88ff09fc6d5a5380b4cf95f74eda548e12f444d18795df9ba7a8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'ctx', '{"now":"2026-12-03T11:24:13.938Z","ruleset_version":1}', '0ca668419f0f39cc3f7c89b2c037fed7950fff8908fc83e6491e47432e23552d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'name', '{"name":"another agent"}', '95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_5RJQ574225KYZNNE5MKYM79JTM","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'd3727814e164583e3fe3855c20a6e8350b28afe3ea94dbbddda7753faf906baa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.940Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '2829cd739a0cc1136a8232637a62379d850657416ba43bc188942d9d08140fde', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f2', '"45"', '2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f3', '"lunch"', '861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_DQNCRK0SEEVR84ET135CT576HW","table":"t1"}', 'b3a37d027c5d6d7ecee96dcf31b7b0f5cbea986eb461b2704b8cd970b3484061', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request_key', '{"key":"5bb34af1cae86f69f351d54de59bcccd82dda35ed5d5d880405c7a9e908fdb29"}', '33840760c6585a31b6aa350776223b83eca56fe827ca0c28bae2e7d02e2511af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_ZD6FFHHZKME1CR0F"}', '75943297621ee40f7ce44c8c91aa3a3e1d4460d7efde76d7df0912b16a10257d', NULL, NULL, NULL);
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
INSERT INTO public.content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_DQNCRK0SEEVR84ET135CT576HW","sv":1,"table":"t1"}', '9db651acdf88448feb20600ddeb88bb8063ca26589d67f273bbc2399bfb2caf1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'key', '{"values":["2026-11-02"]}', 'cc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'target', '{"emptied":false,"partition":"p_6S1SX2TFZBTN1ZSS","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '6fde1eeb9fd0b65e8be5647366e1b4644526dde8e8f83c8b6cb733addd4bb95a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.950Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '68eb2532ead376916ca3b5f805432835d3e4fb822a00b911e39abce42c4cbbf3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f2', '"30"', 'f20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f3', '"taxi"', '7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_HGPRS297RE12GF4N1SW566E56T","table":"t1"}', 'b3683465593d803da7fc16a59b5d3be3f311a6d7f7c4dbce82f207e358676071', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request_key', '{"key":"eccdd9a25bbb577e84e62525642b17c5d5e625f936c93140b34165dc125f6cd4"}', '831d0a3de14760e12818e3fc038202b503fe6b28b169f545baa882eb452e2611', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', 'd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_V501CJ6CWN76G3Q6"}', 'd027e585610a94a147dd8a89d6e5788144e1bcf50f545a82573039fe230fcd8b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', 'ca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_HGPRS297RE12GF4N1SW566E56T","sv":1,"table":"t1"}', 'a5ecc203a340ac24702f10f5c3c35a2b33af3b699acf72447f580f91ef24be6d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'target', '{"emptied":false,"partition":"p_6S1SX2TFZBTN1ZSS","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'e321c1f791ea35f1d3d1c23f2567e84186147ce2eb6254ed15375fb626a15d15', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.957Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '2147fd6eee640cac2beee43eece92d5477421b41e4ea6800676c3147f33cd650', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', 'd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f2', '"18"', '0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f3', '"coffee"', '0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_T8RM60NRPJTKZBXAPEHEN4SKP4","table":"t1"}', '40d8c5003fd887deb68f21d51d00c55735f4f3df1bb1a1248fff3472d90d6ed9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request_key', '{"key":"88ee9804e5c951ab3e359be5e71939d731cc6349aa9d8b7c0318d11b750098d6"}', '925129a06e82bec236610d94f4dbf396c6bae71e4430d074f1765f59257fdf74', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_P1TBW10V0AS3YM9R"}', 'ca73bc51e13e3b425873b10a0cd2ab42407edd5ceaeb14e8a8badddae73af69c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_T8RM60NRPJTKZBXAPEHEN4SKP4","sv":1,"table":"t1"}', '40bca0bc104183e49da5c22b7ed524fec6cae76b3c55ed4e6e8e564831dd23ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'key', '{"values":["2026-11-03"]}', '197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'target', '{"emptied":false,"partition":"p_94SJDQFGT22DDT3H","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'd6b6e2dff76c9439afd7b24108a5562d3d746a81a7558d6cf0a6dbf58ea6293c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.964Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'ff7b927bc56e901817d6d68df6038e466adc52dc5bf154013c6642647d650193', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/set/f2', '"54"', '6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_DQNCRK0SEEVR84ET135CT576HW","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', 'c951122f08a80418d47b073f7d233b60724ac6e6e10e8de525de34362a79786f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request_key', '{"key":"84f81ef488641a0cd3b21ce52522d712b8318e4336bf3d2bd575f7d4cc9efd15"}', '9f65bc3c4e32a597f83390f8c86c7977d169e9cdd4e57fcd0617f3d3b74a8c73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_YFYYK28WKK271PJX"}', 'be990eb072912bdfa69f54b7057386480d520d4777ccbcf117114d12954d885e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_DQNCRK0SEEVR84ET135CT576HW","sv":1,"table":"t1"}', '265ebfcdeaaa8efa3030ea49238510fed9bf902281143946928fed4775556bff', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'target', '{"emptied":false,"partition":"p_6S1SX2TFZBTN1ZSS","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '91c2340a19f13076ea1dcecd58fb4cad4c0c47dcbf2e7cb5c0d0a310379f25b4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.971Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '0cc3723c06a17f688ba53e4198f133874d0d53c268d3568605cbb96cb634fbf2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_T8RM60NRPJTKZBXAPEHEN4SKP4","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '56c978b896562b96d835d405ea4ff9d48855107b0451ca322cf95b49200e938c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request_key', '{"key":"2df8ad71e50ef51f751b1418762df77169637a515b8811c1dea5b1005119b6e1"}', '69e42c1ea5534b93fa6243d8b6e8395a321d83bde66ee99b3390e29fc50f646d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'request', '{"intent":"revoke","row":"r_T8RM60NRPJTKZBXAPEHEN4SKP4","table":"household.expenses","ver":"v17.0"}', '55fe24ea3fbf4d4fdbb2781c3aa709787b3951977eb4f39da3677183fc03c9e2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_J86YXAH592C89YCJ"}', '501c7f02804e25b07fcdb5dbe8c0ff29cb06b47adb4171039fc40d540be9fa68', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'op_sources', '[26]', '9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_T8RM60NRPJTKZBXAPEHEN4SKP4","sv":1,"table":"t1"}', '0c2290e2176cafa783a913a40fc1cb46fa39634b80bcbc4ac586731f62c4cab0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (28, 'target', '{"emptied":true,"partition":"p_94SJDQFGT22DDT3H","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'b98e536eafd85d80b8e81a1e0ba33bc31c0edc0f35c2804382d278e3866c6b80', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.978Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '2c5f3a17cd31da069dc00faacef33125c89e790378190be7fb0c4b4ed19cf355', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', 'ba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f2', '"9"', '986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f3', '"snack"', '176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","table":"t1"}', '4027a98b64a5666c8452715611229ed6b0c7229921b2f8c82c39fdbdb06a6906', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request_key', '{"key":"751b5e5d54f895035a295ab4df82cc6cc4887f515ce5122a0d2da074155ec453"}', '613a63dc395dc9d9ffac45fe0a8b13073755616553fbdbafc1b92efb484d85f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_87NA7GAJN2EKWTT0"}', '792d2ccbe7701a0aa452d3ee4bfa9a3cfdc5345f7ca06a1c088fd25778db5731', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","sv":1,"table":"t1"}', '2ce901f6fb8109afe1227adf40fc497995e2d42f18f566e3b30217086edd1dc5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'key', '{"values":["2026-11-04"]}', '604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'target', '{"emptied":false,"partition":"p_2RJH8TXSWG7M82RE","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '8f7cf54b136dbd3525cad44e4da00695f578b317a7f8aa5c99cfcba8a706d54b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.985Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '52ddc8c34102a6462c2947437679a144a7653cfc5d113d04f269133bf04a2025', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '209aecfaf76e835d6f083dd78f11f54149d4d5c15277d11afa6f8956414f62bf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request_key', '{"key":"14ed84de6d0cd6b9333e4a7e92832f859e806191a45172140cd207a51794ecba"}', 'f2351836ebf0985af89bf3f406ddd6e19f20f672af35e56350102d4e27417b79', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'request', '{"intent":"revoke","row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","table":"household.expenses","ver":"v29.0"}', 'af20cb03980081ddefe44a0094e234c5cd22f5cb85ba93889441a78e56144921', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_3YVX1NM7WN7R32XT"}', 'd9642bf98a4e712551790f9337eab7a08e2e10f5516b1a5d29d41809d94159ce', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'op_sources', '[34]', 'cf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","sv":1,"table":"t1"}', '2e88771aa605f4ed9905fd5976d145d82653187db9641a4f3e1edb7cc350e30c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (36, 'target', '{"emptied":true,"partition":"p_2RJH8TXSWG7M82RE","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'c7b4fba0129b1cad5a6c43badcd47dbdf55d8b4777c6f452fe4d546120e9c0f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.992Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'fac2114927eb176f16a9daa791bbeb2daf71699d06e860073dec2eebcf9d2e4b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","table":"t1"}', 'ef7f4645d55538c7c5275f60e7bdada3dae8653dac63706d159a14ea878b9fc0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request_key', '{"key":"54b03d1e048181b6fe212e4c35edc2cf16a262e7f2250e84793d4a586bbae52f"}', '9edb10e9213e222662e3ab76f81b0cb8c1d73fb28cd3f352efcfffbf77889fba', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","table":"household.expenses"}', '7f307751217a83547d9d7930506de557ee2a25e92fced99105185fe3b5e57e0e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_GSZXDAVEY8BBZXTG"}', 'c7a8be75f90b23beef94465ec860809f1e0085e617a50a7483edf98749877eef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'op_sources', '[38]', '3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', 'dcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_WRRPS55AWX39ZTMJ9GSKV0JBGJ","sv":1,"table":"t1"}', '2e88771aa605f4ed9905fd5976d145d82653187db9641a4f3e1edb7cc350e30c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'target', '{"emptied":false,"partition":"p_2RJH8TXSWG7M82RE","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'b08834a5cd1e067cbdbf619b412d93471ad4950cf411bb88977b731aee001b48', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.000Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '032d7922880334c4c6099b2adb773cdd6fd35921fe48ec156b0054afca3e8fa6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/set/f2', '"32"', 'ca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_HGPRS297RE12GF4N1SW566E56T","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', 'b1f366b51b36baf34b2f8a86d890b0689853ac3a201376470b1b0028e53d5321', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request_key', '{"key":"92cd5733f7d902ecfeb0d0eb1fff274bb84710880b38388ff5c5c59c294e7d71"}', 'ce733ce6bfae04efbc032261d9e9ff0b56ed5bbb9122403853faba1297f13afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'request', '{"intent":"update","row":"r_HGPRS297RE12GF4N1SW566E56T","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', 'ea322139ac1d5311c32008984ff55cd165dcf337afad99c540577dc844e59802', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_87FA4HEG7F25BWSN"}', 'db48d14ec9a06a2a36344d53654ba4accad59859137832db48c3d6d58b321734', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', 'd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_HGPRS297RE12GF4N1SW566E56T","sv":1,"table":"t1"}', 'f5f9692caecd30b0fa1521996490f5e05d9512f4bb781d85d5c0856326dd7f4b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', 'a21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'target', '{"emptied":false,"partition":"p_6S1SX2TFZBTN1ZSS","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '84f1d90b2a2e333c3e4ab2eefe7ca9a555ed466fea14c556ae908a5f0ead02e4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.007Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'e8db8264f026c228db707e51955b0cbb92c5e617cd9bf57d5bb996f7bfe8b71f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/set/f2', '"35"', '4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_HGPRS297RE12GF4N1SW566E56T","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', 'df5d6a6b175801ea6f659825a63f650190fbb308c8d39d8f4b10971820814dd2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request_key', '{"key":"551984215610a9171bcbad3975e18551584c592f95d0205451cf18be37bb6c6e"}', '29bc2ccdb6fc6f62da50e7bc3be30ba91c720fea537521105115c2aacaa7150f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'request', '{"intent":"update","row":"r_HGPRS297RE12GF4N1SW566E56T","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', 'dbbce3809f25e194e8ee65c1390c7d1ee8ad0376b1487e1377075560a4abad56', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_6T32B56ENF6ZRMM0"}', 'a107eecd60dee80f2586fa8cf212e6aedf77002d8b40f222468faf2878b0047e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', 'ec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', 'b073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_HGPRS297RE12GF4N1SW566E56T","sv":1,"table":"t1"}', 'f5f9692caecd30b0fa1521996490f5e05d9512f4bb781d85d5c0856326dd7f4b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', 'fae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'target', '{"item":"pi_NHD4VTA41PPB2HFJ","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_HGPRS297RE12GF4N1SW566E56T","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '712632df77e1bead35112e10459617b08ebf956becdedf7e3fee1af4e8b22cd7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.016Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'fc1ef947594edc50626d82a35748f0f826b045d2b6a46f6416dc286491b007f4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_DQNCRK0SEEVR84ET135CT576HW","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', 'f59c98b6e4ad07be199e5ebc7028adfcd229691aab9526ddcb4c0375d853b7bb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f1', '"half of lunch"', 'c41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f2', '"r_DQNCRK0SEEVR84ET135CT576HW"', 'a1ddd9b4ce29b853a8b9cca1757f86dac8d068a825288987b0ebec339801c0aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_AYGJ6E9ZTRKMV84JFNJR4CFRNH","table":"t4"}', 'ad277dc81849e4ca044f937ae5349b32e3f70197f873fb1fcb240d4372a177c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request_key', '{"key":"f0c7241f9944654e1c55da8e4e0b454cd769ed4032d6dbc2c80b3a099f9d31b0"}', '427937ddc6462831adeef1f8556c2f2cb5d4d6a397292a3af50dc327582814ae', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_DQNCRK0SEEVR84ET135CT576HW","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_DQNCRK0SEEVR84ET135CT576HW","note":"half of lunch"},"table":"household.refunds"}', 'dedf0404b4ad84f7c877247065c1efbd7da6bff127d6c0bfd38e77879c09ff8f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_CACBDGP137NQ7G9J"}', 'd2aeacb6c6907178ec33610d5911b8ba62bac5ffbf04b58afb25fd66758b5465', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_DQNCRK0SEEVR84ET135CT576HW"}', 'e80d316682f696179b06fd29160a26994e6dd2317f63a4f9d7deaf0312df578a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_AYGJ6E9ZTRKMV84JFNJR4CFRNH","sv":1,"table":"t4"}', '99e707411b4bc726902135cb7526052069b37086d90da4090fe1c46d19aaa042', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.023Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'a7cd7a847c9301a689731def9c85dad175e0b4f44f8a7f582c1d9b2dcd5a0ba4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f1', '"food"', '90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f2', '"5000"', '804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_QZ5EAT5686S3FN1AF489HQMWNE","intent":"update","table":"t2"}', '26ccf8b3772ae5c902e1c754e0d57e8d8883eaf8462f935a29fb9ca8ff1ba250', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request_key', '{"key":"1691847242bdfdca9dd18ed06d4e6b85022843262b1cad26e612681f2a32de64"}', 'c9670222a4983a24846be84c8af74af227b30dea566fef2417b22c35639f8861', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', 'e8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_AB1M3KBZ1KYJT9SC"}', 'e427b237adb0afcfc8de83648cfe5b62fc700094d94bec28389ca6d4711f9e1f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_QZ5EAT5686S3FN1AF489HQMWNE","intent":"update","op_index":0,"sv":1,"table":"t2"}', '98dbb826bd9f128514afbc10972cbec45cce06931d7733b343b0567a74bdc001', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'valid_sources', '[53]', '17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.031Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '0d70129879bca1ca5538ad96e7edd3498a043148d502128767cec3c6ab3f244e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/set/f2', '"4000"', '91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_QZ5EAT5686S3FN1AF489HQMWNE","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '509bade43a0b944a4e45886c05df46d7e5b5d239c2c725b8f73518b00f08274b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request_key', '{"key":"445eeeff6c0c763b5d7d2ac948d567704797b51d3ff612065b78ca7ddb7b148d"}', 'b5a442806798fd0c22441520da424578673b36dea5b97ebbc4b6dadc48e31213', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HNMS5D5DJ59R9TQ8"}', '3c8fd7894496bdf5bd333a0eb19cf71d6d7f9556ef4cf1ec4e79e8b80a27a066', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', 'b903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'target', '{"cause":"request","entity":"e_QZ5EAT5686S3FN1AF489HQMWNE","intent":"update","op_index":0,"sv":1,"table":"t2"}', '54ab1b46d7109c3cfb7fa74cb003d2e37dd92cf097c74698ded54c61962d0ceb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'valid_sources', '[56]', '0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.040Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'c022e5003b27d021454db7d48874d8e8872225e96a52fed0e6666550da3ad10a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/set/f2', '"4500"', 'bf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_QZ5EAT5686S3FN1AF489HQMWNE","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '8fc7b46884074814c62e45f070ac1084b7074722a0bfab856a8eb4d6e408da74', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request_key', '{"key":"1a53d3b4dec440f303956fc9164453686b31b1ec990c4342275ea6873af9ff9d"}', 'cb4cc5f47d64bc8fe3e82e0e217f5a4d1e3d1117e415513f7da52c2aff71ceef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', 'c5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0BVJHJQ50M8BQ2YF"}', '6eb4c7f1d68d536776faaadf89452f9c51672cc23c865b603c3b158f6202cb26', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', 'f288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', 'ef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', 'ee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', 'e6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'target', '{"cause":"request","entity":"e_QZ5EAT5686S3FN1AF489HQMWNE","intent":"update","op_index":0,"sv":1,"table":"t2"}', '54ab1b46d7109c3cfb7fa74cb003d2e37dd92cf097c74698ded54c61962d0ceb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'valid_sources', '[59]', '8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/set/f3', '"12"', 'f9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', 'e2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', 'f6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', 'f698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'target', '{"entity":"e_QZ5EAT5686S3FN1AF489HQMWNE","item":"pi_YN3VGEBKDHK27WVA","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', 'd9b50333d0d0fa37eaf74f8516c77ddaf2b75b9e2cf53de3fcc0c61deeb0718c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.050Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '3d79b713f7ba5634daa8460ee9ba080d82ee0fa3c68c711e0a1cc9656b9a90f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f2', '"k-1"', 'f613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f3', '"10"', '536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_ZCJYMNTGGMS820JJW4V95WKN2R","table":"t3"}', 'de321d66f4e56880fed38bec85831c426b028e2a316eaf722f29da6bbbcdf523', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f2', '"k-2"', '242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f3', '"21"', '6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_9CYBVEFPQ1YZSDSB8Y8KB8S20J","table":"t3"}', 'f7354d9638bae2149025042ce15a34b507e8caeaba5e43abe062f6d152858512', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', 'e0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_F56EEGQ7EA00C9RA"}', '5a2b1f34a0e5daa3252e36c25403fb152b5031701fcbe982cfeea3e01af84c6a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_QEWQYZ9M3VTTME0M"}', '8886cab0bcad7327dfad5acbc26ed33bb30c45490d2a804ebd3e34a9e54f5951', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', 'f1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', 'c5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_ZCJYMNTGGMS820JJW4V95WKN2R","sv":1,"table":"t3"}', '2765f76760a8fa6cadd4fff24459a0e869c442746fbf86c218807ecd8c7af67a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', 'a00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', 'db2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_9CYBVEFPQ1YZSDSB8Y8KB8S20J","sv":1,"table":"t3"}', '69c00f6aeb3962a69671e33f6954100a90447f5055f7bed08a5e90e38d75a0aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:14.059Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'f97f1747a4a565d500327e904388df82067edc0bfc93fd87ae5f24fd982db3b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/baseline', '{"f3":62}', '850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/noop', '["f1","f2"]', '8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_ZCJYMNTGGMS820JJW4V95WKN2R","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', 'ed59d2f0752f732f36fda273411e9e7fdedab3d71974ff7fce23d3dd5bbfaf7b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0KNQCNXDZVF96PWG"}', '726f3bea641556317de390474e07fc4a0d09a09175c4fed57832ba08eb74508b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', 'ea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', 'a85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_ZCJYMNTGGMS820JJW4V95WKN2R","sv":1,"table":"t3"}', '014653787fdbefb88917526d56568a4e8fd8f7bd573556f9e9c46f595416f682', NULL, NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_2RJH8TXSWG7M82RE', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_6S1SX2TFZBTN1ZSS', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_6S1SX2TFZBTN1ZSS', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_6S1SX2TFZBTN1ZSS', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_94SJDQFGT22DDT3H', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_6S1SX2TFZBTN1ZSS', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_94SJDQFGT22DDT3H', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_2RJH8TXSWG7M82RE', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_2RJH8TXSWG7M82RE', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_2RJH8TXSWG7M82RE', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_6S1SX2TFZBTN1ZSS', 1, 43);


--
-- Data for Name: events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.events VALUES (1, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.700Z","node_id":"n_MTNN7KFDYBCCQYJPGE4HE6PZVS","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', 'b37f316c7299e82754d2006afb1525fcbfc4abb6d56ad15ea2d6bbe69ae30ae5', 'tenant.genesis', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.700Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (2, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.924Z","prev_hash":"b37f316c7299e82754d2006afb1525fcbfc4abb6d56ad15ea2d6bbe69ae30ae5","seq":2,"slot":"sl_A5P4VKTFTDTRA7GM","type":"schema.draft_submitted","v":1}', 'c73268a48a2adcb7fa77b1bdb75a7d2941ceac5daea249a79876f3d7ce260a7c', 'schema.draft_submitted', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.924Z', 2, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (3, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.924Z","op":2,"prev_hash":"c73268a48a2adcb7fa77b1bdb75a7d2941ceac5daea249a79876f3d7ce260a7c","seq":3,"slot":"sl_A5P4VKTFTDTRA7GM","type":"schema.compiled","v":1}', '4cbb17315a7e4ca00b406a0ad298980816dc4a0f369da76cdb37c0b697698425', 'schema.compiled', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.924Z', 2, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (4, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.924Z","op":2,"prev_hash":"4cbb17315a7e4ca00b406a0ad298980816dc4a0f369da76cdb37c0b697698425","seq":4,"slot":"sl_A5P4VKTFTDTRA7GM","type":"schema.confirmed","v":1}', 'd6c8c3d18c5fc0ee49d752a7097569bc745a09d2ae0e2f4e2eee79501045d070', 'schema.confirmed', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.924Z', 2, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (5, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.924Z","op":2,"prev_hash":"d6c8c3d18c5fc0ee49d752a7097569bc745a09d2ae0e2f4e2eee79501045d070","seq":5,"slot":"sl_A5P4VKTFTDTRA7GM","type":"slot.policy_set","v":1}', 'd98415e995c532052abe5a9a72037965e8129ff3aa54451fbfff6ea363ecc2d1', 'slot.policy_set', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.924Z', 2, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (6, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.924Z","op":2,"prev_hash":"d98415e995c532052abe5a9a72037965e8129ff3aa54451fbfff6ea363ecc2d1","seq":6,"slot":"sl_A5P4VKTFTDTRA7GM","type":"schema.switched","v":1}', 'f3ee3c52b78950bae65e41af0ccfd9ea6b0bb60683257f4fea0f0d8420afc66d', 'schema.switched', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.924Z', 2, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (7, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.937Z","prev_hash":"f3ee3c52b78950bae65e41af0ccfd9ea6b0bb60683257f4fea0f0d8420afc66d","seq":7,"type":"principal.registered","v":1}', '586ace7ee6a4d3cb3efb9240990a6591c0d13dcc458679838f2fdb15acc2702f', 'principal.registered', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.937Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (8, '{"actor":"u_GS74N25TY5KH3GKSB5WEK76K76","at":"2026-12-03T11:24:13.938Z","prev_hash":"586ace7ee6a4d3cb3efb9240990a6591c0d13dcc458679838f2fdb15acc2702f","seq":8,"type":"principal.registered","v":1}', 'cd502eaa9fbc19f8c39cb1f8981a0755540ca0a8d600bdd749418808ad1511b6', 'principal.registered', 'u_GS74N25TY5KH3GKSB5WEK76K76', '2026-12-03T11:24:13.938Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (9, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.940Z","prev_hash":"cd502eaa9fbc19f8c39cb1f8981a0755540ca0a8d600bdd749418808ad1511b6","seq":9,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', 'd5fc839323489ae853950e89f2adf747126af1089b9a135c9c39c0e4fa46346b', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.940Z', 9, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (10, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.940Z","op":9,"prev_hash":"d5fc839323489ae853950e89f2adf747126af1089b9a135c9c39c0e4fa46346b","seq":10,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '28265856c60123097532725498e206b1427ecde30925dc5cbd5d5c86db6d394c', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.940Z', 9, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (11, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.940Z","op":9,"prev_hash":"28265856c60123097532725498e206b1427ecde30925dc5cbd5d5c86db6d394c","seq":11,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', 'f02be4c1d4d30aa139ed4bc0c7ae0a963512c749d6fa3a937e865cb1f9111e5a', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.940Z', 9, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_DQNCRK0SEEVR84ET135CT576HW', NULL);
INSERT INTO public.events VALUES (12, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.940Z","op":9,"prev_hash":"f02be4c1d4d30aa139ed4bc0c7ae0a963512c749d6fa3a937e865cb1f9111e5a","seq":12,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', 'a14fe1d0eb67d170f2221fcb9085edc45d5fbb792ae440bbdd2aa543280fc768', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.940Z', 9, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (13, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.950Z","prev_hash":"a14fe1d0eb67d170f2221fcb9085edc45d5fbb792ae440bbdd2aa543280fc768","seq":13,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', 'a4cb3ebee12e12452a1029612c9952de726f37f03f7e13a7bf032a04bec9e9ea', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.950Z', 13, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (14, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.950Z","op":13,"prev_hash":"a4cb3ebee12e12452a1029612c9952de726f37f03f7e13a7bf032a04bec9e9ea","seq":14,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '58042f631141352ddcdfe8eaafea548758b382e2bb6b73ebcbd437c479714420', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.950Z', 13, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (15, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.950Z","op":13,"prev_hash":"58042f631141352ddcdfe8eaafea548758b382e2bb6b73ebcbd437c479714420","seq":15,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '8ff4a236cd00fa6abc62611a8e36710e57f48dacbd1044c0966f94738936f87c', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.950Z', 13, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_HGPRS297RE12GF4N1SW566E56T', NULL);
INSERT INTO public.events VALUES (16, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.950Z","op":13,"prev_hash":"8ff4a236cd00fa6abc62611a8e36710e57f48dacbd1044c0966f94738936f87c","seq":16,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', '314316c7ed0b43fcb53ae43befc80b5c022741a01d504a438a7d1613b04df03b', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.950Z', 13, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (17, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.957Z","prev_hash":"314316c7ed0b43fcb53ae43befc80b5c022741a01d504a438a7d1613b04df03b","seq":17,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '77ee89a03a34559e84850c17749422ebcf93a00c61e4e8549b55117b671c5aa1', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.957Z', 17, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (18, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.957Z","op":17,"prev_hash":"77ee89a03a34559e84850c17749422ebcf93a00c61e4e8549b55117b671c5aa1","seq":18,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', 'd4c0ab307f0ec1279cc4572174fd1dbd31ca48dccfa29851f3c4a3709677e2f6', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.957Z', 17, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (19, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.957Z","op":17,"prev_hash":"d4c0ab307f0ec1279cc4572174fd1dbd31ca48dccfa29851f3c4a3709677e2f6","seq":19,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '388e7c668a841e26fd1d2469f85d6fb4ca574a3e8929f95ce2fa88ebcb8bbc62', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.957Z', 17, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_T8RM60NRPJTKZBXAPEHEN4SKP4', NULL);
INSERT INTO public.events VALUES (20, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.957Z","op":17,"prev_hash":"388e7c668a841e26fd1d2469f85d6fb4ca574a3e8929f95ce2fa88ebcb8bbc62","seq":20,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', 'c2576d462149cb4cfcfc32d6ef7cb46b0ae5db7b443699d03cb70b30a66939f6', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.957Z', 17, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (21, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.964Z","prev_hash":"c2576d462149cb4cfcfc32d6ef7cb46b0ae5db7b443699d03cb70b30a66939f6","seq":21,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', 'b70518f18953a1eb02671aadcea89a1fe9cfd722fa4d02692c68cce9c74d3181', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.964Z', 21, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (22, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.964Z","op":21,"prev_hash":"b70518f18953a1eb02671aadcea89a1fe9cfd722fa4d02692c68cce9c74d3181","seq":22,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '23b4489317892b7563e09a21723938da70348d6723401a4a392ece7b73c8b737', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.964Z', 21, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (23, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.964Z","op":21,"prev_hash":"23b4489317892b7563e09a21723938da70348d6723401a4a392ece7b73c8b737","seq":23,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', 'bc3aa4c1003491ed4f4ec6a44da2211a371d08355880cfe5abc8d13f733ed901', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.964Z', 21, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_DQNCRK0SEEVR84ET135CT576HW', NULL);
INSERT INTO public.events VALUES (24, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.964Z","op":21,"prev_hash":"bc3aa4c1003491ed4f4ec6a44da2211a371d08355880cfe5abc8d13f733ed901","seq":24,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', '339e6faec1142ac08f93650aea2227e9c2484d395963329bff106c9fd2936085', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.964Z', 21, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (25, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.971Z","prev_hash":"339e6faec1142ac08f93650aea2227e9c2484d395963329bff106c9fd2936085","seq":25,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '3e174896483e90eea1eb61c95db430bc7b63b5121c0362c21f77d0e66c4e18b1', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.971Z', 25, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (26, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.971Z","op":25,"prev_hash":"3e174896483e90eea1eb61c95db430bc7b63b5121c0362c21f77d0e66c4e18b1","seq":26,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '44596c7a8a8d669a5b3ab55f7146aeb8bf9442401d513db097f3cc50c7fedab2', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.971Z', 25, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (27, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.971Z","op":25,"prev_hash":"44596c7a8a8d669a5b3ab55f7146aeb8bf9442401d513db097f3cc50c7fedab2","seq":27,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '1b39cfa29871479833a603a7285fe3bca44d1e27652d3d883a5443e0bfe98cec', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.971Z', 25, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_T8RM60NRPJTKZBXAPEHEN4SKP4', NULL);
INSERT INTO public.events VALUES (28, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.971Z","op":25,"prev_hash":"1b39cfa29871479833a603a7285fe3bca44d1e27652d3d883a5443e0bfe98cec","seq":28,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', '97c341a2879dde4a188d32c352c91c54dd5db06647936bff018aa85322fa87f7', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.971Z', 25, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (29, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.978Z","prev_hash":"97c341a2879dde4a188d32c352c91c54dd5db06647936bff018aa85322fa87f7","seq":29,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '3607898adf77b6d395615bc8696d0e3ff8eedcbd8c7ee5338b1912783d621365', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.978Z', 29, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (30, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.978Z","op":29,"prev_hash":"3607898adf77b6d395615bc8696d0e3ff8eedcbd8c7ee5338b1912783d621365","seq":30,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', 'ca0de4b9184e0dffd23aa902a1971b80745487b989f054c47f423f46271104ce', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.978Z', 29, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (31, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.978Z","op":29,"prev_hash":"ca0de4b9184e0dffd23aa902a1971b80745487b989f054c47f423f46271104ce","seq":31,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', 'a389778d4caf4c1b639eb93a97b3528f485274fe93b8c4622c132188ffa64ed7', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.978Z', 29, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', NULL);
INSERT INTO public.events VALUES (32, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.978Z","op":29,"prev_hash":"a389778d4caf4c1b639eb93a97b3528f485274fe93b8c4622c132188ffa64ed7","seq":32,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', 'f191d06d9b746a53aaf624649dbf952b36f445cf2fe90589c0905426908d0e05', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.978Z', 29, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (33, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.985Z","prev_hash":"f191d06d9b746a53aaf624649dbf952b36f445cf2fe90589c0905426908d0e05","seq":33,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', 'c9b5caf54aaf52037b2bccee66ac46ed158824d895ace16457d256f155957e7f', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.985Z', 33, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (34, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.985Z","op":33,"prev_hash":"c9b5caf54aaf52037b2bccee66ac46ed158824d895ace16457d256f155957e7f","seq":34,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', 'b1ce520f2b43303d311fa9b68091613077e10ffcbff2bf9f6dd4afbb22339884', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.985Z', 33, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (35, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.985Z","op":33,"prev_hash":"b1ce520f2b43303d311fa9b68091613077e10ffcbff2bf9f6dd4afbb22339884","seq":35,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '491551800d609d5d3f2cdee7c9193e7720c8fd929ac6cd44461ff4537f4ac5d6', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.985Z', 33, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', NULL);
INSERT INTO public.events VALUES (36, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.985Z","op":33,"prev_hash":"491551800d609d5d3f2cdee7c9193e7720c8fd929ac6cd44461ff4537f4ac5d6","seq":36,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', 'b43c51708b0c2c0eba144e4ae8c6c1ef19283275a11dbed2275ea1766d3749dc', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.985Z', 33, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (37, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.992Z","prev_hash":"b43c51708b0c2c0eba144e4ae8c6c1ef19283275a11dbed2275ea1766d3749dc","seq":37,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '96d721d1411512718dc774060e94ebffbd82ff141ee30b5f4c503c10b1d18362', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.992Z', 37, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (38, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.992Z","op":37,"prev_hash":"96d721d1411512718dc774060e94ebffbd82ff141ee30b5f4c503c10b1d18362","seq":38,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '90fb498021a9383890d93035e679e35f6edb5164576a071752d4e83dd577dbc4', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.992Z', 37, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (39, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.992Z","op":37,"prev_hash":"90fb498021a9383890d93035e679e35f6edb5164576a071752d4e83dd577dbc4","seq":39,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '0305346cf110ed4d1c35ea59513e33c6788416374f657cf1407cf1cd77d456df', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.992Z', 37, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', NULL);
INSERT INTO public.events VALUES (40, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:13.992Z","op":37,"prev_hash":"0305346cf110ed4d1c35ea59513e33c6788416374f657cf1407cf1cd77d456df","seq":40,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', 'e3edc563a2e6a3dc43da399ae33aa959282fe128543420ff31cea15e5c98f5e2', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:13.992Z', 37, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (41, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.000Z","prev_hash":"e3edc563a2e6a3dc43da399ae33aa959282fe128543420ff31cea15e5c98f5e2","seq":41,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '5b310df87d86c958b92dac535fac2967f1957a72084914ab2f09ea3d7aa08f18', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.000Z', 41, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (42, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.000Z","op":41,"prev_hash":"5b310df87d86c958b92dac535fac2967f1957a72084914ab2f09ea3d7aa08f18","seq":42,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', 'cf715621a6d4ce7bbbf950be546af817990e41cbd635f0c441b79b8ffe675910', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.000Z', 41, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (43, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.000Z","op":41,"prev_hash":"cf715621a6d4ce7bbbf950be546af817990e41cbd635f0c441b79b8ffe675910","seq":43,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '775f53ce80db273face727f55dff9a9480bb86db980536b9cd6e2a13d4d34c39', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.000Z', 41, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_HGPRS297RE12GF4N1SW566E56T', NULL);
INSERT INTO public.events VALUES (44, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.000Z","op":41,"prev_hash":"775f53ce80db273face727f55dff9a9480bb86db980536b9cd6e2a13d4d34c39","seq":44,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.derived","v":1}', '2a0797cbb454fbb0608b676d84d4a9d3b2127100c8f1023f91a20c5ca80cd711', 'write.derived', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.000Z', 41, 'sl_A5P4VKTFTDTRA7GM', 't5', NULL, NULL);
INSERT INTO public.events VALUES (45, '{"actor":"ci_5RJQ574225KYZNNE5MKYM79JTM","at":"2026-12-03T11:24:14.007Z","prev_hash":"2a0797cbb454fbb0608b676d84d4a9d3b2127100c8f1023f91a20c5ca80cd711","seq":45,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '27f160196a14860713b73cda08fae1d6dc98f3e26adf9b203dc89a3619c5470e', 'write.head', 'ci_5RJQ574225KYZNNE5MKYM79JTM', '2026-12-03T11:24:14.007Z', 45, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (46, '{"actor":"ci_5RJQ574225KYZNNE5MKYM79JTM","at":"2026-12-03T11:24:14.007Z","op":45,"prev_hash":"27f160196a14860713b73cda08fae1d6dc98f3e26adf9b203dc89a3619c5470e","seq":46,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '62c39b2a0a2af47d3903352446a97ce722951979f65430c32f8df455b9970c87', 'source.recorded', 'ci_5RJQ574225KYZNNE5MKYM79JTM', '2026-12-03T11:24:14.007Z', 45, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (47, '{"actor":"ci_5RJQ574225KYZNNE5MKYM79JTM","at":"2026-12-03T11:24:14.007Z","op":45,"prev_hash":"62c39b2a0a2af47d3903352446a97ce722951979f65430c32f8df455b9970c87","seq":47,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', 'fd2dafe1a1bd85f407279f5558142e1a717512ed1da988f9f72ccfcb99cd782f', 'write.base', 'ci_5RJQ574225KYZNNE5MKYM79JTM', '2026-12-03T11:24:14.007Z', 45, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_HGPRS297RE12GF4N1SW566E56T', NULL);
INSERT INTO public.events VALUES (48, '{"actor":"ci_5RJQ574225KYZNNE5MKYM79JTM","at":"2026-12-03T11:24:14.007Z","op":45,"prev_hash":"fd2dafe1a1bd85f407279f5558142e1a717512ed1da988f9f72ccfcb99cd782f","seq":48,"slot":"sl_A5P4VKTFTDTRA7GM","type":"item.created","v":1}', 'a6cd4418b415f002172825d1af5b57d3bdc1ff3de39f9aee33858eda11a456d3', 'item.created', 'ci_5RJQ574225KYZNNE5MKYM79JTM', '2026-12-03T11:24:14.007Z', 45, 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_HGPRS297RE12GF4N1SW566E56T', 47);
INSERT INTO public.events VALUES (49, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.016Z","prev_hash":"a6cd4418b415f002172825d1af5b57d3bdc1ff3de39f9aee33858eda11a456d3","seq":49,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', 'a4a0ef45be6a0563b65f73bd155cdab5dda6fbeb5ad6e5b2a86337a41f2430a1', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.016Z', 49, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (50, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.016Z","op":49,"prev_hash":"a4a0ef45be6a0563b65f73bd155cdab5dda6fbeb5ad6e5b2a86337a41f2430a1","seq":50,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '2d158f6a357eeb31c94301b3ad0d6c213fcd327dbfc5a25977f6ecc711909f89', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.016Z', 49, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (51, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.016Z","op":49,"prev_hash":"2d158f6a357eeb31c94301b3ad0d6c213fcd327dbfc5a25977f6ecc711909f89","seq":51,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '81098ad37aa2bbd1f6a5505ff21806d4cee341505aa0235f1bae25797c0b22b5', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.016Z', 49, 'sl_A5P4VKTFTDTRA7GM', 't4', 'r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', NULL);
INSERT INTO public.events VALUES (52, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.023Z","prev_hash":"81098ad37aa2bbd1f6a5505ff21806d4cee341505aa0235f1bae25797c0b22b5","seq":52,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', 'ce6909402d9bc9b23c91c8c3c385b6977cd3160728b5651c043e2f7a25a5bf4c', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.023Z', 52, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (53, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.023Z","op":52,"prev_hash":"ce6909402d9bc9b23c91c8c3c385b6977cd3160728b5651c043e2f7a25a5bf4c","seq":53,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', 'f49b9587ebfa123d619dba0ce1af1f2fbe1f91e355722b346d962d7f87be13e4', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.023Z', 52, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (54, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.023Z","op":52,"prev_hash":"f49b9587ebfa123d619dba0ce1af1f2fbe1f91e355722b346d962d7f87be13e4","seq":54,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '50da06a24a01918ce7f6c1ed3d1a861981fc06d4c8c360c3e5fe664944f367af', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.023Z', 52, 'sl_A5P4VKTFTDTRA7GM', 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', NULL);
INSERT INTO public.events VALUES (55, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.031Z","prev_hash":"50da06a24a01918ce7f6c1ed3d1a861981fc06d4c8c360c3e5fe664944f367af","seq":55,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '7a5e69a0dee93e60fd347623f1a34486507ef014188c8187eb84d6aabafbf611', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.031Z', 55, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (56, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.031Z","op":55,"prev_hash":"7a5e69a0dee93e60fd347623f1a34486507ef014188c8187eb84d6aabafbf611","seq":56,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '02b084c097896fe81ea45150bd0d2f3f3b7c546c26964ee06a9dfcdd957d92e8', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.031Z', 55, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (57, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.031Z","op":55,"prev_hash":"02b084c097896fe81ea45150bd0d2f3f3b7c546c26964ee06a9dfcdd957d92e8","seq":57,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '164ca5a1ad3d988d37ec27ab434258d43c2b534ba395d3c1422795b425a27d3e', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.031Z', 55, 'sl_A5P4VKTFTDTRA7GM', 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', NULL);
INSERT INTO public.events VALUES (58, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.040Z","prev_hash":"164ca5a1ad3d988d37ec27ab434258d43c2b534ba395d3c1422795b425a27d3e","seq":58,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '0d72ea2b813ad1e67e76187294a1c104a17ed1b8b2fba3291a701c858e3999eb', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.040Z', 58, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (59, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.040Z","op":58,"prev_hash":"0d72ea2b813ad1e67e76187294a1c104a17ed1b8b2fba3291a701c858e3999eb","seq":59,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '54d3e8808308e28646565ad2557d19c83f6124380e6a106d2105ea812f9e66bc', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.040Z', 58, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (60, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.040Z","op":58,"prev_hash":"54d3e8808308e28646565ad2557d19c83f6124380e6a106d2105ea812f9e66bc","seq":60,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', 'd17a00a5a299b05b87574c9e37b657b63bd806426447cc4446adb21f52357374', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.040Z', 58, 'sl_A5P4VKTFTDTRA7GM', 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', NULL);
INSERT INTO public.events VALUES (61, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.040Z","op":58,"prev_hash":"d17a00a5a299b05b87574c9e37b657b63bd806426447cc4446adb21f52357374","seq":61,"slot":"sl_A5P4VKTFTDTRA7GM","type":"item.created","v":1}', 'ab429a1aea644953b5e31858bb7b258b0a332c910cdf065dc994b3d8d868c032', 'item.created', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.040Z', 58, 'sl_A5P4VKTFTDTRA7GM', 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 60);
INSERT INTO public.events VALUES (62, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.050Z","prev_hash":"ab429a1aea644953b5e31858bb7b258b0a332c910cdf065dc994b3d8d868c032","seq":62,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '905353f2abe8eae465500c84833311a2cb551a75ae669a16d8d169a720785197', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.050Z', 62, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (63, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.050Z","op":62,"prev_hash":"905353f2abe8eae465500c84833311a2cb551a75ae669a16d8d169a720785197","seq":63,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', 'bbb915958b75ad313bce94bab7f3f610b929a64b23ba105f8fdb9118b525f366', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.050Z', 62, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (64, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.050Z","op":62,"prev_hash":"bbb915958b75ad313bce94bab7f3f610b929a64b23ba105f8fdb9118b525f366","seq":64,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '4484d70339b2bc6508ade77cdbc510af63898370ab6220c1431192787d20def4', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.050Z', 62, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (65, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.050Z","op":62,"prev_hash":"4484d70339b2bc6508ade77cdbc510af63898370ab6220c1431192787d20def4","seq":65,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', 'ac483dce5d78b77941c5ea8400cc742b6ab35dc13b29338d44a252a275004141', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.050Z', 62, 'sl_A5P4VKTFTDTRA7GM', 't3', 'r_ZCJYMNTGGMS820JJW4V95WKN2R', NULL);
INSERT INTO public.events VALUES (66, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.050Z","op":62,"prev_hash":"ac483dce5d78b77941c5ea8400cc742b6ab35dc13b29338d44a252a275004141","seq":66,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '1a37e465c64583aff96f8325d2660a2d5ed47558c937ed03f38e6a3ce911e9b7', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.050Z', 62, 'sl_A5P4VKTFTDTRA7GM', 't3', 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', NULL);
INSERT INTO public.events VALUES (67, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.059Z","prev_hash":"1a37e465c64583aff96f8325d2660a2d5ed47558c937ed03f38e6a3ce911e9b7","seq":67,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.head","v":1}', '040c235a5168156004f13f5175357ba9445ad7b909ff82454bd3f73629bb1b4a', 'write.head', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.059Z', 67, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (68, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.059Z","op":67,"prev_hash":"040c235a5168156004f13f5175357ba9445ad7b909ff82454bd3f73629bb1b4a","seq":68,"slot":"sl_A5P4VKTFTDTRA7GM","type":"source.recorded","v":1}', '5c27433c955e2d6efb21e13eeb9a4816ab7fd21e5af9f8849f668f4cbcb570b2', 'source.recorded', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.059Z', 67, 'sl_A5P4VKTFTDTRA7GM', NULL, NULL, NULL);
INSERT INTO public.events VALUES (69, '{"actor":"ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ","at":"2026-12-03T11:24:14.059Z","op":67,"prev_hash":"5c27433c955e2d6efb21e13eeb9a4816ab7fd21e5af9f8849f668f4cbcb570b2","seq":69,"slot":"sl_A5P4VKTFTDTRA7GM","type":"write.base","v":1}', '63a813b86e7539dc3062eb389e5213070b227a5e0d2151d03ad8db6565b86f3a', 'write.base', 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '2026-12-03T11:24:14.059Z', 67, 'sl_A5P4VKTFTDTRA7GM', 't3', 'r_ZCJYMNTGGMS820JJW4V95WKN2R', NULL);


--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_ZCJYMNTGGMS820JJW4V95WKN2R', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_HGPRS297RE12GF4N1SW566E56T', 'disputed', 'pi_NHD4VTA41PPB2HFJ', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'awaiting', 'pi_YN3VGEBKDHK27WVA', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'r_DQNCRK0SEEVR84ET135CT576HW', 'ver', 21, 0, 'rd_XQC2DAGQZMRG5KS8');
INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'r_HGPRS297RE12GF4N1SW566E56T', 'ver', 41, 0, 'rd_XQC2DAGQZMRG5KS8');
INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'ver', 37, 0, 'rd_XQC2DAGQZMRG5KS8');
INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'ver', 55, 0, 'rd_4JQXX6PMRT17B0WM');
INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'ver', 62, 0, 'rd_TJS0PXQ1ME5QJ4E9');
INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 'ver', 67, 0, 'rd_TJS0PXQ1ME5QJ4E9');
INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 'ver', 49, 0, 'rd_E8381B570RW82GS8');
INSERT INTO public.last_read VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', '', 'sl_A5P4VKTFTDTRA7GM', 'sv', 1, 0, 'rd_RSQADPW5193ZZXVX');
INSERT INTO public.last_read VALUES ('ci_5RJQ574225KYZNNE5MKYM79JTM', '', 'sl_A5P4VKTFTDTRA7GM', 'sv', 1, 0, 'rd_JRKYN3679KDM3FS5');
INSERT INTO public.last_read VALUES ('ci_5RJQ574225KYZNNE5MKYM79JTM', '', 'r_DQNCRK0SEEVR84ET135CT576HW', 'ver', 21, 0, 'rd_JRKYN3679KDM3FS5');
INSERT INTO public.last_read VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', '', 'r_DQNCRK0SEEVR84ET135CT576HW', 'ver', 21, 0, 'rd_HRQPBRRATSR1EM5F');
INSERT INTO public.last_read VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', '', 'r_HGPRS297RE12GF4N1SW566E56T', 'ver', 41, 0, 'rd_HRQPBRRATSR1EM5F');
INSERT INTO public.last_read VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', '', 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'ver', 37, 0, 'rd_HRQPBRRATSR1EM5F');
INSERT INTO public.last_read VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', '', 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'ver', 62, 0, 'rd_DZ46NPTVKJSMEC7B');
INSERT INTO public.last_read VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', '', 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 'ver', 67, 0, 'rd_DZ46NPTVKJSMEC7B');
INSERT INTO public.last_read VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', '', 'sl_A5P4VKTFTDTRA7GM', 'sv', 1, 0, 'rd_Z6X10TAM1C6YD0Z0');
INSERT INTO public.last_read VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', '', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'ver', 55, 0, 'rd_Z6X10TAM1C6YD0Z0');


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '5');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_KY85141T87Q6ARAZ9DVWHDQY01');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_6S1SX2TFZBTN1ZSS', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_94SJDQFGT22DDT3H', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_2RJH8TXSWG7M82RE', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_NHD4VTA41PPB2HFJ', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_NHD4VTA41PPB2HFJ', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_NHD4VTA41PPB2HFJ', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_NHD4VTA41PPB2HFJ', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_YN3VGEBKDHK27WVA', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_YN3VGEBKDHK27WVA', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_YN3VGEBKDHK27WVA', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_YN3VGEBKDHK27WVA', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_YN3VGEBKDHK27WVA', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_YN3VGEBKDHK27WVA', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_NHD4VTA41PPB2HFJ', 'conflict', 'sl_A5P4VKTFTDTRA7GM', 't1', 'r_HGPRS297RE12GF4N1SW566E56T', 'open', NULL, 45);
INSERT INTO public.pending_items VALUES ('pi_YN3VGEBKDHK27WVA', 'awaiting_confirmation', 'sl_A5P4VKTFTDTRA7GM', 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 'open', NULL, 58);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 't1', 'r_DQNCRK0SEEVR84ET135CT576HW', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_DQNCRK0SEEVR84ET135CT576HW', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_DQNCRK0SEEVR84ET135CT576HW', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_GS74N25TY5KH3GKSB5WEK76K76', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_5RJQ574225KYZNNE5MKYM79JTM', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_XQC2DAGQZMRG5KS8', 1, 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', NULL, '2026-12-03T11:24:14.066Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_4JQXX6PMRT17B0WM', 2, 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', NULL, '2026-12-03T11:24:14.071Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-03"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_TJS0PXQ1ME5QJ4E9', 3, 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', NULL, '2026-12-03T11:24:14.075Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_E8381B570RW82GS8', 4, 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', NULL, '2026-12-03T11:24:14.079Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_RSQADPW5193ZZXVX', 5, 'ci_6RF0JN3MNMEEDXWC1RB7A2SMGQ', NULL, '2026-12-03T11:24:14.083Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_JRKYN3679KDM3FS5', 6, 'ci_5RJQ574225KYZNNE5MKYM79JTM', NULL, '2026-12-03T11:24:14.087Z', 67, 'history', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_DQNCRK0SEEVR84ET135CT576HW"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_HRQPBRRATSR1EM5F', 7, 'u_GS74N25TY5KH3GKSB5WEK76K76', NULL, '2026-12-03T11:24:14.091Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_DZ46NPTVKJSMEC7B', 8, 'u_GS74N25TY5KH3GKSB5WEK76K76', NULL, '2026-12-03T11:24:14.094Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_JA6C6EVEEPP56C7S', 9, 'u_GS74N25TY5KH3GKSB5WEK76K76', NULL, '2026-12-03T11:24:14.097Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_Z6X10TAM1C6YD0Z0', 10, 'u_GS74N25TY5KH3GKSB5WEK76K76', NULL, '2026-12-03T11:24:14.100Z', 67, 'query', false, false, 'sl_A5P4VKTFTDTRA7GM', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_2GZ43198GYH3EDCG', 11, 'u_GS74N25TY5KH3GKSB5WEK76K76', NULL, '2026-12-03T11:24:14.102Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_XQC2DAGQZMRG5KS8', 0, 't1', 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_XQC2DAGQZMRG5KS8', 1, 't1', 'r_DQNCRK0SEEVR84ET135CT576HW', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_XQC2DAGQZMRG5KS8', 2, 't1', 'r_HGPRS297RE12GF4N1SW566E56T', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_4JQXX6PMRT17B0WM', 0, 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TJS0PXQ1ME5QJ4E9', 0, 't3', 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TJS0PXQ1ME5QJ4E9', 1, 't3', 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_E8381B570RW82GS8', 0, 't4', 'r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_RSQADPW5193ZZXVX', 0, 't5', 'p_6S1SX2TFZBTN1ZSS', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_RSQADPW5193ZZXVX', 1, 't5', 'p_2RJH8TXSWG7M82RE', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JRKYN3679KDM3FS5', 0, 't1', 'r_DQNCRK0SEEVR84ET135CT576HW', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HRQPBRRATSR1EM5F', 0, 't1', 'r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HRQPBRRATSR1EM5F', 1, 't1', 'r_DQNCRK0SEEVR84ET135CT576HW', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HRQPBRRATSR1EM5F', 2, 't1', 'r_HGPRS297RE12GF4N1SW566E56T', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DZ46NPTVKJSMEC7B', 0, 't3', 'r_ZCJYMNTGGMS820JJW4V95WKN2R', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_DZ46NPTVKJSMEC7B', 1, 't3', 'r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JA6C6EVEEPP56C7S', 0, 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Z6X10TAM1C6YD0Z0', 0, 't2', 'e_QZ5EAT5686S3FN1AF489HQMWNE', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('6d18884775fc6ab1eff70aa455b67d1e625d605a35fe686af0cf5ce990968fb4', 2, '2026-12-03T11:24:13.924Z', NULL);
INSERT INTO public.request_keys VALUES ('5bb34af1cae86f69f351d54de59bcccd82dda35ed5d5d880405c7a9e908fdb29', 9, '2026-12-03T11:24:13.940Z', NULL);
INSERT INTO public.request_keys VALUES ('eccdd9a25bbb577e84e62525642b17c5d5e625f936c93140b34165dc125f6cd4', 13, '2026-12-03T11:24:13.950Z', NULL);
INSERT INTO public.request_keys VALUES ('88ee9804e5c951ab3e359be5e71939d731cc6349aa9d8b7c0318d11b750098d6', 17, '2026-12-03T11:24:13.957Z', NULL);
INSERT INTO public.request_keys VALUES ('84f81ef488641a0cd3b21ce52522d712b8318e4336bf3d2bd575f7d4cc9efd15', 21, '2026-12-03T11:24:13.964Z', NULL);
INSERT INTO public.request_keys VALUES ('2df8ad71e50ef51f751b1418762df77169637a515b8811c1dea5b1005119b6e1', 25, '2026-12-03T11:24:13.971Z', NULL);
INSERT INTO public.request_keys VALUES ('751b5e5d54f895035a295ab4df82cc6cc4887f515ce5122a0d2da074155ec453', 29, '2026-12-03T11:24:13.978Z', NULL);
INSERT INTO public.request_keys VALUES ('14ed84de6d0cd6b9333e4a7e92832f859e806191a45172140cd207a51794ecba', 33, '2026-12-03T11:24:13.985Z', NULL);
INSERT INTO public.request_keys VALUES ('54b03d1e048181b6fe212e4c35edc2cf16a262e7f2250e84793d4a586bbae52f', 37, '2026-12-03T11:24:13.992Z', NULL);
INSERT INTO public.request_keys VALUES ('92cd5733f7d902ecfeb0d0eb1fff274bb84710880b38388ff5c5c59c294e7d71', 41, '2026-12-03T11:24:14.000Z', NULL);
INSERT INTO public.request_keys VALUES ('551984215610a9171bcbad3975e18551584c592f95d0205451cf18be37bb6c6e', 45, '2026-12-03T11:24:14.007Z', NULL);
INSERT INTO public.request_keys VALUES ('f0c7241f9944654e1c55da8e4e0b454cd769ed4032d6dbc2c80b3a099f9d31b0', 49, '2026-12-03T11:24:14.016Z', NULL);
INSERT INTO public.request_keys VALUES ('1691847242bdfdca9dd18ed06d4e6b85022843262b1cad26e612681f2a32de64', 52, '2026-12-03T11:24:14.023Z', NULL);
INSERT INTO public.request_keys VALUES ('445eeeff6c0c763b5d7d2ac948d567704797b51d3ff612065b78ca7ddb7b148d', 55, '2026-12-03T11:24:14.031Z', NULL);
INSERT INTO public.request_keys VALUES ('1a53d3b4dec440f303956fc9164453686b31b1ec990c4342275ea6873af9ff9d', 58, '2026-12-03T11:24:14.040Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_DQNCRK0SEEVR84ET135CT576HW', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_HGPRS297RE12GF4N1SW566E56T', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_T8RM60NRPJTKZBXAPEHEN4SKP4', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_QZ5EAT5686S3FN1AF489HQMWNE', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_ZCJYMNTGGMS820JJW4V95WKN2R', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_A5P4VKTFTDTRA7GM', 1, 3, 'd_V8VCXWPKAP0HRHTX', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_A5P4VKTFTDTRA7GM', 'household', 'Asia/Shanghai', 1, 5, 1);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_ZD6FFHHZKME1CR0F', 'user_message', 'user_stated', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (14, 's_V501CJ6CWN76G3Q6', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (18, 's_P1TBW10V0AS3YM9R', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (22, 's_YFYYK28WKK271PJX', 'user_message', 'user_stated', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (26, 's_J86YXAH592C89YCJ', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (30, 's_87NA7GAJN2EKWTT0', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (34, 's_3YVX1NM7WN7R32XT', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (38, 's_GSZXDAVEY8BBZXTG', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (42, 's_87FA4HEG7F25BWSN', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (46, 's_6T32B56ENF6ZRMM0', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (50, 's_CACBDGP137NQ7G9J', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (53, 's_AB1M3KBZ1KYJT9SC', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (56, 's_HNMS5D5DJ59R9TQ8', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (59, 's_0BVJHJQ50M8BQ2YF', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (63, 's_F56EEGQ7EA00C9RA', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (64, 's_QEWQYZ9M3VTTME0M', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');
INSERT INTO public.sources VALUES (68, 's_0KNQCNXDZVF96PWG', 'api_call', 'agent_inferred', 'sl_A5P4VKTFTDTRA7GM', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_DQNCRK0SEEVR84ET135CT576HW', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_T8RM60NRPJTKZBXAPEHEN4SKP4', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_HGPRS297RE12GF4N1SW566E56T', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_DQNCRK0SEEVR84ET135CT576HW', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DQNCRK0SEEVR84ET135CT576HW', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_HGPRS297RE12GF4N1SW566E56T', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_HGPRS297RE12GF4N1SW566E56T', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_DQNCRK0SEEVR84ET135CT576HW', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_DQNCRK0SEEVR84ET135CT576HW', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_T8RM60NRPJTKZBXAPEHEN4SKP4', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_WRRPS55AWX39ZTMJ9GSKV0JBGJ', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_HGPRS297RE12GF4N1SW566E56T', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_HGPRS297RE12GF4N1SW566E56T', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_QZ5EAT5686S3FN1AF489HQMWNE', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_QZ5EAT5686S3FN1AF489HQMWNE', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_QZ5EAT5686S3FN1AF489HQMWNE', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_QZ5EAT5686S3FN1AF489HQMWNE', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_QZ5EAT5686S3FN1AF489HQMWNE', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_QZ5EAT5686S3FN1AF489HQMWNE', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', false, 'app', 'k-2', 21);
INSERT INTO public.t_t3_v1 VALUES ('r_ZCJYMNTGGMS820JJW4V95WKN2R', false, 'app', 'k-1', 12);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9CYBVEFPQ1YZSDSB8Y8KB8S20J', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZCJYMNTGGMS820JJW4V95WKN2R', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', false, 'half of lunch', 'r_DQNCRK0SEEVR84ET135CT576HW');


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_AYGJ6E9ZTRKMV84JFNJR4CFRNH', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_DQNCRK0SEEVR84ET135CT576HW');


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

\unrestrict hxNiw2K1jaSVU5JmBzRybKx5HcvUlmAQC7WGWzWHO3uezLIeHZWuy0GYnMk0fdo

