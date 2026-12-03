--
-- PostgreSQL database dump
--

\restrict IX5smcFBA7x4YMauliqS7zBX0XT3y9Mk2SfQSyEdDSgErOajXpWrxmr4Gkie0cv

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

INSERT INTO public.base_sources VALUES (11, 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_85F62RK3YHN8VAP78H4C4BQ4XR', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_85F62RK3YHN8VAP78H4C4BQ4XR', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_85F62RK3YHN8VAP78H4C4BQ4XR', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_85F62RK3YHN8VAP78H4C4BQ4XR', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_4H711NSDWXF3QE09WN2A63QTZD', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_4H711NSDWXF3QE09WN2A63QTZD', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_4H711NSDWXF3QE09WN2A63QTZD', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_4H711NSDWXF3QE09WN2A63QTZD', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_4H711NSDWXF3QE09WN2A63QTZD', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_KE7GAXD1559GCT272EXHM1HZT3', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_KE7GAXD1559GCT272EXHM1HZT3', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_KE7GAXD1559GCT272EXHM1HZT3', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_KE7GAXD1559GCT272EXHM1HZT3', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_KE7GAXD1559GCT272EXHM1HZT3', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_KE7GAXD1559GCT272EXHM1HZT3', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9CQPP74NBFK2QEW08FVHYD4SGG', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9CQPP74NBFK2QEW08FVHYD4SGG', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_9CQPP74NBFK2QEW08FVHYD4SGG', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_PCE85DWRQP3TBWSX', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_PCE85DWRQP3TBWSX', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_PCE85DWRQP3TBWSX', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_PCE85DWRQP3TBWSX', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_PCE85DWRQP3TBWSX', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.content VALUES (1, 'system', '{"kind":"system","principal":"system"}', 'a2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'tenant', '{"event_format":1,"storage_format":5,"tenant_id":"tn_E0NBFDQBD0JQM0K7QNXMPNW723"}', '7f0a37f38c0853a6a86ab2978c13f25c9cfb41c5f8cb5ca607b54085a4f9a498', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'user', '{"kind":"user","principal":"u_HSTFBR123RRV3P0ZV3HX2YQH3J"}', '43612f4fb36f33ee73329850e78f6d94676084cd25922e670227077240ab7c35', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'ctx', '{"now":"2026-12-03T12:13:31.906Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '49e78ce1e31b4ea2b2a3fe882154030efbd9a0fa009324e6209af7aa2597c9b7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'request_key', '{"key":"598f876eaaff4026a2ae4e11b08fdff5edcf70c456ee36518e88ce47dbfc6216"}', '9fab61f11dc729e227a898e5e6c5eba6cb2adfa6b2058e6877bca5caf6bf2da2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_KQKQRYRK2JRFK82B"}', '821ff33e7a2e86147726b7de3662cb5cbdd981e5a7184325a046489d0733299d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_PCE85DWRQP3TBWSX","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '337d968aadd09b71e929a7f045f8154be21d6d6171078ea80a3799471705a7d6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'target', '{"draft_id":"d_KQKQRYRK2JRFK82B","outcome":"applied","target_version":1}', '20b3a3f4f1c9592cd6033ada2b1663e7593f56a9135ff797e4ea554296d2bd5d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (4, 'target', '{"by":"auto","draft_id":"d_KQKQRYRK2JRFK82B","target_version":1}', '5d85cb8ce4878d6475e8bab9ca1e65667b876a603a412278712cf3b613685549', NULL, NULL, NULL);
INSERT INTO public.content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL);
INSERT INTO public.content VALUES (6, 'target', '{"draft_id":"d_KQKQRYRK2JRFK82B","rebuilt_tables":[],"to_version":1}', '3658fe0c1d09c2e940312d9cbb7d1efa54a6c19afe71a9b5463ca1592cd02d74', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'ctx', '{"now":"2026-12-03T12:13:31.926Z","ruleset_version":1}', '314299ad6d2821b10931b34bdbb2bba5f097cab5a317ca94b44c3d858e6562f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'name', '{"name":"sample agent"}', '0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_V176DENNPDEAETDYAHZC61CFKK","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '2df7cabb7ea00a04669c2e24c47ec82e8698c5a5e4c0246492be11433cdcc5be', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'ctx', '{"now":"2026-12-03T12:13:31.930Z","ruleset_version":1}', '73e0e51f4c3e8e43c34e5db43ceafc32c01c53c545595fb7716f47a7c3f2eb50', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'name', '{"name":"another agent"}', '95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_V0BV5JSWAK1Z0PJS0VNJEY970N","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '67996e1a2c18818fa82d1aee3d28c499cbc3a71333d5c165c12ec278a02d0913', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.934Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'a40f7576cd602efa78e4edc7b26ed5bd00d09c06bcda05b89ef171112f6c3f8a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f2', '"45"', '2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f3', '"lunch"', '861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_2EBKNJ8RWB58N58YV0NW9T9EEC","table":"t1"}', '6aaded6ef91cfe7e1e1fd22d3cfab00e6ce7afba6f0e73a2d216e30d59f01ef2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request_key', '{"key":"5950efa234ba824772f2fec26a207dc75ad2554c7f9fe171bafc879faf73bd0d"}', '6cdd9a81e0ad22c099c93139b1f524ceacb3d4ae3bd8e9d48c2b8e8f72555e87', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_6ZH6EFN4Z0NPFY3W"}', '24a43f22ded70ddf712bb9a8fcf8913eec1faa15ff18fcf3d43b55ff37ba9f2f', NULL, NULL, NULL);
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
INSERT INTO public.content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_2EBKNJ8RWB58N58YV0NW9T9EEC","sv":1,"table":"t1"}', '9108ac803d11f6304bc56c45534881ae98821819b0d7efbcb559c0a619744faa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'key', '{"values":["2026-11-02"]}', 'cc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'target', '{"emptied":false,"partition":"p_HYRT6GD077XQYQTQ","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'c20aa83e7fbd0ced25c519059b11ce79744bfe9dd1f7c30ecbbb3177c832c9c1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.950Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'b73b00a02ea5070c46a5999aa510fe81a1d263665af1afe64b229a3ad9dc6d5f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f2', '"30"', 'f20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f3', '"taxi"', '7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","table":"t1"}', 'e2036a931d8515f7e60a5b1e0f7c9fc6908b7f2309f61451f9f818f1880c8571', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request_key', '{"key":"90ae52617b496b2d645fca3fe7e1c618b5c8c2bbcfcc8e12fca808e85116d350"}', '61362870ebfade5bb51b47c98f65742ce71f8d25c54c857e7e1e6f8b0a6498e4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', 'd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_XD9SAT1PG5BMXMJS"}', '410d04bbbbe5de400290e4d3492e3286516e5fbc869e544aba2e3ee17a7808e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', 'ca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","sv":1,"table":"t1"}', 'adf8f3d583605a6da08257c46de17be3a4198b50fdbef250dd42d6d0fbc621d9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'target', '{"emptied":false,"partition":"p_HYRT6GD077XQYQTQ","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '37162568c0bce400cf2e1ddb2aa37c1ed7d9133a0a5a5cea6085c49b8c947ba6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.963Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '4caaae504e745f596bb0b394d735d43549e3750ce60ee139b4e211d5521cfa40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', 'd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f2', '"18"', '0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f3', '"coffee"', '0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_85F62RK3YHN8VAP78H4C4BQ4XR","table":"t1"}', '866ee25c29eed46bf2097dc220c449bc9861f46713f7e80e5169192a69f8f6bb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request_key', '{"key":"808b40f4a4b8daca1d25a332bf8e950b548b5dec9bbcee9581c0a02c436f17f9"}', '8cab11e9180df582f53e2b7033f00ed0823a7c60d8a744b4ef507cc99d793d6f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_9R2Y9D14HRA6NVQ3"}', '84ef3f7653d12f532c85ec28c69a414a9c352bd54258d0abd38aad9f78cebdb4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_85F62RK3YHN8VAP78H4C4BQ4XR","sv":1,"table":"t1"}', '9973784e6d161e7cd941395f25d735de814832f368804b260f9fa9c1b4ba02fb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'key', '{"values":["2026-11-03"]}', '197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'target', '{"emptied":false,"partition":"p_54NG88WRW70FX9YV","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'f86be21404010d2fbfb618c411b59550073b238aace31548e2e6c873c2caec72', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.977Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '7319fc9e17b9ece9c75fc9f0055fda995e95aa34c47d40c18e293a145326124a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/set/f2', '"54"', '6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_2EBKNJ8RWB58N58YV0NW9T9EEC","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '1287ebd11b8f1e723fb261e8cc5555941b379631be70d2ce1de934b5f72707d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request_key', '{"key":"852f5067b70bd466599fe41337dcb187d342895c361dc518f4e0b2384e7731f2"}', '022a5a41919712f0e5aee3c4d43eb93f860a413f29c25e197022e5023812c2ab', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_KPRW55294FWN56AZ"}', 'ed10aa380c7c3f92841c31fe53f9ff3d5bb5dace5d1e77c00b522bba4df61645', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_2EBKNJ8RWB58N58YV0NW9T9EEC","sv":1,"table":"t1"}', 'ff1d729f88fdf0cf7547104b2c398a79e274c528b124ac5866d5dca2a969ae47', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'target', '{"emptied":false,"partition":"p_HYRT6GD077XQYQTQ","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'da4e16a8bef1a2f7bb3c102c266c0e85e96bec650899f13c2d59d5a5dd5a7d71', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:31.991Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '6c37ec35e5f452d849f1a27dfbdd0025dd094ce6cd929f6325b4a2c1081e7b8f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_85F62RK3YHN8VAP78H4C4BQ4XR","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', 'cec41a2b1c29730104b7705c3d2616e7dc98a2047fe3772469f6bd0654342099', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request_key', '{"key":"4c85d35b13c97bee126d84aa0e804bb90238499a42d54e27a9033243fbeb3d1f"}', '4b4328f802d1214f05bb51436074dd9c6cb127c32a8a08e3fa9e0c4bdfbf8d30', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'request', '{"intent":"revoke","row":"r_85F62RK3YHN8VAP78H4C4BQ4XR","table":"household.expenses","ver":"v17.0"}', 'f32fa5386d2968d95ce6e4ac62b423274bb1fbd55b014e4301f3e31b454a1a80', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_27HEWEKNAKS6PZVG"}', '9ff2d075f7976d317a5a5772f31b086a592b9933d9d12acc9ffe20eab3ba2ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'op_sources', '[26]', '9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_85F62RK3YHN8VAP78H4C4BQ4XR","sv":1,"table":"t1"}', 'c90eb2526f5196bbaa6ff20d55c790fcd0f94f83189585ea1df656dcb4339082', NULL, NULL, NULL);
INSERT INTO public.content VALUES (28, 'target', '{"emptied":true,"partition":"p_54NG88WRW70FX9YV","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '267d74d08a59ec47fb4933ca0303a2e4025817e96e7c549f8ce3fcb27308fd7b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.006Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'b786137ff03e307f5a38135c69bca964fd413d1b6e5105afaa501b7ad5f5a169', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', 'ba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f2', '"9"', '986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f3', '"snack"', '176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_4H711NSDWXF3QE09WN2A63QTZD","table":"t1"}', '8b79f256218e5ac96e699ce8afdb95db65446162e608a3cc53a18b61681aadc2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request_key', '{"key":"cd50ff8e09377094f1d21b0d884de63553a0de572d4d61ea2b212ee60e44702e"}', '914e921c09d53893ed1a14534cc3dde9d033bfaf44882cf677e23af49fd91120', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4Z7T0YK4D8PBTP7M"}', '9d0dcf14e044f846395fefd5fb8610be880f5bb5703d59d5015167f3b05f6302', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_4H711NSDWXF3QE09WN2A63QTZD","sv":1,"table":"t1"}', 'bbf9ef769b135bac8c1e6a382a688a7d866ba6196a3189c417fac9a7750fe22e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'key', '{"values":["2026-11-04"]}', '604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'target', '{"emptied":false,"partition":"p_SFND68NBJN9PXK9A","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'af7b640b966a3c46e8ecac34c29e935167a0bff1aaeb1eda0b32dd1cc9da9102', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.019Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'c291036c27ba64f8ed3ea0043dec070ced85fe7edb4d0a150dfda1800ab00995', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_4H711NSDWXF3QE09WN2A63QTZD","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', 'a55aa3ebc45e97c131f02720e6676fa4cd97f76374b953d4b93403e85111adf3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request_key', '{"key":"daabda0c22f1007da336035a5de395a993ea1e922b804b91be006768ce84658f"}', '0a72e57de6f4ea5530a417a5d485a55f691c395a54062b9474a624c92d37301a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'request', '{"intent":"revoke","row":"r_4H711NSDWXF3QE09WN2A63QTZD","table":"household.expenses","ver":"v29.0"}', '0560dcfeff4ceac62d9be7badf504cbd5549a69ef83273ba9ebda30375bb0e3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_80EPQ2JHPTYCMT1K"}', '5b9c7c869f17ab87d3252d8bb9c66bcc19b3c82185807bc11c4f8c35ca4a1b10', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'op_sources', '[34]', 'cf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_4H711NSDWXF3QE09WN2A63QTZD","sv":1,"table":"t1"}', 'd738d37230474197c8ac1141495efa76570780379d848e23220b8f6b446c4bf1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (36, 'target', '{"emptied":true,"partition":"p_SFND68NBJN9PXK9A","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '415e370fe3ba7d12aee0c47f8ed0ab99e289677ee1ec54cb748d47aaf972f825', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.029Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '775131969e7557511a138006c5b3cc33dec9d1f6ca608b537236a4a296375730', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_4H711NSDWXF3QE09WN2A63QTZD","table":"t1"}', '79ed1fab1733d3d1fd1e062a5ecbcc677fe42017f690e521c0c6bf290e9a3f84', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request_key', '{"key":"86cc74669d20562b23b498310d45656f3430bb605a07d0fb097487ddfc1a25ea"}', '1d94c1dc3764ad2326591ca58a24d450adc59be548714418d52374186130be54', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_4H711NSDWXF3QE09WN2A63QTZD","table":"household.expenses"}', '81e4a5532cafb16bb78e1ce6c8be55c7ce21244bc964417acd3dfeb4e2699a64', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_68MZQB1TEQG66P2K"}', '6ae5cff8de987428523bd936257e2b51cb8807189eb56cac3242d4b63791f215', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'op_sources', '[38]', '3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', 'dcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_4H711NSDWXF3QE09WN2A63QTZD","sv":1,"table":"t1"}', 'd738d37230474197c8ac1141495efa76570780379d848e23220b8f6b446c4bf1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'target', '{"emptied":false,"partition":"p_SFND68NBJN9PXK9A","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '10761de69280ce55bed8129f6f64495f4671bc3f620e1bf79f6e3989d3570ff1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.039Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '64754581df52995ed54e7a4bbfae9cf54da906a679a0b73354919c59b5661a34', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/set/f2', '"32"', 'ca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '3d696689ed1f0dd6ee2f974477b6fd09d88f4668b91a54a7c898f5c19da0f518', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request_key', '{"key":"6aff66e2cac972d46e947febecb6c4e4281f3668ada3ed7702c6c9cff4f3f56e"}', '4a27145928f6a2a3f275c2f6acde1116ec9094ed1c748a43dde5aef2c73af9af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'request', '{"intent":"update","row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', '5e735bee4e8dc444dfb22924810adeadb66dc7ccbf276af23174b16bcf36cfc9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_3CBRXQ8TN94D4SBT"}', 'bd04b2a2f8fd9973135afedc046fc6c6c5ba21f8ba1923cb3fd953e2b4d525c1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', 'd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","sv":1,"table":"t1"}', '3ef6ed871eb6eed410825f83ccf7da944413b424c9c8545c4b08eb3c33c7f413', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', 'a21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'target', '{"emptied":false,"partition":"p_HYRT6GD077XQYQTQ","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'fe61294731e8e96a824f97b99e3f4135332857cd511ac8a6edc010f6b6bfe38e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.048Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'f3e6842b7d1fc391a450d02791864b8233c640cb819561ad1a9eea6dd5a5e07a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/set/f2', '"35"', '4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '3ac33b27bfa2952d03116cfb0738c29f2d1788c9b86eb23503066dd39e2c07c5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request_key', '{"key":"c7945d578f311e836f56dec1eb95b629e6957ef397d879b4d5b5d0a263f3a6f4"}', 'acb58b47d898bb4e2124db6c67a9374482866dde0cd0347c3415891d25f828e6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'request', '{"intent":"update","row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', '0fbd6da14c8bb89b2c509cc12e2594f0808f28ae5b5986ed88be03495edcfeb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_CH59R6HG2JN0HTJC"}', 'a72b9fe6343ec9bd4ee4db591442b041e86838a223dc746cf91feb998241de93', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', 'ec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', 'b073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","sv":1,"table":"t1"}', '3ef6ed871eb6eed410825f83ccf7da944413b424c9c8545c4b08eb3c33c7f413', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', 'fae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'target', '{"item":"pi_63FNDFF1CGCYBF9X","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_N7AK4BRP904JW3ZMSN64JSJD6Q","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '75a4b37c33c08e45773d8f142a05602af9d84613ae38ab03f0b1c0bd904064cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.059Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '3557f63e271602ac832ef79aac4097f14cbfa7b996ed634542bfbbdc6774f906', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_2EBKNJ8RWB58N58YV0NW9T9EEC","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '7b2abcf1195b51e3149064f7693e6d2efc35bb995cd9fa4e1b0b29b631acbdbe', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f1', '"half of lunch"', 'c41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f2', '"r_2EBKNJ8RWB58N58YV0NW9T9EEC"', 'd100c29f7090aacf81204fa4bae4b45257128f6d8c64a720890be8a4eb5e0561', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3","table":"t4"}', '5fb9faec3882a6dea6113cc7137f88f1775954ea1ee730985fa36448bd35ca23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request_key', '{"key":"a28d97800db982ad5246352cf3d88b2001316f44d8bd0b6677c10e4d0f2dcf80"}', '48d1cfc0c3a087e98eca52e3e938ac472eee5523c5d7c4863003c5ada6d061be', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_2EBKNJ8RWB58N58YV0NW9T9EEC","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_2EBKNJ8RWB58N58YV0NW9T9EEC","note":"half of lunch"},"table":"household.refunds"}', 'f171257248e8bf39fd5bab59cd685a1551241806f14a0d7dfd8e2b0fe87ccf13', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_9KD9TN0Z5GV423KJ"}', 'db741a87981a2eccc7b61c4edc7bfe88db879453e50ee17721e09d4c4707135d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_2EBKNJ8RWB58N58YV0NW9T9EEC"}', '7267b43d9d2617240f4d3ef88eb61dd68add5399498b2577a3e6878a8675533e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3","sv":1,"table":"t4"}', '8a60f882b8c7e8406ab9b85176407d0e5b4c64b972dfd112b243337d27c13a7b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.068Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '5bb759f698da062314389248305a0c8f0a6f01505ca025ce1c735a92b284abac', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f1', '"food"', '90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f2', '"5000"', '804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_KE7GAXD1559GCT272EXHM1HZT3","intent":"update","table":"t2"}', '34e53d133f5535eb1c6e2f38e1140374e637a3adc2f2427a631ed2cb1af8cd2f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request_key', '{"key":"45ebaaf8ac01860e9488eb5338340d6eba0e36b0841fecf1834d6e5c6b1b951b"}', 'c0239ee30e5950d42ba065b006371d413a07fe113a576b22a64aaf07f9fb59d2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', 'e8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_3RDNDYMAKTBHBA4Y"}', '824a768685ea2b3927090ff5e0613279efb2af71b48a7f1593362f0ceeb8ad64', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_KE7GAXD1559GCT272EXHM1HZT3","intent":"update","op_index":0,"sv":1,"table":"t2"}', '06c23c6a8627eaa78ef1cd0038e545727175c703341dca405e04423e5fa08e27', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'valid_sources', '[53]', '17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.078Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '2ca446d824696033f45dc62cfd3cbfd149e0198d03ea2335c716c2455752776b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/set/f2', '"4000"', '91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_KE7GAXD1559GCT272EXHM1HZT3","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '43ac430a6b38bdff48fc1a39d8f641ec221d34610d150af639e5ec01c4be8a0a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request_key', '{"key":"697b64c5ff9401ca969a462966358bf88d41e71c61bac37df54bd872ad17ae82"}', '7f61639cd4a968788ba080a80d45ae3fba6d2482452def9ad27d11ae4dd7ef8e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_YXR2WWG397PGMF9S"}', 'aed3615ea033e825abc3e34359c2bcee2f610c3728e39e4be49170c36efe1047', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', 'b903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'target', '{"cause":"request","entity":"e_KE7GAXD1559GCT272EXHM1HZT3","intent":"update","op_index":0,"sv":1,"table":"t2"}', '4f8063d0092ba2418e86f9a5c3bd83ef32eb4a8ddfc8c3eb89a858567fc05a50', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'valid_sources', '[56]', '0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.089Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '778005a2c3407cab4bf65ccd37d03bbd45bab1250fe92f0f592306aea26085db', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/set/f2', '"4500"', 'bf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_KE7GAXD1559GCT272EXHM1HZT3","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '60e1f34bcd7c6bac4a8d6879925bbd98fb929679ddd0ff83793c888b66b2b671', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request_key', '{"key":"9d5b6e74d878a7626bf43421e47f2b50600e3a94fe8241463cb2d6651d73e066"}', '5346a51b1511b73b6c59737bff6afb3d4cc98995c2f40f3a365d19ccae664fda', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', 'c5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ARTC22C9VZ93QXBB"}', '35233b0f2eb8a9699bb8a7d26de9db86abeee27c69225d10d44af4292f1282d5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', 'f288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', 'ef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', 'ee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', 'e6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'target', '{"cause":"request","entity":"e_KE7GAXD1559GCT272EXHM1HZT3","intent":"update","op_index":0,"sv":1,"table":"t2"}', '4f8063d0092ba2418e86f9a5c3bd83ef32eb4a8ddfc8c3eb89a858567fc05a50', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'valid_sources', '[59]', '8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/set/f3', '"12"', 'f9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', 'e2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', 'f6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', 'f698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'target', '{"entity":"e_KE7GAXD1559GCT272EXHM1HZT3","item":"pi_8DFY6KZ9MF271CFQ","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '8ef45df4e0bf5a4bc6a685fd91e855e0286c1596704ce2feeff1c3e594931b55', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.102Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'b9fe6ff3c50a66f5fd465720c8c6ba34d41b261b518d77a1e263a6b1dafa23e3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f2', '"k-1"', 'f613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f3', '"10"', '536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_BKRPNFE8Y34SD0G8T1T3KY4G4A","table":"t3"}', 'a27bcd7df2ce2d6a68f5b151d48b6f084c43e54dfed0854b120b3b8ff09f032c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f2', '"k-2"', '242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f3', '"21"', '6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_9CQPP74NBFK2QEW08FVHYD4SGG","table":"t3"}', 'b9297b5013ee9c8bbb86aba70df3cc0e9eb5178079bc040dc83a26a589cbc4c3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', 'e0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_AC60JK9SAJYA6Y4D"}', 'ce992a004096c4d3b08118d548fd7be7444806dd808684a2801f393769d4edaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_G0GRRNS5E4CT31J5"}', 'be1e8000c3f47022c2027802faeec8e8088813c34c9ef16c7212129ef4e41a6a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', 'f1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', 'c5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_BKRPNFE8Y34SD0G8T1T3KY4G4A","sv":1,"table":"t3"}', '58c301b1285196299d4aaa3f5122298f10a039391f5845e1c335c096390af3ec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', 'a00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', 'db2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_9CQPP74NBFK2QEW08FVHYD4SGG","sv":1,"table":"t3"}', '64c943aff8b8a0abb4ee5fdf1ebfe6fa9344d61925515671094d018c572ea66d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T12:13:32.119Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '058b082c324a8c1d46decce8c69e683fb85aa700c2230752156ae017ab46ea29', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/baseline', '{"f3":62}', '850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/noop', '["f1","f2"]', '8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_BKRPNFE8Y34SD0G8T1T3KY4G4A","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '6204682eb25cfd61d4cb097cf311929726e7cedaffb9daee92e04690607d46bc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_9S27FMYGSQBMHXRT"}', '3653f96a7b5bf57270def0105b390caab247d416a51336f55988a55d6306592f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', 'ea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', 'a85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_BKRPNFE8Y34SD0G8T1T3KY4G4A","sv":1,"table":"t3"}', 'f2aa0811988ed9c12a6cdeeb03e1bacccf1e87e026e99c67001d85200bbafc15', NULL, NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_SFND68NBJN9PXK9A', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_HYRT6GD077XQYQTQ', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_HYRT6GD077XQYQTQ', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_HYRT6GD077XQYQTQ', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_54NG88WRW70FX9YV', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_HYRT6GD077XQYQTQ', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_54NG88WRW70FX9YV', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_SFND68NBJN9PXK9A', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_SFND68NBJN9PXK9A', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_SFND68NBJN9PXK9A', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_HYRT6GD077XQYQTQ', 1, 43);


--
-- Data for Name: events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.events VALUES (1, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.664Z","node_id":"n_VN15FCZZWVJME32BEE34FBT1PR","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '16995d2405a262f4ce5929bad4d66961db8f49799133e95028a8b9c810d359b4', 'tenant.genesis', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.664Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (2, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.906Z","prev_hash":"16995d2405a262f4ce5929bad4d66961db8f49799133e95028a8b9c810d359b4","seq":2,"slot":"sl_PCE85DWRQP3TBWSX","type":"schema.draft_submitted","v":1}', 'cd0a8ab9472ac12987a8b0a406397ea5d67e153a1494a0a085a938b9763d4819', 'schema.draft_submitted', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.906Z', 2, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (3, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.906Z","op":2,"prev_hash":"cd0a8ab9472ac12987a8b0a406397ea5d67e153a1494a0a085a938b9763d4819","seq":3,"slot":"sl_PCE85DWRQP3TBWSX","type":"schema.compiled","v":1}', 'e587d6151e641d8b68d3405daa7bfb74736e24bf870051e648350d339d1dcefa', 'schema.compiled', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.906Z', 2, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (4, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.906Z","op":2,"prev_hash":"e587d6151e641d8b68d3405daa7bfb74736e24bf870051e648350d339d1dcefa","seq":4,"slot":"sl_PCE85DWRQP3TBWSX","type":"schema.confirmed","v":1}', 'f5922121f60ce3859ff23cf1835622bcdc8c8b88cb557e699e71715a0b05e2c9', 'schema.confirmed', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.906Z', 2, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (5, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.906Z","op":2,"prev_hash":"f5922121f60ce3859ff23cf1835622bcdc8c8b88cb557e699e71715a0b05e2c9","seq":5,"slot":"sl_PCE85DWRQP3TBWSX","type":"slot.policy_set","v":1}', '965c3365355a6c9a320f172c3ad994dfe3de7342d860094f4997c4cfd68d63b2', 'slot.policy_set', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.906Z', 2, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (6, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.906Z","op":2,"prev_hash":"965c3365355a6c9a320f172c3ad994dfe3de7342d860094f4997c4cfd68d63b2","seq":6,"slot":"sl_PCE85DWRQP3TBWSX","type":"schema.switched","v":1}', 'ee384535e2050ac3459725ace8778e02d363ac39663afa154eb6a40a6a9fac35', 'schema.switched', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.906Z', 2, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (7, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.926Z","prev_hash":"ee384535e2050ac3459725ace8778e02d363ac39663afa154eb6a40a6a9fac35","seq":7,"type":"principal.registered","v":1}', '6b23c238f7f5908ad2cd0e80e64b9e8245b841e6e75ee8f69a6217cf0ceac0b5', 'principal.registered', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.926Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (8, '{"actor":"u_HSTFBR123RRV3P0ZV3HX2YQH3J","at":"2026-12-03T12:13:31.930Z","prev_hash":"6b23c238f7f5908ad2cd0e80e64b9e8245b841e6e75ee8f69a6217cf0ceac0b5","seq":8,"type":"principal.registered","v":1}', 'be1b87b5a1740973c67a0014880687dfdc4cb7fd23fa7b3d04ce4b89c7b8e4f7', 'principal.registered', 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', '2026-12-03T12:13:31.930Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (9, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.934Z","prev_hash":"be1b87b5a1740973c67a0014880687dfdc4cb7fd23fa7b3d04ce4b89c7b8e4f7","seq":9,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '13b2c2afd67cb525a364fcd4149c291fd88c9d6c5e2d539846c8a113fc221254', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.934Z', 9, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (10, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.934Z","op":9,"prev_hash":"13b2c2afd67cb525a364fcd4149c291fd88c9d6c5e2d539846c8a113fc221254","seq":10,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '0fc8a3b0fe0edb30b361f2e4c4308ed866616467d1d2134ddd2bced7c0556ce0', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.934Z', 9, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (11, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.934Z","op":9,"prev_hash":"0fc8a3b0fe0edb30b361f2e4c4308ed866616467d1d2134ddd2bced7c0556ce0","seq":11,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', 'd965e636a3d855da6ac52936827420a3572a0699e9892fba2b0ef8f17ca97121', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.934Z', 9, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', NULL);
INSERT INTO public.events VALUES (12, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.934Z","op":9,"prev_hash":"d965e636a3d855da6ac52936827420a3572a0699e9892fba2b0ef8f17ca97121","seq":12,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '59f5d0a5d446566961ea937f4f3207d662e1723017be8bdbe297eb342ec6d4e8', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.934Z', 9, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (13, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.950Z","prev_hash":"59f5d0a5d446566961ea937f4f3207d662e1723017be8bdbe297eb342ec6d4e8","seq":13,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '6cc1102077580ce3918851d97c739d7cf324210816354708a45c5ac503495269', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.950Z', 13, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (14, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.950Z","op":13,"prev_hash":"6cc1102077580ce3918851d97c739d7cf324210816354708a45c5ac503495269","seq":14,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '391814d97044bab703f7ccadb019e96a5e3971ce20a47b38a1ef5dd6c5958007', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.950Z', 13, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (15, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.950Z","op":13,"prev_hash":"391814d97044bab703f7ccadb019e96a5e3971ce20a47b38a1ef5dd6c5958007","seq":15,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '37946d420304f166ce93416dd105bdeb52943d769677fdea546706c9dbf8a82a', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.950Z', 13, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', NULL);
INSERT INTO public.events VALUES (16, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.950Z","op":13,"prev_hash":"37946d420304f166ce93416dd105bdeb52943d769677fdea546706c9dbf8a82a","seq":16,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', 'df96b3f3a4847ddfdac818447e35c23da638ce9f75bf5ba5185d91481ee5a1a1', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.950Z', 13, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (17, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.963Z","prev_hash":"df96b3f3a4847ddfdac818447e35c23da638ce9f75bf5ba5185d91481ee5a1a1","seq":17,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '137f366df8627a66bfa99c6b6c654aac0c165da7c89561be40b9d044f8fe5c3f', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.963Z', 17, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (18, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.963Z","op":17,"prev_hash":"137f366df8627a66bfa99c6b6c654aac0c165da7c89561be40b9d044f8fe5c3f","seq":18,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '87341ab862166ccf30e6d1528349c1edbe0df93a8dd7a0291a6cbe07e97b525e', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.963Z', 17, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (19, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.963Z","op":17,"prev_hash":"87341ab862166ccf30e6d1528349c1edbe0df93a8dd7a0291a6cbe07e97b525e","seq":19,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', 'da82ff65793dbf8bed7f0d9c4f1ac8d95bfa07458f159973ba323f3a003e401e', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.963Z', 17, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_85F62RK3YHN8VAP78H4C4BQ4XR', NULL);
INSERT INTO public.events VALUES (20, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.963Z","op":17,"prev_hash":"da82ff65793dbf8bed7f0d9c4f1ac8d95bfa07458f159973ba323f3a003e401e","seq":20,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '81221a2a8a438f531799ad14dff2ace615df3b575be9a95078a1804e76188e7f', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.963Z', 17, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (21, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.977Z","prev_hash":"81221a2a8a438f531799ad14dff2ace615df3b575be9a95078a1804e76188e7f","seq":21,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'd6716f72c995e0b7acd4004dd4749d2d6ae9db8647a9924f9f97cf1c54dd4c15', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.977Z', 21, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (22, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.977Z","op":21,"prev_hash":"d6716f72c995e0b7acd4004dd4749d2d6ae9db8647a9924f9f97cf1c54dd4c15","seq":22,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '5a812a5d40a82c499242fa7dedf0f526dd5eaa522ea232651cc6478179d53ce8', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.977Z', 21, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (23, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.977Z","op":21,"prev_hash":"5a812a5d40a82c499242fa7dedf0f526dd5eaa522ea232651cc6478179d53ce8","seq":23,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '6c24738a50d233f1953f745ba15ef24751953aa1b43e6b71bf97f71625148722', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.977Z', 21, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', NULL);
INSERT INTO public.events VALUES (24, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.977Z","op":21,"prev_hash":"6c24738a50d233f1953f745ba15ef24751953aa1b43e6b71bf97f71625148722","seq":24,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '9909a9de1b732459037f9a86f68c79e3259e08c4fb8beef4de01c188abac34df', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.977Z', 21, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (25, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.991Z","prev_hash":"9909a9de1b732459037f9a86f68c79e3259e08c4fb8beef4de01c188abac34df","seq":25,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'e880e60cf7fbb208029b0658e638c89ea33316c3a131ec05c31d5a4e34206085', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.991Z', 25, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (26, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.991Z","op":25,"prev_hash":"e880e60cf7fbb208029b0658e638c89ea33316c3a131ec05c31d5a4e34206085","seq":26,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '4755337475a10c03e6fbeddc5775395fb7abece33d24c4c34d36ae7ce35828d3', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.991Z', 25, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (27, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.991Z","op":25,"prev_hash":"4755337475a10c03e6fbeddc5775395fb7abece33d24c4c34d36ae7ce35828d3","seq":27,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', 'c28a84c4a928159f6bb290683f64c3733d683f9d2d7ac7487f2bf0480c1afcc8', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.991Z', 25, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_85F62RK3YHN8VAP78H4C4BQ4XR', NULL);
INSERT INTO public.events VALUES (28, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:31.991Z","op":25,"prev_hash":"c28a84c4a928159f6bb290683f64c3733d683f9d2d7ac7487f2bf0480c1afcc8","seq":28,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '5faa60ec8b033327f04fd64328870452773a532cc57c3912e2b3cc09b9604209', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:31.991Z', 25, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (29, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.006Z","prev_hash":"5faa60ec8b033327f04fd64328870452773a532cc57c3912e2b3cc09b9604209","seq":29,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '95ad766365a6232df0e11877253a5b61bb514bee4d50d2de08b4199478eb39a8', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.006Z', 29, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (30, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.006Z","op":29,"prev_hash":"95ad766365a6232df0e11877253a5b61bb514bee4d50d2de08b4199478eb39a8","seq":30,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', 'e8bd8c5049a17207a5850e91ed3f728148885ef7f76a3b11b49642112cc9ffa1', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.006Z', 29, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (31, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.006Z","op":29,"prev_hash":"e8bd8c5049a17207a5850e91ed3f728148885ef7f76a3b11b49642112cc9ffa1","seq":31,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '1c8fa6a579d93b9de82384b4ba219a74f8e3d10d45895d9a9693bea1fb8bb9b2', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.006Z', 29, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_4H711NSDWXF3QE09WN2A63QTZD', NULL);
INSERT INTO public.events VALUES (32, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.006Z","op":29,"prev_hash":"1c8fa6a579d93b9de82384b4ba219a74f8e3d10d45895d9a9693bea1fb8bb9b2","seq":32,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '8376c6854920f18b4925f1416239c883bc930896c3206f9d24c844892cc22e4b', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.006Z', 29, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (33, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.019Z","prev_hash":"8376c6854920f18b4925f1416239c883bc930896c3206f9d24c844892cc22e4b","seq":33,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '74562b4439c2b45aad1b7e8b301381f823bdaa5d328e6ae9ea2006abb1387c2a', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.019Z', 33, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (34, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.019Z","op":33,"prev_hash":"74562b4439c2b45aad1b7e8b301381f823bdaa5d328e6ae9ea2006abb1387c2a","seq":34,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '34ef65da617139bd5511151710d17e29e9b3650ba2b157ca77e2612f5de9fff8', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.019Z', 33, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (35, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.019Z","op":33,"prev_hash":"34ef65da617139bd5511151710d17e29e9b3650ba2b157ca77e2612f5de9fff8","seq":35,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', 'b8635957d746ad8ec24627717ffd2e9db5515d57d3e390cbe21de4fc0b6bac62', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.019Z', 33, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_4H711NSDWXF3QE09WN2A63QTZD', NULL);
INSERT INTO public.events VALUES (36, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.019Z","op":33,"prev_hash":"b8635957d746ad8ec24627717ffd2e9db5515d57d3e390cbe21de4fc0b6bac62","seq":36,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '2db13b1024cd7012529565f47538c490fdda74c957aecc5ba6af60cdea4db3d7', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.019Z', 33, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (37, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.029Z","prev_hash":"2db13b1024cd7012529565f47538c490fdda74c957aecc5ba6af60cdea4db3d7","seq":37,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '0c75b06912b4c2e8b61bcfd6fc6ebc25b1d02b89d416ac18512e00a2cc7a3578', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.029Z', 37, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (38, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.029Z","op":37,"prev_hash":"0c75b06912b4c2e8b61bcfd6fc6ebc25b1d02b89d416ac18512e00a2cc7a3578","seq":38,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', 'c5171e68d3d3d27e14070cc864fa03c37bc836602f324d78419b1d471c984278', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.029Z', 37, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (39, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.029Z","op":37,"prev_hash":"c5171e68d3d3d27e14070cc864fa03c37bc836602f324d78419b1d471c984278","seq":39,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', 'c9441b3d317cc0fbe9fadb0f8c4b23c6ecac0a05ef61f00932f542986c50ee20', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.029Z', 37, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_4H711NSDWXF3QE09WN2A63QTZD', NULL);
INSERT INTO public.events VALUES (40, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.029Z","op":37,"prev_hash":"c9441b3d317cc0fbe9fadb0f8c4b23c6ecac0a05ef61f00932f542986c50ee20","seq":40,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '9c8ea2402b25f7872ae8cd35b63bbc36acf3bb87aeec17f8dfed5726bfee9ce7', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.029Z', 37, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (41, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.039Z","prev_hash":"9c8ea2402b25f7872ae8cd35b63bbc36acf3bb87aeec17f8dfed5726bfee9ce7","seq":41,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '908674d12cb4f86c5c9c13c9375f9e81ca6188c3065688b2161a5c20a2f20ce4', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.039Z', 41, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (42, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.039Z","op":41,"prev_hash":"908674d12cb4f86c5c9c13c9375f9e81ca6188c3065688b2161a5c20a2f20ce4","seq":42,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '98ea9b079007a013e18b428f0f42735f47d2f6c95489b1a74932410e4d29c346', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.039Z', 41, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (43, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.039Z","op":41,"prev_hash":"98ea9b079007a013e18b428f0f42735f47d2f6c95489b1a74932410e4d29c346","seq":43,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '2bb08aa325ac9872c1680177475f75635bb553a6c05643f3a403dc94df3f7639', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.039Z', 41, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', NULL);
INSERT INTO public.events VALUES (44, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.039Z","op":41,"prev_hash":"2bb08aa325ac9872c1680177475f75635bb553a6c05643f3a403dc94df3f7639","seq":44,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.derived","v":1}', '8be09d91643a5abc1231adcf4e2479f7dfb35aeb4f1ee36d53816f7f7b58e1d5', 'write.derived', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.039Z', 41, 'sl_PCE85DWRQP3TBWSX', 't5', NULL, NULL);
INSERT INTO public.events VALUES (45, '{"actor":"ci_V0BV5JSWAK1Z0PJS0VNJEY970N","at":"2026-12-03T12:13:32.048Z","prev_hash":"8be09d91643a5abc1231adcf4e2479f7dfb35aeb4f1ee36d53816f7f7b58e1d5","seq":45,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', '6c13f158cb1b7d36abdad362e7859c620ef81e602f6db7a7c272c3e140649257', 'write.head', 'ci_V0BV5JSWAK1Z0PJS0VNJEY970N', '2026-12-03T12:13:32.048Z', 45, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (46, '{"actor":"ci_V0BV5JSWAK1Z0PJS0VNJEY970N","at":"2026-12-03T12:13:32.048Z","op":45,"prev_hash":"6c13f158cb1b7d36abdad362e7859c620ef81e602f6db7a7c272c3e140649257","seq":46,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', 'a05893d5648347734f6d351e44189b93de75e3c9d474581e499f7afbe4c36c1f', 'source.recorded', 'ci_V0BV5JSWAK1Z0PJS0VNJEY970N', '2026-12-03T12:13:32.048Z', 45, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (47, '{"actor":"ci_V0BV5JSWAK1Z0PJS0VNJEY970N","at":"2026-12-03T12:13:32.048Z","op":45,"prev_hash":"a05893d5648347734f6d351e44189b93de75e3c9d474581e499f7afbe4c36c1f","seq":47,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '1bcdd5127ff3afd606a24834d79f86d4152c3237f919a42a113c364ab09fcd98', 'write.base', 'ci_V0BV5JSWAK1Z0PJS0VNJEY970N', '2026-12-03T12:13:32.048Z', 45, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', NULL);
INSERT INTO public.events VALUES (48, '{"actor":"ci_V0BV5JSWAK1Z0PJS0VNJEY970N","at":"2026-12-03T12:13:32.048Z","op":45,"prev_hash":"1bcdd5127ff3afd606a24834d79f86d4152c3237f919a42a113c364ab09fcd98","seq":48,"slot":"sl_PCE85DWRQP3TBWSX","type":"item.created","v":1}', 'bdf87c232901aa3685bd66799e048b911375cb70927a8f9653360c3f4e979c1c', 'item.created', 'ci_V0BV5JSWAK1Z0PJS0VNJEY970N', '2026-12-03T12:13:32.048Z', 45, 'sl_PCE85DWRQP3TBWSX', 't1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 47);
INSERT INTO public.events VALUES (49, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.059Z","prev_hash":"bdf87c232901aa3685bd66799e048b911375cb70927a8f9653360c3f4e979c1c","seq":49,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'a09b7ba15636d729b2868e658b1133d083f481bc13c7c4e547f4bedb3bbfb3cc', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.059Z', 49, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (50, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.059Z","op":49,"prev_hash":"a09b7ba15636d729b2868e658b1133d083f481bc13c7c4e547f4bedb3bbfb3cc","seq":50,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '87663364ce1aa178842e07795b0ffecb48dafc5d43fad3fd2403b8b444d85ad3', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.059Z', 49, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (51, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.059Z","op":49,"prev_hash":"87663364ce1aa178842e07795b0ffecb48dafc5d43fad3fd2403b8b444d85ad3","seq":51,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', 'b8c0451319c61ac52f385ed735e33204fbbe13618f6eff52abb637a1014d0069', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.059Z', 49, 'sl_PCE85DWRQP3TBWSX', 't4', 'r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', NULL);
INSERT INTO public.events VALUES (52, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.068Z","prev_hash":"b8c0451319c61ac52f385ed735e33204fbbe13618f6eff52abb637a1014d0069","seq":52,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'd36f3b771cf20b38836d83ae7a7a0d05a53f21f4c58ce93dd320ccca0aa53131', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.068Z', 52, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (53, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.068Z","op":52,"prev_hash":"d36f3b771cf20b38836d83ae7a7a0d05a53f21f4c58ce93dd320ccca0aa53131","seq":53,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '17e131fcc8415c4b7024acc9b956f8e987aa71fcd50f4fbd454cd53e1b1ef53d', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.068Z', 52, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (54, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.068Z","op":52,"prev_hash":"17e131fcc8415c4b7024acc9b956f8e987aa71fcd50f4fbd454cd53e1b1ef53d","seq":54,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '40fe16a81ff88d294b090c009fb77e97bef62f2786ce12dc9f52fd520bac32fa', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.068Z', 52, 'sl_PCE85DWRQP3TBWSX', 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', NULL);
INSERT INTO public.events VALUES (55, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.078Z","prev_hash":"40fe16a81ff88d294b090c009fb77e97bef62f2786ce12dc9f52fd520bac32fa","seq":55,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'eb670fd2f6a5245901cd2656c0944f18fa116e6b6397088977c1a1992dc22fbd', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.078Z', 55, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (56, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.078Z","op":55,"prev_hash":"eb670fd2f6a5245901cd2656c0944f18fa116e6b6397088977c1a1992dc22fbd","seq":56,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '692b0bd9bb248e997fb3ac62681aaa2bff53bc068b134717f24fc7a43e63bac5', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.078Z', 55, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (57, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.078Z","op":55,"prev_hash":"692b0bd9bb248e997fb3ac62681aaa2bff53bc068b134717f24fc7a43e63bac5","seq":57,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '79dc477512daff5123811e26c00a2af818eaa45ac8303497f0d6a85eb130f7dc', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.078Z', 55, 'sl_PCE85DWRQP3TBWSX', 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', NULL);
INSERT INTO public.events VALUES (58, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.089Z","prev_hash":"79dc477512daff5123811e26c00a2af818eaa45ac8303497f0d6a85eb130f7dc","seq":58,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'f49cbfecd58afba09e8c0b02eb21bca699763c50ad7db5b9a0518341f5e2b68c', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.089Z', 58, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (59, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.089Z","op":58,"prev_hash":"f49cbfecd58afba09e8c0b02eb21bca699763c50ad7db5b9a0518341f5e2b68c","seq":59,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '14826666717a3ad822ff0119880ac1ce5bc0ec1c24f88fce5e146d657243dd5f', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.089Z', 58, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (60, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.089Z","op":58,"prev_hash":"14826666717a3ad822ff0119880ac1ce5bc0ec1c24f88fce5e146d657243dd5f","seq":60,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', 'b864520d1c5528082fce6c442a21f6002565644d39011d9e3c46c1e7efefb595', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.089Z', 58, 'sl_PCE85DWRQP3TBWSX', 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', NULL);
INSERT INTO public.events VALUES (61, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.089Z","op":58,"prev_hash":"b864520d1c5528082fce6c442a21f6002565644d39011d9e3c46c1e7efefb595","seq":61,"slot":"sl_PCE85DWRQP3TBWSX","type":"item.created","v":1}', 'f8247cfd5944e91020646af6fe7b0a15c085ef4474fdea33237889b7f3b709ac', 'item.created', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.089Z', 58, 'sl_PCE85DWRQP3TBWSX', 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', 60);
INSERT INTO public.events VALUES (62, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.102Z","prev_hash":"f8247cfd5944e91020646af6fe7b0a15c085ef4474fdea33237889b7f3b709ac","seq":62,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'df21386851cc77ac5980ae8b700a7974721565356db4c2792e35debd563c7c6a', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.102Z', 62, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (63, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.102Z","op":62,"prev_hash":"df21386851cc77ac5980ae8b700a7974721565356db4c2792e35debd563c7c6a","seq":63,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '773dadb06bf0a15e3dd689fd394203abca529d46fac8b41284c86778e303dfd8', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.102Z', 62, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (64, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.102Z","op":62,"prev_hash":"773dadb06bf0a15e3dd689fd394203abca529d46fac8b41284c86778e303dfd8","seq":64,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', '6d80f51ed14cb34e970383e91e1b9acf8ea0e05135f9069830d51706a76047e2', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.102Z', 62, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (65, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.102Z","op":62,"prev_hash":"6d80f51ed14cb34e970383e91e1b9acf8ea0e05135f9069830d51706a76047e2","seq":65,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '46c9b34aff97a7f1072b5889ec70d52100e989e612213d5a7271c3c394265934', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.102Z', 62, 'sl_PCE85DWRQP3TBWSX', 't3', 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', NULL);
INSERT INTO public.events VALUES (66, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.102Z","op":62,"prev_hash":"46c9b34aff97a7f1072b5889ec70d52100e989e612213d5a7271c3c394265934","seq":66,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '5ba473ef480b1d1fa4ecac8047538e1c2d777ca8436db4855792721dce58732e', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.102Z', 62, 'sl_PCE85DWRQP3TBWSX', 't3', 'r_9CQPP74NBFK2QEW08FVHYD4SGG', NULL);
INSERT INTO public.events VALUES (67, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.119Z","prev_hash":"5ba473ef480b1d1fa4ecac8047538e1c2d777ca8436db4855792721dce58732e","seq":67,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.head","v":1}', 'c86ac1361fb3ce75aa865368c115f8697c4dd3584e861fc6dabf1054556ef210', 'write.head', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.119Z', 67, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (68, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.119Z","op":67,"prev_hash":"c86ac1361fb3ce75aa865368c115f8697c4dd3584e861fc6dabf1054556ef210","seq":68,"slot":"sl_PCE85DWRQP3TBWSX","type":"source.recorded","v":1}', 'a588862b294aac0d42615a31e685d53ed4feb1a8a235b07baa549717b8ebb224', 'source.recorded', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.119Z', 67, 'sl_PCE85DWRQP3TBWSX', NULL, NULL, NULL);
INSERT INTO public.events VALUES (69, '{"actor":"ci_V176DENNPDEAETDYAHZC61CFKK","at":"2026-12-03T12:13:32.119Z","op":67,"prev_hash":"a588862b294aac0d42615a31e685d53ed4feb1a8a235b07baa549717b8ebb224","seq":69,"slot":"sl_PCE85DWRQP3TBWSX","type":"write.base","v":1}', '595b9668f2a43d19c7d08d2777c5ddbde83e5c08d393033f683ede0d8e2e936f', 'write.base', 'ci_V176DENNPDEAETDYAHZC61CFKK', '2026-12-03T12:13:32.119Z', 67, 'sl_PCE85DWRQP3TBWSX', 't3', 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', NULL);


--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_9CQPP74NBFK2QEW08FVHYD4SGG', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'disputed', 'pi_63FNDFF1CGCYBF9X', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_KE7GAXD1559GCT272EXHM1HZT3', 'awaiting', 'pi_8DFY6KZ9MF271CFQ', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'ver', 21, 0, 'rd_WA6E253MYCR3PAQH');
INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'r_4H711NSDWXF3QE09WN2A63QTZD', 'ver', 37, 0, 'rd_WA6E253MYCR3PAQH');
INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'ver', 41, 0, 'rd_WA6E253MYCR3PAQH');
INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'e_KE7GAXD1559GCT272EXHM1HZT3', 'ver', 55, 0, 'rd_NYBKXXSRFA7ZR0NG');
INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'r_9CQPP74NBFK2QEW08FVHYD4SGG', 'ver', 62, 0, 'rd_QEMPXSN96Y8091X7');
INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'ver', 67, 0, 'rd_QEMPXSN96Y8091X7');
INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 'ver', 49, 0, 'rd_PR3GGXYQRS58RMEX');
INSERT INTO public.last_read VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', '', 'sl_PCE85DWRQP3TBWSX', 'sv', 1, 0, 'rd_EV525S24QN0VYN3E');
INSERT INTO public.last_read VALUES ('ci_V0BV5JSWAK1Z0PJS0VNJEY970N', '', 'sl_PCE85DWRQP3TBWSX', 'sv', 1, 0, 'rd_FH5FVMV68ARRH51M');
INSERT INTO public.last_read VALUES ('ci_V0BV5JSWAK1Z0PJS0VNJEY970N', '', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'ver', 21, 0, 'rd_FH5FVMV68ARRH51M');
INSERT INTO public.last_read VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', '', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'ver', 21, 0, 'rd_TTPFM0P0Z08WF4YK');
INSERT INTO public.last_read VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', '', 'r_4H711NSDWXF3QE09WN2A63QTZD', 'ver', 37, 0, 'rd_TTPFM0P0Z08WF4YK');
INSERT INTO public.last_read VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', '', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'ver', 41, 0, 'rd_TTPFM0P0Z08WF4YK');
INSERT INTO public.last_read VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', '', 'r_9CQPP74NBFK2QEW08FVHYD4SGG', 'ver', 62, 0, 'rd_1MZD8JBGT9ZQQD41');
INSERT INTO public.last_read VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', '', 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'ver', 67, 0, 'rd_1MZD8JBGT9ZQQD41');
INSERT INTO public.last_read VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', '', 'sl_PCE85DWRQP3TBWSX', 'sv', 1, 0, 'rd_VAVDCP1Z1YN3F26E');
INSERT INTO public.last_read VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', '', 'e_KE7GAXD1559GCT272EXHM1HZT3', 'ver', 55, 0, 'rd_VAVDCP1Z1YN3F26E');


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '5');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_E0NBFDQBD0JQM0K7QNXMPNW723');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_HYRT6GD077XQYQTQ', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_54NG88WRW70FX9YV', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_SFND68NBJN9PXK9A', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_63FNDFF1CGCYBF9X', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_63FNDFF1CGCYBF9X', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_63FNDFF1CGCYBF9X', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_63FNDFF1CGCYBF9X', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_8DFY6KZ9MF271CFQ', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_8DFY6KZ9MF271CFQ', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_8DFY6KZ9MF271CFQ', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_8DFY6KZ9MF271CFQ', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_8DFY6KZ9MF271CFQ', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_8DFY6KZ9MF271CFQ', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_63FNDFF1CGCYBF9X', 'conflict', 'sl_PCE85DWRQP3TBWSX', 't1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'open', NULL, 45);
INSERT INTO public.pending_items VALUES ('pi_8DFY6KZ9MF271CFQ', 'awaiting_confirmation', 'sl_PCE85DWRQP3TBWSX', 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', 'open', NULL, 58);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 't1', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_V176DENNPDEAETDYAHZC61CFKK');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_HSTFBR123RRV3P0ZV3HX2YQH3J', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_V176DENNPDEAETDYAHZC61CFKK', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_V0BV5JSWAK1Z0PJS0VNJEY970N', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_WA6E253MYCR3PAQH', 1, 'ci_V176DENNPDEAETDYAHZC61CFKK', NULL, '2026-12-03T12:13:32.128Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_NYBKXXSRFA7ZR0NG', 2, 'ci_V176DENNPDEAETDYAHZC61CFKK', NULL, '2026-12-03T12:13:32.135Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-03"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_QEMPXSN96Y8091X7', 3, 'ci_V176DENNPDEAETDYAHZC61CFKK', NULL, '2026-12-03T12:13:32.142Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_PR3GGXYQRS58RMEX', 4, 'ci_V176DENNPDEAETDYAHZC61CFKK', NULL, '2026-12-03T12:13:32.148Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_EV525S24QN0VYN3E', 5, 'ci_V176DENNPDEAETDYAHZC61CFKK', NULL, '2026-12-03T12:13:32.154Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_FH5FVMV68ARRH51M', 6, 'ci_V0BV5JSWAK1Z0PJS0VNJEY970N', NULL, '2026-12-03T12:13:32.159Z', 67, 'history', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_2EBKNJ8RWB58N58YV0NW9T9EEC"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_TTPFM0P0Z08WF4YK', 7, 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', NULL, '2026-12-03T12:13:32.164Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_1MZD8JBGT9ZQQD41', 8, 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', NULL, '2026-12-03T12:13:32.168Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_ZGKKRJ724E4TD16H', 9, 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', NULL, '2026-12-03T12:13:32.171Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_VAVDCP1Z1YN3F26E', 10, 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', NULL, '2026-12-03T12:13:32.175Z', 67, 'query', false, false, 'sl_PCE85DWRQP3TBWSX', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_M1YEYE2PP3YWR8BG', 11, 'u_HSTFBR123RRV3P0ZV3HX2YQH3J', NULL, '2026-12-03T12:13:32.179Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_WA6E253MYCR3PAQH', 0, 't1', 'r_4H711NSDWXF3QE09WN2A63QTZD', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_WA6E253MYCR3PAQH', 1, 't1', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_WA6E253MYCR3PAQH', 2, 't1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_NYBKXXSRFA7ZR0NG', 0, 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_QEMPXSN96Y8091X7', 0, 't3', 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_QEMPXSN96Y8091X7', 1, 't3', 'r_9CQPP74NBFK2QEW08FVHYD4SGG', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_PR3GGXYQRS58RMEX', 0, 't4', 'r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_EV525S24QN0VYN3E', 0, 't5', 'p_HYRT6GD077XQYQTQ', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_EV525S24QN0VYN3E', 1, 't5', 'p_SFND68NBJN9PXK9A', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_FH5FVMV68ARRH51M', 0, 't1', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TTPFM0P0Z08WF4YK', 0, 't1', 'r_4H711NSDWXF3QE09WN2A63QTZD', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TTPFM0P0Z08WF4YK', 1, 't1', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TTPFM0P0Z08WF4YK', 2, 't1', 'r_N7AK4BRP904JW3ZMSN64JSJD6Q', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_1MZD8JBGT9ZQQD41', 0, 't3', 'r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_1MZD8JBGT9ZQQD41', 1, 't3', 'r_9CQPP74NBFK2QEW08FVHYD4SGG', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ZGKKRJ724E4TD16H', 0, 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_VAVDCP1Z1YN3F26E', 0, 't2', 'e_KE7GAXD1559GCT272EXHM1HZT3', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('598f876eaaff4026a2ae4e11b08fdff5edcf70c456ee36518e88ce47dbfc6216', 2, '2026-12-03T12:13:31.906Z', NULL);
INSERT INTO public.request_keys VALUES ('5950efa234ba824772f2fec26a207dc75ad2554c7f9fe171bafc879faf73bd0d', 9, '2026-12-03T12:13:31.934Z', NULL);
INSERT INTO public.request_keys VALUES ('90ae52617b496b2d645fca3fe7e1c618b5c8c2bbcfcc8e12fca808e85116d350', 13, '2026-12-03T12:13:31.950Z', NULL);
INSERT INTO public.request_keys VALUES ('808b40f4a4b8daca1d25a332bf8e950b548b5dec9bbcee9581c0a02c436f17f9', 17, '2026-12-03T12:13:31.963Z', NULL);
INSERT INTO public.request_keys VALUES ('852f5067b70bd466599fe41337dcb187d342895c361dc518f4e0b2384e7731f2', 21, '2026-12-03T12:13:31.977Z', NULL);
INSERT INTO public.request_keys VALUES ('4c85d35b13c97bee126d84aa0e804bb90238499a42d54e27a9033243fbeb3d1f', 25, '2026-12-03T12:13:31.991Z', NULL);
INSERT INTO public.request_keys VALUES ('cd50ff8e09377094f1d21b0d884de63553a0de572d4d61ea2b212ee60e44702e', 29, '2026-12-03T12:13:32.006Z', NULL);
INSERT INTO public.request_keys VALUES ('daabda0c22f1007da336035a5de395a993ea1e922b804b91be006768ce84658f', 33, '2026-12-03T12:13:32.019Z', NULL);
INSERT INTO public.request_keys VALUES ('86cc74669d20562b23b498310d45656f3430bb605a07d0fb097487ddfc1a25ea', 37, '2026-12-03T12:13:32.029Z', NULL);
INSERT INTO public.request_keys VALUES ('6aff66e2cac972d46e947febecb6c4e4281f3668ada3ed7702c6c9cff4f3f56e', 41, '2026-12-03T12:13:32.039Z', NULL);
INSERT INTO public.request_keys VALUES ('c7945d578f311e836f56dec1eb95b629e6957ef397d879b4d5b5d0a263f3a6f4', 45, '2026-12-03T12:13:32.048Z', NULL);
INSERT INTO public.request_keys VALUES ('a28d97800db982ad5246352cf3d88b2001316f44d8bd0b6677c10e4d0f2dcf80', 49, '2026-12-03T12:13:32.059Z', NULL);
INSERT INTO public.request_keys VALUES ('45ebaaf8ac01860e9488eb5338340d6eba0e36b0841fecf1834d6e5c6b1b951b', 52, '2026-12-03T12:13:32.068Z', NULL);
INSERT INTO public.request_keys VALUES ('697b64c5ff9401ca969a462966358bf88d41e71c61bac37df54bd872ad17ae82', 55, '2026-12-03T12:13:32.078Z', NULL);
INSERT INTO public.request_keys VALUES ('9d5b6e74d878a7626bf43421e47f2b50600e3a94fe8241463cb2d6651d73e066', 58, '2026-12-03T12:13:32.089Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_2EBKNJ8RWB58N58YV0NW9T9EEC', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_N7AK4BRP904JW3ZMSN64JSJD6Q', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_85F62RK3YHN8VAP78H4C4BQ4XR', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_4H711NSDWXF3QE09WN2A63QTZD', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_KE7GAXD1559GCT272EXHM1HZT3', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_9CQPP74NBFK2QEW08FVHYD4SGG', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_PCE85DWRQP3TBWSX', 1, 3, 'd_KQKQRYRK2JRFK82B', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_PCE85DWRQP3TBWSX', 'household', 'Asia/Shanghai', 1, 5, 1);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_6ZH6EFN4Z0NPFY3W', 'user_message', 'user_stated', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (14, 's_XD9SAT1PG5BMXMJS', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (18, 's_9R2Y9D14HRA6NVQ3', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (22, 's_KPRW55294FWN56AZ', 'user_message', 'user_stated', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (26, 's_27HEWEKNAKS6PZVG', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (30, 's_4Z7T0YK4D8PBTP7M', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (34, 's_80EPQ2JHPTYCMT1K', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (38, 's_68MZQB1TEQG66P2K', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (42, 's_3CBRXQ8TN94D4SBT', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (46, 's_CH59R6HG2JN0HTJC', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (50, 's_9KD9TN0Z5GV423KJ', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (53, 's_3RDNDYMAKTBHBA4Y', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (56, 's_YXR2WWG397PGMF9S', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (59, 's_ARTC22C9VZ93QXBB', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (63, 's_AC60JK9SAJYA6Y4D', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (64, 's_G0GRRNS5E4CT31J5', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');
INSERT INTO public.sources VALUES (68, 's_9S27FMYGSQBMHXRT', 'api_call', 'agent_inferred', 'sl_PCE85DWRQP3TBWSX', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_2EBKNJ8RWB58N58YV0NW9T9EEC', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_85F62RK3YHN8VAP78H4C4BQ4XR', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_4H711NSDWXF3QE09WN2A63QTZD', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_N7AK4BRP904JW3ZMSN64JSJD6Q', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_85F62RK3YHN8VAP78H4C4BQ4XR', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_85F62RK3YHN8VAP78H4C4BQ4XR', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_85F62RK3YHN8VAP78H4C4BQ4XR', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_2EBKNJ8RWB58N58YV0NW9T9EEC', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_85F62RK3YHN8VAP78H4C4BQ4XR', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4H711NSDWXF3QE09WN2A63QTZD', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4H711NSDWXF3QE09WN2A63QTZD', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4H711NSDWXF3QE09WN2A63QTZD', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_4H711NSDWXF3QE09WN2A63QTZD', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_4H711NSDWXF3QE09WN2A63QTZD', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_N7AK4BRP904JW3ZMSN64JSJD6Q', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_KE7GAXD1559GCT272EXHM1HZT3', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_KE7GAXD1559GCT272EXHM1HZT3', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_KE7GAXD1559GCT272EXHM1HZT3', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_KE7GAXD1559GCT272EXHM1HZT3', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_KE7GAXD1559GCT272EXHM1HZT3', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_KE7GAXD1559GCT272EXHM1HZT3', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_9CQPP74NBFK2QEW08FVHYD4SGG', false, 'app', 'k-2', 21);
INSERT INTO public.t_t3_v1 VALUES ('r_BKRPNFE8Y34SD0G8T1T3KY4G4A', false, 'app', 'k-1', 12);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9CQPP74NBFK2QEW08FVHYD4SGG', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9CQPP74NBFK2QEW08FVHYD4SGG', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_9CQPP74NBFK2QEW08FVHYD4SGG', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_BKRPNFE8Y34SD0G8T1T3KY4G4A', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', false, 'half of lunch', 'r_2EBKNJ8RWB58N58YV0NW9T9EEC');


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_GV7DZ2E81Q5YATPK8ZNQ1TT1S3', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_2EBKNJ8RWB58N58YV0NW9T9EEC');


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

\unrestrict IX5smcFBA7x4YMauliqS7zBX0XT3y9Mk2SfQSyEdDSgErOajXpWrxmr4Gkie0cv

