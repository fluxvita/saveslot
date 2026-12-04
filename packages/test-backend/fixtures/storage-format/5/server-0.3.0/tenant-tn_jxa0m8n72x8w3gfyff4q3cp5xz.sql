--
-- PostgreSQL database dump
--

\restrict caAufw02ecvUJt24FzRFciA7eaVHq0odenRN8Lnw36r04d7HR8PKGhaYmqIcLZb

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

INSERT INTO public.base_sources VALUES (11, 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_27R95D9AB5SHN4FK734GW8S9FG', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_27R95D9AB5SHN4FK734GW8S9FG', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_27R95D9AB5SHN4FK734GW8S9FG', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_27R95D9AB5SHN4FK734GW8S9FG', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_W32Q000R051HZZQDG07PHZ0AMT', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_W32Q000R051HZZQDG07PHZ0AMT', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_GT49JXV0E19RJHE6', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_GT49JXV0E19RJHE6', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_GT49JXV0E19RJHE6', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_GT49JXV0E19RJHE6', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_GT49JXV0E19RJHE6', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.content VALUES (1, 'system', '{"kind":"system","principal":"system"}', 'a2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'tenant', '{"event_format":1,"storage_format":5,"tenant_id":"tn_JXA0M8N72X8W3GFYFF4Q3CP5XZ"}', '700846bd23aac00abd87dd38b3068eae9b366efd9eda580942df54f313ca33a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'user', '{"kind":"user","principal":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX"}', '5dd671b65f582213dc2c387e6c6d6b307eece83108e2dc8ef8b00945026d17c3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'ctx', '{"now":"2026-12-03T11:24:13.416Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'd7d2d334761067c6b1cb7a99bb95910cba4468549891af0d453688eb82aa69e7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'request_key', '{"key":"5c5d093da8496658b032bb86bd173b00a001cd0e0f11dfc14e576ede6d3945ea"}', 'c3530395ee13df55dc781e26318d59ca45f8c96b9f2aefc2f337d1982200d927', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_AKJW5P5JDC31JN9S"}', '32d619e8b122c7f4a1d697da31048c1d564066def9df6ee3f82b7555748bf923', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_GT49JXV0E19RJHE6","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', 'e4547c80ab1a4b7ed4fff9467dc63fc4ccd287144a058c3b5dd90071b07c56ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'target', '{"draft_id":"d_AKJW5P5JDC31JN9S","outcome":"applied","target_version":1}', '440d7965841a8e36d68063a917a957e8a5c748d83607b03c9f7d986b41feb98a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (4, 'target', '{"by":"auto","draft_id":"d_AKJW5P5JDC31JN9S","target_version":1}', 'ef89d2203b3efd415c98ec3912d11915ea722b743840f6ac76ab99d519e51321', NULL, NULL, NULL);
INSERT INTO public.content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL);
INSERT INTO public.content VALUES (6, 'target', '{"draft_id":"d_AKJW5P5JDC31JN9S","rebuilt_tables":[],"to_version":1}', 'e13a6eb81e08d458458d859533a6d6b1b558bc0e5bb28801ace62bbd5790cd98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'ctx', '{"now":"2026-12-03T11:24:13.449Z","ruleset_version":1}', 'da4c5211c3680f75111875ade6780018a52d3dcbe8a161d326f9c5c1cf670330', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'name', '{"name":"sample agent"}', '0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'dd5e4f2a6c85d0a926ef2252ce6d2374b055ae3a19cef5704dbc2e6fe0d704b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'ctx', '{"now":"2026-12-03T11:24:13.453Z","ruleset_version":1}', '72b1e517755624036e8cada883aa067c419b7a920684baf852f0d888ea66399c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'name', '{"name":"another agent"}', '95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_X77H8E00S2JYAG25RWBQR0QRK1","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'fd49321f77fb41cda36f3391955754b510fa9ffdab989583fdc115d22475a97c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.456Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '73bff0f13a0ccace1dbf509ef42b6d90cbf1d1ab68fa2ec47859527d2242a1e0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f2', '"45"', '2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f3', '"lunch"', '861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2","table":"t1"}', '190c9b236ce6de0189280d020d1eec5c2fc9e911743b1e83924eba9449abcc22', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request_key', '{"key":"891780a2d5c592652bfc055c6fd489043540e7ed9f681a61201f9cc77e7359f6"}', '512e6710b40e6a18ed568d63a73fb6d1966a97df2766b011a724c97ab0afc22e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_BHVH66J2ZTN4GMF5"}', 'b10117b3e001f7f001817e3ce3605f804653ecab68c803bf066ec6b6bb170a21', NULL, NULL, NULL);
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
INSERT INTO public.content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2","sv":1,"table":"t1"}', '31cd7bc1364eb09e3f99c27149c1942bf9b295623f2625339529a0755928c99f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'key', '{"values":["2026-11-02"]}', 'cc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'target', '{"emptied":false,"partition":"p_H3F4JQTRH843NPJJ","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '45854cd0c57e1c468f882155f0e2f9edb053c378828d65f5e6ba5fbe19ea8125', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.482Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'ec0873237d689080a33973d8a40b900fd2e860657ad6bc86dca77ab3cddd77d7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f2', '"30"', 'f20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f3', '"taxi"', '7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","table":"t1"}', 'b50cf663014fde24267d8e5b8c2be1b345390b7aba87fda590fdf2bc6a0b655a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request_key', '{"key":"fcbe22ef3405fa489821f9241263a8959cb3cbbc511693d5c52370df429e3feb"}', 'efd7b0bae0c1caf67b80dff33f885b7e949c40c95a0332c4fa04b0a040c7fa4e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', 'd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_G0QFDBPR24J3B90M"}', '324c91e4be1c3988fe2e529356e25837619a63c805a7d83abab8aa36a6baa95d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', 'ca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","sv":1,"table":"t1"}', '54919e54bea45a0b318bfa55495cf1d7c52e30c368ceacaac88c13ecdce19b81', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'target', '{"emptied":false,"partition":"p_H3F4JQTRH843NPJJ","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '5acd0891bff3507ee7a4bcd3e4141c7285937401305ea728d3faef5ce6e52696', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.492Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '9a5346289293dbe5dcdccf78b82d4078aca8dcb5a9aeef79d7ee3dc590cae454', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', 'd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f2', '"18"', '0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f3', '"coffee"', '0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_27R95D9AB5SHN4FK734GW8S9FG","table":"t1"}', 'f0c86142c7cfb697705251872e8ba658efcec61d79d0b7713ecbebb5a3d07bd1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request_key', '{"key":"2ce6c2b9faeac6a4390d20f63f88b4b201952ec7f1507bc40410fa2ff6fcf923"}', '7dac4184ffb63f580a7f3e27c8070d290cfde09b582d0bca5f3600ce86d80ca1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HZKDDT82KNBPQV8S"}', 'd2c3036a93637d22b708074582ff5016d1cf3f19b36b0242298728a4ebac3ef3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_27R95D9AB5SHN4FK734GW8S9FG","sv":1,"table":"t1"}', '1692aa718000bb5cb159c97c9a85f264df6d1b1c672e2ef347fef14eeb75349d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'key', '{"values":["2026-11-03"]}', '197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'target', '{"emptied":false,"partition":"p_X7P4GZR9NQS6MMJJ","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '0f3217656343e32b8d166f8ad713d13e507fd5dbfbaf50023212caa844e93077', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.502Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'ff120665cb8ffabd5a8fbe14045a62b6d6e4d028a3bedbe5ed5d82ec3875d5be', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/set/f2', '"54"', '6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '0b328454ed30ae2c2b7231456a3d4deb35f3bc59a7d9b84efae2a1c7d25a02b7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request_key', '{"key":"676108482b2ea35d40425fad686954f614350413acdef13a8e72bb511153a2a8"}', '8d439d702571017bb90843ffeca70623265642d64c41f1d5c1a76b15c9ffb470', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_GF6PMWMMWX1M83VA"}', '0fef5463114cec151c622838b2eb49a7dbbe8bbd8f9d4b0abeec09584e764588', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2","sv":1,"table":"t1"}', 'a411595c253fb3bd380289b9ea4b7c0946143d82a76053dfe505b5ac49fb1e0a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'target', '{"emptied":false,"partition":"p_H3F4JQTRH843NPJJ","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '16384b848f24406870b264246116d45cecc11cee33ea6ee8de4187cd87803fca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.514Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'b5adf8ca34285d43d26c607b339698cb9f2e332f4460d9c706fd45387e045236', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_27R95D9AB5SHN4FK734GW8S9FG","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', 'ca279fda4af9ea088aab9142bd3dd93256b84a75211d5c7bde4a8bc40464ead7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request_key', '{"key":"2e3b1d961260cad9822c36deef6335e6c9bf6169f42eb2a36876f99cbe727435"}', '4add3bd0633c9111b7f211e120bdb551feaaa68caab18c3744367e867caa782c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'request', '{"intent":"revoke","row":"r_27R95D9AB5SHN4FK734GW8S9FG","table":"household.expenses","ver":"v17.0"}', '98aefd1b9bcdd4e55d7bf6ac9c0d629fd2e5cd0b9a3a9141d0ef8f363299bbee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_88VXK6X7ZMCSXXN2"}', '9be8f77e431c85409756a8b0f48e44fdac49a4b7c8265d08bac96f891145728d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'op_sources', '[26]', '9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_27R95D9AB5SHN4FK734GW8S9FG","sv":1,"table":"t1"}', '9dc128218c5c3e696b0e597f44c2c333e907c13d61e0b6ce2cdff8ca7aeb375a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (28, 'target', '{"emptied":true,"partition":"p_X7P4GZR9NQS6MMJJ","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '3ed8b4aee3111ca6ead0e788b3c7e32db58eb7bcbfc88eec51cf508505376cc4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.524Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '4b15abb6ec54b95593ad0cfe49cd506400ea4f76f14e1d4c19c5161c86ed157e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', 'ba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f2', '"9"', '986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f3', '"snack"', '176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","table":"t1"}', '2d9254087ab469c0e20d7aa6945cfa174c9b3c8aa7b2b21c580816d522368a56', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request_key', '{"key":"0388e8f392d2ecda1d7299cb1ebbdd37a11059230077f96c487d70a0c764ad92"}', 'ea14851639272d8fdbedca021e4e6660683cdac23d8b63af234af55871927255', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ZZES38H0TTVXVPG9"}', '3664e3ea366288fe9266dcdf37990298e9f9bbe1d64debb7b6e7e3371edfaf20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","sv":1,"table":"t1"}', '360d9f588954d12f19cf41027ae0970f815ba93739e54b733b0db74254eee53d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'key', '{"values":["2026-11-04"]}', '604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'target', '{"emptied":false,"partition":"p_GMRSBB2CTNTJCVS1","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '4a69024dde0b4ce522e8aea9a1c546ad4ad8ddc953195675f2e62457104c822e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.532Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '5484cee0a5f23534289c8f649280cac6671fa2145192df7157152b465bcd51c1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', 'c71dd2f12cdb5ae946dbe858e11c378d09940ad590f9fac01e03b4b8de0c6793', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request_key', '{"key":"1ba5a3e3f8633e455442a8152a3d6e72a696d56232c15d6d4c3c0be4772c3d57"}', '13e373be559e15225b97eb93702c401646c40e6fadf475749e654d4c18a30183', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'request', '{"intent":"revoke","row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","table":"household.expenses","ver":"v29.0"}', '23b4282ff0bb1ba2d61cfe393d46df6bba9159aad2f759ba4e40c801f9ee6e83', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_7CPYQ0BV0KTQVEQP"}', 'ef9317516007ffd088163c8d599d8057dd59c85fbe73ec8bbf5601b3f10715dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'op_sources', '[34]', 'cf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","sv":1,"table":"t1"}', 'b5eb0ef454694637d3971961572691433ac10d5cc704d237ef02dee58b58cd06', NULL, NULL, NULL);
INSERT INTO public.content VALUES (36, 'target', '{"emptied":true,"partition":"p_GMRSBB2CTNTJCVS1","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'a33039f03bbd6bd654d6a8985fcf214945eda77f9bc9fb628819d0611cfdb326', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.540Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'c744240df67b94043c91f9038affa8289518a36157818567ec20aac096c8fef5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","table":"t1"}', 'e073949c1112ad30c261ebc5594e86c4bb6076b1d28c7f8f6232300396eae1b4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request_key', '{"key":"27a41e68d54cdbd7cf14a8dc30855589b720c3d5f0f618c09b3d10274241cb33"}', '30f81be3596f14f6e690d1bb37af7c8bf65723b5af01f1eb16b9129ff2167d2e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","table":"household.expenses"}', 'd6646e1a473bf658c3ecceb2c92273696b549834dc2e9e4c2ed578f3a47fb6a4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_DQEQSMR0KARVRVA6"}', '4102a8b6a93aad5f76c41a3e32a61cac0729b9f4f21ef1734dfb1deafde1f308', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'op_sources', '[38]', '3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', 'dcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_EYMQCAPBF7B8RSDR033JSN5YC8","sv":1,"table":"t1"}', 'b5eb0ef454694637d3971961572691433ac10d5cc704d237ef02dee58b58cd06', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'target', '{"emptied":false,"partition":"p_GMRSBB2CTNTJCVS1","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '6e53cb848eda89c56b4923a49bed95142bbdb5a5224656baba7037baf38c026b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.551Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '5e62af514fed5d4cd8c327cae67b8f14327f5dfe68e74f90fa4170adf306a8a9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/set/f2', '"32"', 'ca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '6bf7b313ab973ce4aea46a82086d354dfbf181343d5f0a0357742c0289490298', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request_key', '{"key":"900dda3313e357076338ab716712ac060099c54a204d09013ab9afa175da8f39"}', '915c37c21944636d1bd44de2a6f27b0c481e1e9af859437f7bda89bedb9aaa4b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'request', '{"intent":"update","row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', '96080cc1fa58f95b523757abcf88cb442d1da61d98b589fb0a9447c2c4af881d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_KYMK8DXEEHVVTCHJ"}', '0e1eb3e2a092c7cdc9d53d43bd3f68d183ad3f226f42a1bbebfdad949bfb4aa1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', 'd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","sv":1,"table":"t1"}', 'b0a51f595f75a622b4afa82cb66d720d07669684b650385b07c783db6a31f3a6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', 'a21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'target', '{"emptied":false,"partition":"p_H3F4JQTRH843NPJJ","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '80c141a467f5615a82a1f49fd039a9458c95b0d8d06581e5d4af178c520ecfaf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.559Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'de8c0e29a6dd5c8f32d62023e64aad37ac2b89d1f29c8f6ff8630545fe728f6a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/set/f2', '"35"', '4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', 'edd9667ef0b06d8b4b7d29f4da962882b0ec51b7171d719075591e4709522344', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request_key', '{"key":"84ca7731cd9b4d7f77f139d1bcd34af92f2c5246425c98b50ed8ee395fb4cbb7"}', '42b88b5311ac79951607e23a578f1e88a4fe4d82f8a4154be275176fd2c83389', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'request', '{"intent":"update","row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', '3f617567410c77fa64ca2a079c63807c0d88c459aa87dd06613f45a3bd3d71d9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_VZVPGZ0GEAFD9NZE"}', '944e22627f599107a7849452c9e5967821eb216b0d3ce8831e00970236ef605a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', 'ec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', 'b073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","sv":1,"table":"t1"}', 'b0a51f595f75a622b4afa82cb66d720d07669684b650385b07c783db6a31f3a6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', 'fae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'target', '{"item":"pi_BX9VKB3SR90F6SXQ","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '7895b0c38c67a8600c5fa69dc22fec73650c7b771224b9452d6d43cd843e130b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.570Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '74ef8ec733d9f6f88d9a62d8e633c56905dc377e9aee89e89ae084058f93699f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '16b28da809f2b5d615f099628f7df9f741e271d02f1f1d3f8c73e418941ef1a1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f1', '"half of lunch"', 'c41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f2', '"r_BP3QNHHNAVT3Y4NQDXHEM89BV2"', '67f49b939fc0aaeeffa3ef151708dd317ff4332aa9d44a596de894372d5fd492', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_W32Q000R051HZZQDG07PHZ0AMT","table":"t4"}', '17e7990fdd2cdb41fd91b2d6b8fd84ce1c94bf0e73ac019f1b5575013f73fe33', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request_key', '{"key":"1c61d07d38abd20dc6285c4b047eed4c9cae48891ec9155a0374bb6d44832d3d"}', '9f26705268370a04dd64dac99cb2fbc03a40a5c90acd40fd7199b829f15df2ae', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2","note":"half of lunch"},"table":"household.refunds"}', 'e4c054d64480ce9495cdeb5397020a2c4cea44c40d38658ed87107c1eae57b23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_BA4AND68WJ960SSE"}', 'e4ad5bd7459bcd3569a8bb51603ced4cb7bb0757851383937ea75246e604097b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2"}', '7c3ade3d89d8559e29d08b5b86a579b88f4bb7c794047372932774c532b24641', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_W32Q000R051HZZQDG07PHZ0AMT","sv":1,"table":"t4"}', '3baeadbcaff780ab01fabf75ee02a0ff5c1f4529b55fae55890d6908bd005159', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.580Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '915505d482eb850dafd0c3ad5e39f32438010439f2e00b6668151401c6115d15', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f1', '"food"', '90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f2', '"5000"', '804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T","intent":"update","table":"t2"}', 'af2b4e443b342b9a316479360b10e20432161ffe117b765e0fcb813dbeebc3f0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request_key', '{"key":"4a0f99a8f604da76ba809b734c190df39656ec53af01f9fa1e366f38f7f98ec4"}', '08be610f5ea24e72c47625e13785520f41e45daf98d45802dbac767ffa17a0ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', 'e8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_26CNGN7Q2QGBPBE1"}', '62e6fe82d9654d1e5be587d1c76ac9c812d5d856782446497a06105f82ae43a6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T","intent":"update","op_index":0,"sv":1,"table":"t2"}', 'f552f075559b35f3a9e2dc607595bb799a506ded62a285be9c7e3d655b849ecd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'valid_sources', '[53]', '17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.592Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'cc9616b4a526a8929ddee49748279c3c7ae783dd68d57cf237bdfe25b88246a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/set/f2', '"4000"', '91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', '52c0a1bef382a6f68470ac145118877d3c9a2c3918c52466e39d14e1a5d563f3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request_key', '{"key":"92a91d7fb370d363ed60a7d94d14b60b0c6e9d4f5fa939292fe1036457b69adb"}', '1bc4f8e6504f8e15a63e3f19a1d3b28b1c060412c30bf11db04baf63bbbb1d35', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_N5F492ZWVF98QPRJ"}', 'a21f887c42acbc8ec6de30d7e1222d11abc36339eb68702dfa3f3ca2b9ed134b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', 'b903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'target', '{"cause":"request","entity":"e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T","intent":"update","op_index":0,"sv":1,"table":"t2"}', '34a0284862848c2980b0b2af193e49364e3799d9a92acb70758caca13542e7a1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'valid_sources', '[56]', '0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.603Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '4ee7fb5be296a17660b636bdc6a3bc0e5462a8503bc7d9f866c3146a5abca46c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/set/f2', '"4500"', 'bf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '84999cc46e96ddf0c37990ef7b80bd8f8f9f382fe590156b028f926ceeb25e7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request_key', '{"key":"621c669e6f27451606ae95bda1dbfca5d2b94d135ef0d142b9de01970093337a"}', 'a9332d784cf79902e65431d07f02cbb35994b0af27b2df98eb7e1d4607f1b2b1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', 'c5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_91C03SKYNXXMFY9M"}', '4583d453253a3905b005d2863d01e041a6cd8d532c83194291b36c55ed396051', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', 'f288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', 'ef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', 'ee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', 'e6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'target', '{"cause":"request","entity":"e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T","intent":"update","op_index":0,"sv":1,"table":"t2"}', '34a0284862848c2980b0b2af193e49364e3799d9a92acb70758caca13542e7a1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'valid_sources', '[59]', '8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/set/f3', '"12"', 'f9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', 'e2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', 'f6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', 'f698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'target', '{"entity":"e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T","item":"pi_XRHD9BBB31Z0DWY2","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '9c12e9053ba027683cc0c6653bbf6b729ab1fd646211cac821201a329757e253', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.616Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', '4df6deba9c42e8686c38952811cf5592a327a54880f7f0eac46f4554552e328e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f2', '"k-1"', 'f613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f3', '"10"', '536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_N8VBM84PPDVZ91H6DACXCK2DAZ","table":"t3"}', '80e632c2562b6cc67d00ffa7bfc8d2568f7df746f79bfafa57ba4f7edd7c056a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f2', '"k-2"', '242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f3', '"21"', '6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_5MQYMJFTWYR7KDJ6CW3VPVP26K","table":"t3"}', '23ce89889f1b09583adf9fac44d406060ee5d525aa49f34f5499ba0b92c00415', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', 'e0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_C4EQYQK1BKVSWW6J"}', '608896ccb1b58c590e9cb2a2ed522880d69063753b327f2bedf2409cd72fa5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_4Q2SCSF6EDXN5390"}', 'cda8b020ccd64ff6b7be751c16598aacf161294298d7ec14994ce6ef15d2cf91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', 'f1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', 'c5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_N8VBM84PPDVZ91H6DACXCK2DAZ","sv":1,"table":"t3"}', '9650a7cb75f7156f50fc911832d48b949209d4ab6034484ae04f8bd5f638eb70', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', 'a00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', 'db2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_5MQYMJFTWYR7KDJ6CW3VPVP26K","sv":1,"table":"t3"}', '8471015f74f21e4e3efb8765b9cec81e209151d994fcf77f1f2a1444f0f29d1d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-03T11:24:13.635Z","policy_version":1,"ruleset_version":1,"today":"2026-12-03"}', 'd5f7b6777846338c45d44d77efc124f48a93f1d656a94d7c08b6a6f333c30ca0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/baseline', '{"f3":62}', '850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/noop', '["f1","f2"]', '8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_N8VBM84PPDVZ91H6DACXCK2DAZ","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', 'dc095356b622b5b8515bc11579423b39ec710dbb86ac5d78116d48851129ef1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_1J6SYT4TKNS8KR38"}', '18f00b843681c39ac217d6078d3170ce04ad34d0978fadc0d1ad890951f16b37', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', 'ea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', 'a85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_N8VBM84PPDVZ91H6DACXCK2DAZ","sv":1,"table":"t3"}', '8ce9ca139d818d2ac93582962daf3039c441adf1c933b5787a3c43b59da4d830', NULL, NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_GMRSBB2CTNTJCVS1', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_H3F4JQTRH843NPJJ', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_H3F4JQTRH843NPJJ', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_H3F4JQTRH843NPJJ', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_X7P4GZR9NQS6MMJJ', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_H3F4JQTRH843NPJJ', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_X7P4GZR9NQS6MMJJ', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_GMRSBB2CTNTJCVS1', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_GMRSBB2CTNTJCVS1', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_GMRSBB2CTNTJCVS1', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_H3F4JQTRH843NPJJ', 1, 43);


--
-- Data for Name: events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.events VALUES (1, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.170Z","node_id":"n_CXACMTMFJSJRM4Y4W1BDK12T3Y","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', 'b5af543a036e8b9c84ff9e931e9e48865592780de0e539c817b63629c7acfe79', 'tenant.genesis', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.170Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (2, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.416Z","prev_hash":"b5af543a036e8b9c84ff9e931e9e48865592780de0e539c817b63629c7acfe79","seq":2,"slot":"sl_GT49JXV0E19RJHE6","type":"schema.draft_submitted","v":1}', 'cf9c723823782e384413cd7dee121170e5bf7384ec78f42e68b054c2ce4527bf', 'schema.draft_submitted', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.416Z', 2, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (3, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.416Z","op":2,"prev_hash":"cf9c723823782e384413cd7dee121170e5bf7384ec78f42e68b054c2ce4527bf","seq":3,"slot":"sl_GT49JXV0E19RJHE6","type":"schema.compiled","v":1}', '9bac6f8f116c18f0e102d32243bc6693b4bd4fc3b0cf504ca4024e1268d63dd1', 'schema.compiled', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.416Z', 2, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (4, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.416Z","op":2,"prev_hash":"9bac6f8f116c18f0e102d32243bc6693b4bd4fc3b0cf504ca4024e1268d63dd1","seq":4,"slot":"sl_GT49JXV0E19RJHE6","type":"schema.confirmed","v":1}', 'b197d0496dd89de19496d213db0a29d041dc104987493191ec06de125246871b', 'schema.confirmed', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.416Z', 2, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (5, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.416Z","op":2,"prev_hash":"b197d0496dd89de19496d213db0a29d041dc104987493191ec06de125246871b","seq":5,"slot":"sl_GT49JXV0E19RJHE6","type":"slot.policy_set","v":1}', '62115833577a8e07e215012ae4ca64d8d58cd34dc2d3e7727eebd808a836abf7', 'slot.policy_set', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.416Z', 2, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (6, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.416Z","op":2,"prev_hash":"62115833577a8e07e215012ae4ca64d8d58cd34dc2d3e7727eebd808a836abf7","seq":6,"slot":"sl_GT49JXV0E19RJHE6","type":"schema.switched","v":1}', 'd78892c3cdaeac5d328ff71d9588bd3746bb1331f864babbc16d2a72c422c9e3', 'schema.switched', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.416Z', 2, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (7, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.449Z","prev_hash":"d78892c3cdaeac5d328ff71d9588bd3746bb1331f864babbc16d2a72c422c9e3","seq":7,"type":"principal.registered","v":1}', 'bbbc6441d3876c509a388bc54c3a6941d6040c6db493f40bbd6ddc02f89fbb95', 'principal.registered', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.449Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (8, '{"actor":"u_VAHYNN4DFZFHQBP59WGKJ0A1JX","at":"2026-12-03T11:24:13.453Z","prev_hash":"bbbc6441d3876c509a388bc54c3a6941d6040c6db493f40bbd6ddc02f89fbb95","seq":8,"type":"principal.registered","v":1}', '0690b586ae45bfb0d23472d55bae840d28edcd6b3218068dd4cef38a61d75f23', 'principal.registered', 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '2026-12-03T11:24:13.453Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (9, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.456Z","prev_hash":"0690b586ae45bfb0d23472d55bae840d28edcd6b3218068dd4cef38a61d75f23","seq":9,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '95b780d55432f506317dfdc51475fbc549fb16921086e3a2670c6d01218f3cd8', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.456Z', 9, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (10, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.456Z","op":9,"prev_hash":"95b780d55432f506317dfdc51475fbc549fb16921086e3a2670c6d01218f3cd8","seq":10,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '2784878a380c47a9f4751d305939e218e5aa419af87df4f3e9508e893d73d546', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.456Z', 9, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (11, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.456Z","op":9,"prev_hash":"2784878a380c47a9f4751d305939e218e5aa419af87df4f3e9508e893d73d546","seq":11,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '01050f873f7f495aa64bfa52ca9a47ec3583c5916d0b31b738741afa6ce96eae', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.456Z', 9, 'sl_GT49JXV0E19RJHE6', 't1', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', NULL);
INSERT INTO public.events VALUES (12, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.456Z","op":9,"prev_hash":"01050f873f7f495aa64bfa52ca9a47ec3583c5916d0b31b738741afa6ce96eae","seq":12,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', '493490a6a43eef4b5325df3832133ea14540f3dc938dd077026603a010eee8a5', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.456Z', 9, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (13, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.482Z","prev_hash":"493490a6a43eef4b5325df3832133ea14540f3dc938dd077026603a010eee8a5","seq":13,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', 'f84790a09fe252603125844815227118cead500f4a5b3f86fbe7c972ce5a2f4e', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.482Z', 13, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (14, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.482Z","op":13,"prev_hash":"f84790a09fe252603125844815227118cead500f4a5b3f86fbe7c972ce5a2f4e","seq":14,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '528ca88b783b24deab96418b51e7c6e2b06e6084dbeafa36281e5c32bc017b6c', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.482Z', 13, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (15, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.482Z","op":13,"prev_hash":"528ca88b783b24deab96418b51e7c6e2b06e6084dbeafa36281e5c32bc017b6c","seq":15,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', 'f911aa2e4e3714abba654f013329679cd3b81edc69f7e9b66afb8caff924463b', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.482Z', 13, 'sl_GT49JXV0E19RJHE6', 't1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', NULL);
INSERT INTO public.events VALUES (16, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.482Z","op":13,"prev_hash":"f911aa2e4e3714abba654f013329679cd3b81edc69f7e9b66afb8caff924463b","seq":16,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', '5e3aac02aa5149584535cfa839998f890ea73098b9f530d4518902d4302b9ce8', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.482Z', 13, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (17, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.492Z","prev_hash":"5e3aac02aa5149584535cfa839998f890ea73098b9f530d4518902d4302b9ce8","seq":17,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '369cf1e22eda01f35d4851acace5c8d091b0bb14d20536ba1d1af86d9b6ef2dc', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.492Z', 17, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (18, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.492Z","op":17,"prev_hash":"369cf1e22eda01f35d4851acace5c8d091b0bb14d20536ba1d1af86d9b6ef2dc","seq":18,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', 'b242eb1a6d35ee4e6cddd82701ff21778dbd8f98010403ea7a65e8e058375e69', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.492Z', 17, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (19, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.492Z","op":17,"prev_hash":"b242eb1a6d35ee4e6cddd82701ff21778dbd8f98010403ea7a65e8e058375e69","seq":19,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '6bea5ff81c3523d54ffe49f2d830880719c74d9e260e0cae0763cd56e7eb9d56', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.492Z', 17, 'sl_GT49JXV0E19RJHE6', 't1', 'r_27R95D9AB5SHN4FK734GW8S9FG', NULL);
INSERT INTO public.events VALUES (20, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.492Z","op":17,"prev_hash":"6bea5ff81c3523d54ffe49f2d830880719c74d9e260e0cae0763cd56e7eb9d56","seq":20,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', 'fc6f070d7f8a3165faa3c5691c12d355ebf3fd62966c9e57cc9517f5f480ed42', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.492Z', 17, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (21, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.502Z","prev_hash":"fc6f070d7f8a3165faa3c5691c12d355ebf3fd62966c9e57cc9517f5f480ed42","seq":21,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '283b9152bed4313fc830282b79a51a51a4802cda534c0e7bc800bc84820d04db', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.502Z', 21, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (22, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.502Z","op":21,"prev_hash":"283b9152bed4313fc830282b79a51a51a4802cda534c0e7bc800bc84820d04db","seq":22,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', 'e155f08ea4b09a9214207179028cedcb2b11e7ca29b4f298eb28020395e89760', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.502Z', 21, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (23, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.502Z","op":21,"prev_hash":"e155f08ea4b09a9214207179028cedcb2b11e7ca29b4f298eb28020395e89760","seq":23,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '813d38738d95f47727e2cec44662995c4da76011e2d0c3b1a31b599c5f28351e', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.502Z', 21, 'sl_GT49JXV0E19RJHE6', 't1', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', NULL);
INSERT INTO public.events VALUES (24, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.502Z","op":21,"prev_hash":"813d38738d95f47727e2cec44662995c4da76011e2d0c3b1a31b599c5f28351e","seq":24,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', 'cd55e7094e63b72da461b064ef397ae9296648778cda230ef2aea423d477008e', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.502Z', 21, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (25, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.514Z","prev_hash":"cd55e7094e63b72da461b064ef397ae9296648778cda230ef2aea423d477008e","seq":25,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '453927fc51a31b99619ecd07b0fecdc25de5524b69ba165664931fd9e7a39e98', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.514Z', 25, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (26, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.514Z","op":25,"prev_hash":"453927fc51a31b99619ecd07b0fecdc25de5524b69ba165664931fd9e7a39e98","seq":26,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '7378d61f2a5aa7e8504ccfa8d34f484b6cd125214df28045413324fcb8d25c50', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.514Z', 25, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (27, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.514Z","op":25,"prev_hash":"7378d61f2a5aa7e8504ccfa8d34f484b6cd125214df28045413324fcb8d25c50","seq":27,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', 'd0705b228f3709a3887bc9d0c7ae8d503cb268bccf849eebb96db777c10c2ce6', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.514Z', 25, 'sl_GT49JXV0E19RJHE6', 't1', 'r_27R95D9AB5SHN4FK734GW8S9FG', NULL);
INSERT INTO public.events VALUES (28, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.514Z","op":25,"prev_hash":"d0705b228f3709a3887bc9d0c7ae8d503cb268bccf849eebb96db777c10c2ce6","seq":28,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', '2eafe2ab997634aee5046f7128c88ce797bb9015459524d76563a794ea36950a', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.514Z', 25, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (29, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.524Z","prev_hash":"2eafe2ab997634aee5046f7128c88ce797bb9015459524d76563a794ea36950a","seq":29,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '56e26cc76925f52bfca60336eb6f0ed02294383b839b281fa2f3bb7112486267', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.524Z', 29, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (30, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.524Z","op":29,"prev_hash":"56e26cc76925f52bfca60336eb6f0ed02294383b839b281fa2f3bb7112486267","seq":30,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '3e1cc66465d365f62c63ea1c8b0ec79ef4509d20417304c951ff0a5b5e8fcb0d', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.524Z', 29, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (31, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.524Z","op":29,"prev_hash":"3e1cc66465d365f62c63ea1c8b0ec79ef4509d20417304c951ff0a5b5e8fcb0d","seq":31,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '374171ccaaf6931249c181fdf184f60b1e16d7a20d790492eca20c12131f44a2', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.524Z', 29, 'sl_GT49JXV0E19RJHE6', 't1', 'r_EYMQCAPBF7B8RSDR033JSN5YC8', NULL);
INSERT INTO public.events VALUES (32, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.524Z","op":29,"prev_hash":"374171ccaaf6931249c181fdf184f60b1e16d7a20d790492eca20c12131f44a2","seq":32,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', 'bc48051a846585d091e7a772e941172348e7d71f0bb5a4f00db64695cca8fd1b', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.524Z', 29, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (33, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.532Z","prev_hash":"bc48051a846585d091e7a772e941172348e7d71f0bb5a4f00db64695cca8fd1b","seq":33,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', 'ea13792e8e695140ef0e3a1ad1cf21ffc62fa7db30af3be318cce75464fac0aa', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.532Z', 33, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (34, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.532Z","op":33,"prev_hash":"ea13792e8e695140ef0e3a1ad1cf21ffc62fa7db30af3be318cce75464fac0aa","seq":34,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '88e035ecf5250c161ed17c1b40ab794ba1fc90c37fdba729c5475dc865445092', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.532Z', 33, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (35, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.532Z","op":33,"prev_hash":"88e035ecf5250c161ed17c1b40ab794ba1fc90c37fdba729c5475dc865445092","seq":35,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', 'f579d9c070c8a590202f9c1f13142b469e387ad5dd84a6e47274b0815bdd536b', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.532Z', 33, 'sl_GT49JXV0E19RJHE6', 't1', 'r_EYMQCAPBF7B8RSDR033JSN5YC8', NULL);
INSERT INTO public.events VALUES (36, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.532Z","op":33,"prev_hash":"f579d9c070c8a590202f9c1f13142b469e387ad5dd84a6e47274b0815bdd536b","seq":36,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', '80b578d4e9f6af090f76167736067df7aa964398a26b805bcbab93cec47250b5', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.532Z', 33, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (37, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.540Z","prev_hash":"80b578d4e9f6af090f76167736067df7aa964398a26b805bcbab93cec47250b5","seq":37,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '716c9db115a7f71df222f192bcc0ac1b9722eb915a7e8bc8ec0b5f76993c056c', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.540Z', 37, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (38, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.540Z","op":37,"prev_hash":"716c9db115a7f71df222f192bcc0ac1b9722eb915a7e8bc8ec0b5f76993c056c","seq":38,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', 'e79f6d9f605ec8dc04c436cdc5753388373f0c9b78206b15e7aa66d0c7398dc6', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.540Z', 37, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (39, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.540Z","op":37,"prev_hash":"e79f6d9f605ec8dc04c436cdc5753388373f0c9b78206b15e7aa66d0c7398dc6","seq":39,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '8c9c29074a73bccbe52b70242de7529265f218271af16857060509119e4f814b', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.540Z', 37, 'sl_GT49JXV0E19RJHE6', 't1', 'r_EYMQCAPBF7B8RSDR033JSN5YC8', NULL);
INSERT INTO public.events VALUES (40, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.540Z","op":37,"prev_hash":"8c9c29074a73bccbe52b70242de7529265f218271af16857060509119e4f814b","seq":40,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', '47dd3d7f1a04add2e48190653b18b6d543394204793c7a551b30799124d2d132', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.540Z', 37, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (41, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.551Z","prev_hash":"47dd3d7f1a04add2e48190653b18b6d543394204793c7a551b30799124d2d132","seq":41,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '3873d95cefbc91a1a2d088d44a5e63b2d126741c62af90e3395873d8824efae0', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.551Z', 41, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (42, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.551Z","op":41,"prev_hash":"3873d95cefbc91a1a2d088d44a5e63b2d126741c62af90e3395873d8824efae0","seq":42,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '8d7850e956afebdcbdf6013e7f11e354f2530ae051454579a73a3444a80c9d23', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.551Z', 41, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (43, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.551Z","op":41,"prev_hash":"8d7850e956afebdcbdf6013e7f11e354f2530ae051454579a73a3444a80c9d23","seq":43,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '1354911c7d34720d05e1fb69d1adb5a8b0ca0e44c9941b76715c3abf3d7173d2', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.551Z', 41, 'sl_GT49JXV0E19RJHE6', 't1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', NULL);
INSERT INTO public.events VALUES (44, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.551Z","op":41,"prev_hash":"1354911c7d34720d05e1fb69d1adb5a8b0ca0e44c9941b76715c3abf3d7173d2","seq":44,"slot":"sl_GT49JXV0E19RJHE6","type":"write.derived","v":1}', '810db9da88a9371db1cc815a29ce02da80e17eede16c5d4fb41e90461f19f057', 'write.derived', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.551Z', 41, 'sl_GT49JXV0E19RJHE6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (45, '{"actor":"ci_X77H8E00S2JYAG25RWBQR0QRK1","at":"2026-12-03T11:24:13.559Z","prev_hash":"810db9da88a9371db1cc815a29ce02da80e17eede16c5d4fb41e90461f19f057","seq":45,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', 'a577c38dc40094fcb30788996d83ac07f9e202f98e0f51346f0edf811a53f602', 'write.head', 'ci_X77H8E00S2JYAG25RWBQR0QRK1', '2026-12-03T11:24:13.559Z', 45, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (46, '{"actor":"ci_X77H8E00S2JYAG25RWBQR0QRK1","at":"2026-12-03T11:24:13.559Z","op":45,"prev_hash":"a577c38dc40094fcb30788996d83ac07f9e202f98e0f51346f0edf811a53f602","seq":46,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '3aff068dfd1220cfd3a8e56db6fcee21453d0f0d86b5a73638183e03a6cc6a24', 'source.recorded', 'ci_X77H8E00S2JYAG25RWBQR0QRK1', '2026-12-03T11:24:13.559Z', 45, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (47, '{"actor":"ci_X77H8E00S2JYAG25RWBQR0QRK1","at":"2026-12-03T11:24:13.559Z","op":45,"prev_hash":"3aff068dfd1220cfd3a8e56db6fcee21453d0f0d86b5a73638183e03a6cc6a24","seq":47,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '1892fef5205fc10b2b5672eef81b9906733e21350e310704d4d332debe1d5188', 'write.base', 'ci_X77H8E00S2JYAG25RWBQR0QRK1', '2026-12-03T11:24:13.559Z', 45, 'sl_GT49JXV0E19RJHE6', 't1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', NULL);
INSERT INTO public.events VALUES (48, '{"actor":"ci_X77H8E00S2JYAG25RWBQR0QRK1","at":"2026-12-03T11:24:13.559Z","op":45,"prev_hash":"1892fef5205fc10b2b5672eef81b9906733e21350e310704d4d332debe1d5188","seq":48,"slot":"sl_GT49JXV0E19RJHE6","type":"item.created","v":1}', 'f820728d68508655a9dbb8e7b3f7a8e4505698a60ebbaf19f93e9a157207ce52', 'item.created', 'ci_X77H8E00S2JYAG25RWBQR0QRK1', '2026-12-03T11:24:13.559Z', 45, 'sl_GT49JXV0E19RJHE6', 't1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 47);
INSERT INTO public.events VALUES (49, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.570Z","prev_hash":"f820728d68508655a9dbb8e7b3f7a8e4505698a60ebbaf19f93e9a157207ce52","seq":49,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', 'a1e1f2f2bc5d47e15d14c3b0c602d09c85e0a0d2537bda67e4ef80dc736eb061', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.570Z', 49, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (50, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.570Z","op":49,"prev_hash":"a1e1f2f2bc5d47e15d14c3b0c602d09c85e0a0d2537bda67e4ef80dc736eb061","seq":50,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '187ad3233e7ad4e21d74a1daa77cf20033a22cd0cbaa0f85950fe7e43d436a4b', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.570Z', 49, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (51, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.570Z","op":49,"prev_hash":"187ad3233e7ad4e21d74a1daa77cf20033a22cd0cbaa0f85950fe7e43d436a4b","seq":51,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '8d96e718c04a91621fd524a3298cdaae85f68ae5206f6ab54aa35a459a1bf6e6', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.570Z', 49, 'sl_GT49JXV0E19RJHE6', 't4', 'r_W32Q000R051HZZQDG07PHZ0AMT', NULL);
INSERT INTO public.events VALUES (52, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.580Z","prev_hash":"8d96e718c04a91621fd524a3298cdaae85f68ae5206f6ab54aa35a459a1bf6e6","seq":52,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '6cffa06e0e78b6e61fb6132661da44553692e1983c3eec3075c99e7b427e3bf3', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.580Z', 52, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (53, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.580Z","op":52,"prev_hash":"6cffa06e0e78b6e61fb6132661da44553692e1983c3eec3075c99e7b427e3bf3","seq":53,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '4e2f95007c1232193cda4a8db6f3f764578aa2629e48230acb9c95f744314839', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.580Z', 52, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (54, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.580Z","op":52,"prev_hash":"4e2f95007c1232193cda4a8db6f3f764578aa2629e48230acb9c95f744314839","seq":54,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '61a9ebf9e59ea1570bc1281a62e88fbc749182fe9d7d11f8bd60c0a2f4d903d4', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.580Z', 52, 'sl_GT49JXV0E19RJHE6', 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', NULL);
INSERT INTO public.events VALUES (55, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.592Z","prev_hash":"61a9ebf9e59ea1570bc1281a62e88fbc749182fe9d7d11f8bd60c0a2f4d903d4","seq":55,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', 'd0f4c60551ddf994a10c3f7df4883ae7f4fe4180de13f22e221fa5c02566e7ff', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.592Z', 55, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (56, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.592Z","op":55,"prev_hash":"d0f4c60551ddf994a10c3f7df4883ae7f4fe4180de13f22e221fa5c02566e7ff","seq":56,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '65bb002db6e19c8c2d3919786e2db22c916b79e859f39656f6c076985626c867', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.592Z', 55, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (57, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.592Z","op":55,"prev_hash":"65bb002db6e19c8c2d3919786e2db22c916b79e859f39656f6c076985626c867","seq":57,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '79a21828475f50110f5528118cc1e8e36b1000b28be16bf4f85137340968a137', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.592Z', 55, 'sl_GT49JXV0E19RJHE6', 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', NULL);
INSERT INTO public.events VALUES (58, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.603Z","prev_hash":"79a21828475f50110f5528118cc1e8e36b1000b28be16bf4f85137340968a137","seq":58,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', 'd5b2f735798f39d16d01a0561bfeaf220940c5c376295fd0f1584049d9dd9e61', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.603Z', 58, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (59, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.603Z","op":58,"prev_hash":"d5b2f735798f39d16d01a0561bfeaf220940c5c376295fd0f1584049d9dd9e61","seq":59,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '4966b1703b916b5a847bf3b37824fcd588f1e625de5f2ff4dd613f635490240d', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.603Z', 58, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (60, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.603Z","op":58,"prev_hash":"4966b1703b916b5a847bf3b37824fcd588f1e625de5f2ff4dd613f635490240d","seq":60,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '16a95d2043cf7bf68bc29c2ce02a581d1dcf3b4392f8f5af6ebd3696dbe38c95', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.603Z', 58, 'sl_GT49JXV0E19RJHE6', 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', NULL);
INSERT INTO public.events VALUES (61, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.603Z","op":58,"prev_hash":"16a95d2043cf7bf68bc29c2ce02a581d1dcf3b4392f8f5af6ebd3696dbe38c95","seq":61,"slot":"sl_GT49JXV0E19RJHE6","type":"item.created","v":1}', '4caf725dbcef4ecd0a7379844357c3362f9bbf7775f60f90f2c5ea410225cc42', 'item.created', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.603Z', 58, 'sl_GT49JXV0E19RJHE6', 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 60);
INSERT INTO public.events VALUES (62, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.616Z","prev_hash":"4caf725dbcef4ecd0a7379844357c3362f9bbf7775f60f90f2c5ea410225cc42","seq":62,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '3c56817e2a457afde2c0bfbd60899822dc39494bcdf2d0a8c2364cb03ef134eb', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.616Z', 62, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (63, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.616Z","op":62,"prev_hash":"3c56817e2a457afde2c0bfbd60899822dc39494bcdf2d0a8c2364cb03ef134eb","seq":63,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '8487fb15e56ade2d3edd4f7f910a3b4ffd84fc600575fcc03fb6ed56ffbce2fc', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.616Z', 62, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (64, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.616Z","op":62,"prev_hash":"8487fb15e56ade2d3edd4f7f910a3b4ffd84fc600575fcc03fb6ed56ffbce2fc","seq":64,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', 'f1f8866d9eecda4c646e34e4dc81a66ded269e1046a7107671d6c5fafba6653f', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.616Z', 62, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (65, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.616Z","op":62,"prev_hash":"f1f8866d9eecda4c646e34e4dc81a66ded269e1046a7107671d6c5fafba6653f","seq":65,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '768342743662f421020d56fb8de6dfd4c01551e5e74a71374bec3cc922011a4d', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.616Z', 62, 'sl_GT49JXV0E19RJHE6', 't3', 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', NULL);
INSERT INTO public.events VALUES (66, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.616Z","op":62,"prev_hash":"768342743662f421020d56fb8de6dfd4c01551e5e74a71374bec3cc922011a4d","seq":66,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', 'e39d61248314b55e238096fd63a2e116b569c9106f39c3d3ac6ccdf1c597f3e9', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.616Z', 62, 'sl_GT49JXV0E19RJHE6', 't3', 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', NULL);
INSERT INTO public.events VALUES (67, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.635Z","prev_hash":"e39d61248314b55e238096fd63a2e116b569c9106f39c3d3ac6ccdf1c597f3e9","seq":67,"slot":"sl_GT49JXV0E19RJHE6","type":"write.head","v":1}', '1a5ac6efcb6003d80f7240263c996a427b8dbd2db30c0903078cf6c309d3ebeb', 'write.head', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.635Z', 67, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (68, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.635Z","op":67,"prev_hash":"1a5ac6efcb6003d80f7240263c996a427b8dbd2db30c0903078cf6c309d3ebeb","seq":68,"slot":"sl_GT49JXV0E19RJHE6","type":"source.recorded","v":1}', '1ad4060698b7693348369597ebad073150eef5801da4710446c25506e3b99969', 'source.recorded', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.635Z', 67, 'sl_GT49JXV0E19RJHE6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (69, '{"actor":"ci_ZGGRA6GJ5SCVFXPYA69X7KASRT","at":"2026-12-03T11:24:13.635Z","op":67,"prev_hash":"1ad4060698b7693348369597ebad073150eef5801da4710446c25506e3b99969","seq":69,"slot":"sl_GT49JXV0E19RJHE6","type":"write.base","v":1}', '69c9c8ff9a6e5f319deca508f59f4ad76dac16cf1bbb83ee9d9ad896c8fe6037', 'write.base', 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '2026-12-03T11:24:13.635Z', 67, 'sl_GT49JXV0E19RJHE6', 't3', 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', NULL);


--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'disputed', 'pi_BX9VKB3SR90F6SXQ', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'awaiting', 'pi_XRHD9BBB31Z0DWY2', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'ver', 21, 0, 'rd_3SAJQ6602BQG6ZQ4');
INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 'ver', 37, 0, 'rd_3SAJQ6602BQG6ZQ4');
INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'ver', 41, 0, 'rd_3SAJQ6602BQG6ZQ4');
INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'ver', 55, 0, 'rd_3MAFEMWBRZZV2ZW3');
INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'ver', 62, 0, 'rd_7PR5PGVNH567QM5H');
INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'ver', 67, 0, 'rd_7PR5PGVNH567QM5H');
INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'r_W32Q000R051HZZQDG07PHZ0AMT', 'ver', 49, 0, 'rd_AC1JKFPG1P5SJCBZ');
INSERT INTO public.last_read VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', '', 'sl_GT49JXV0E19RJHE6', 'sv', 1, 0, 'rd_HE4GK7ZBMFRSNNS9');
INSERT INTO public.last_read VALUES ('ci_X77H8E00S2JYAG25RWBQR0QRK1', '', 'sl_GT49JXV0E19RJHE6', 'sv', 1, 0, 'rd_FGG60T27XKWM8X3P');
INSERT INTO public.last_read VALUES ('ci_X77H8E00S2JYAG25RWBQR0QRK1', '', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'ver', 21, 0, 'rd_FGG60T27XKWM8X3P');
INSERT INTO public.last_read VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'ver', 21, 0, 'rd_33NWT36BGHF4BSA4');
INSERT INTO public.last_read VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '', 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 'ver', 37, 0, 'rd_33NWT36BGHF4BSA4');
INSERT INTO public.last_read VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'ver', 41, 0, 'rd_33NWT36BGHF4BSA4');
INSERT INTO public.last_read VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '', 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'ver', 62, 0, 'rd_Z9VT95NWT7B9T0J7');
INSERT INTO public.last_read VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '', 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'ver', 67, 0, 'rd_Z9VT95NWT7B9T0J7');
INSERT INTO public.last_read VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '', 'sl_GT49JXV0E19RJHE6', 'sv', 1, 0, 'rd_1Q46Q8B7KBFME552');
INSERT INTO public.last_read VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', '', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'ver', 55, 0, 'rd_1Q46Q8B7KBFME552');


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '5');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_JXA0M8N72X8W3GFYFF4Q3CP5XZ');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_H3F4JQTRH843NPJJ', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_X7P4GZR9NQS6MMJJ', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_GMRSBB2CTNTJCVS1', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_BX9VKB3SR90F6SXQ', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_BX9VKB3SR90F6SXQ', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_BX9VKB3SR90F6SXQ', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_BX9VKB3SR90F6SXQ', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_XRHD9BBB31Z0DWY2', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_XRHD9BBB31Z0DWY2', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_XRHD9BBB31Z0DWY2', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_XRHD9BBB31Z0DWY2', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_XRHD9BBB31Z0DWY2', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_XRHD9BBB31Z0DWY2', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_BX9VKB3SR90F6SXQ', 'conflict', 'sl_GT49JXV0E19RJHE6', 't1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'open', NULL, 45);
INSERT INTO public.pending_items VALUES ('pi_XRHD9BBB31Z0DWY2', 'awaiting_confirmation', 'sl_GT49JXV0E19RJHE6', 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'open', NULL, 58);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_W32Q000R051HZZQDG07PHZ0AMT', 't1', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_VAHYNN4DFZFHQBP59WGKJ0A1JX', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_X77H8E00S2JYAG25RWBQR0QRK1', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_3SAJQ6602BQG6ZQ4', 1, 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', NULL, '2026-12-03T11:24:13.644Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_3MAFEMWBRZZV2ZW3', 2, 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', NULL, '2026-12-03T11:24:13.652Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-03"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_7PR5PGVNH567QM5H', 3, 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', NULL, '2026-12-03T11:24:13.657Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_AC1JKFPG1P5SJCBZ', 4, 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', NULL, '2026-12-03T11:24:13.663Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_HE4GK7ZBMFRSNNS9', 5, 'ci_ZGGRA6GJ5SCVFXPYA69X7KASRT', NULL, '2026-12-03T11:24:13.668Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_FGG60T27XKWM8X3P', 6, 'ci_X77H8E00S2JYAG25RWBQR0QRK1', NULL, '2026-12-03T11:24:13.673Z', 67, 'history', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_BP3QNHHNAVT3Y4NQDXHEM89BV2"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_33NWT36BGHF4BSA4', 7, 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', NULL, '2026-12-03T11:24:13.680Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_Z9VT95NWT7B9T0J7', 8, 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', NULL, '2026-12-03T11:24:13.684Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_RPEGA5WF1V4MPGFH', 9, 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', NULL, '2026-12-03T11:24:13.688Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_1Q46Q8B7KBFME552', 10, 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', NULL, '2026-12-03T11:24:13.692Z', 67, 'query', false, false, 'sl_GT49JXV0E19RJHE6', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_9Y59674P5GAHYCZN', 11, 'u_VAHYNN4DFZFHQBP59WGKJ0A1JX', NULL, '2026-12-03T11:24:13.695Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_3SAJQ6602BQG6ZQ4', 0, 't1', 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_3SAJQ6602BQG6ZQ4', 1, 't1', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_3SAJQ6602BQG6ZQ4', 2, 't1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_3MAFEMWBRZZV2ZW3', 0, 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_7PR5PGVNH567QM5H', 0, 't3', 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_7PR5PGVNH567QM5H', 1, 't3', 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_AC1JKFPG1P5SJCBZ', 0, 't4', 'r_W32Q000R051HZZQDG07PHZ0AMT', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HE4GK7ZBMFRSNNS9', 0, 't5', 'p_H3F4JQTRH843NPJJ', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HE4GK7ZBMFRSNNS9', 1, 't5', 'p_GMRSBB2CTNTJCVS1', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_FGG60T27XKWM8X3P', 0, 't1', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_33NWT36BGHF4BSA4', 0, 't1', 'r_EYMQCAPBF7B8RSDR033JSN5YC8', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_33NWT36BGHF4BSA4', 1, 't1', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_33NWT36BGHF4BSA4', 2, 't1', 'r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Z9VT95NWT7B9T0J7', 0, 't3', 'r_N8VBM84PPDVZ91H6DACXCK2DAZ', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_Z9VT95NWT7B9T0J7', 1, 't3', 'r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_RPEGA5WF1V4MPGFH', 0, 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_1Q46Q8B7KBFME552', 0, 't2', 'e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('5c5d093da8496658b032bb86bd173b00a001cd0e0f11dfc14e576ede6d3945ea', 2, '2026-12-03T11:24:13.416Z', NULL);
INSERT INTO public.request_keys VALUES ('891780a2d5c592652bfc055c6fd489043540e7ed9f681a61201f9cc77e7359f6', 9, '2026-12-03T11:24:13.456Z', NULL);
INSERT INTO public.request_keys VALUES ('fcbe22ef3405fa489821f9241263a8959cb3cbbc511693d5c52370df429e3feb', 13, '2026-12-03T11:24:13.482Z', NULL);
INSERT INTO public.request_keys VALUES ('2ce6c2b9faeac6a4390d20f63f88b4b201952ec7f1507bc40410fa2ff6fcf923', 17, '2026-12-03T11:24:13.492Z', NULL);
INSERT INTO public.request_keys VALUES ('676108482b2ea35d40425fad686954f614350413acdef13a8e72bb511153a2a8', 21, '2026-12-03T11:24:13.502Z', NULL);
INSERT INTO public.request_keys VALUES ('2e3b1d961260cad9822c36deef6335e6c9bf6169f42eb2a36876f99cbe727435', 25, '2026-12-03T11:24:13.514Z', NULL);
INSERT INTO public.request_keys VALUES ('0388e8f392d2ecda1d7299cb1ebbdd37a11059230077f96c487d70a0c764ad92', 29, '2026-12-03T11:24:13.524Z', NULL);
INSERT INTO public.request_keys VALUES ('1ba5a3e3f8633e455442a8152a3d6e72a696d56232c15d6d4c3c0be4772c3d57', 33, '2026-12-03T11:24:13.532Z', NULL);
INSERT INTO public.request_keys VALUES ('27a41e68d54cdbd7cf14a8dc30855589b720c3d5f0f618c09b3d10274241cb33', 37, '2026-12-03T11:24:13.540Z', NULL);
INSERT INTO public.request_keys VALUES ('900dda3313e357076338ab716712ac060099c54a204d09013ab9afa175da8f39', 41, '2026-12-03T11:24:13.551Z', NULL);
INSERT INTO public.request_keys VALUES ('84ca7731cd9b4d7f77f139d1bcd34af92f2c5246425c98b50ed8ee395fb4cbb7', 45, '2026-12-03T11:24:13.559Z', NULL);
INSERT INTO public.request_keys VALUES ('1c61d07d38abd20dc6285c4b047eed4c9cae48891ec9155a0374bb6d44832d3d', 49, '2026-12-03T11:24:13.570Z', NULL);
INSERT INTO public.request_keys VALUES ('4a0f99a8f604da76ba809b734c190df39656ec53af01f9fa1e366f38f7f98ec4', 52, '2026-12-03T11:24:13.580Z', NULL);
INSERT INTO public.request_keys VALUES ('92a91d7fb370d363ed60a7d94d14b60b0c6e9d4f5fa939292fe1036457b69adb', 55, '2026-12-03T11:24:13.592Z', NULL);
INSERT INTO public.request_keys VALUES ('621c669e6f27451606ae95bda1dbfca5d2b94d135ef0d142b9de01970093337a', 58, '2026-12-03T11:24:13.603Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_27R95D9AB5SHN4FK734GW8S9FG', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_EYMQCAPBF7B8RSDR033JSN5YC8', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_W32Q000R051HZZQDG07PHZ0AMT', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_N8VBM84PPDVZ91H6DACXCK2DAZ', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_GT49JXV0E19RJHE6', 1, 3, 'd_AKJW5P5JDC31JN9S', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_GT49JXV0E19RJHE6', 'household', 'Asia/Shanghai', 1, 5, 1);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_BHVH66J2ZTN4GMF5', 'user_message', 'user_stated', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (14, 's_G0QFDBPR24J3B90M', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (18, 's_HZKDDT82KNBPQV8S', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (22, 's_GF6PMWMMWX1M83VA', 'user_message', 'user_stated', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (26, 's_88VXK6X7ZMCSXXN2', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (30, 's_ZZES38H0TTVXVPG9', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (34, 's_7CPYQ0BV0KTQVEQP', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (38, 's_DQEQSMR0KARVRVA6', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (42, 's_KYMK8DXEEHVVTCHJ', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (46, 's_VZVPGZ0GEAFD9NZE', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (50, 's_BA4AND68WJ960SSE', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (53, 's_26CNGN7Q2QGBPBE1', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (56, 's_N5F492ZWVF98QPRJ', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (59, 's_91C03SKYNXXMFY9M', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (63, 's_C4EQYQK1BKVSWW6J', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (64, 's_4Q2SCSF6EDXN5390', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');
INSERT INTO public.sources VALUES (68, 's_1J6SYT4TKNS8KR38', 'api_call', 'agent_inferred', 'sl_GT49JXV0E19RJHE6', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_BP3QNHHNAVT3Y4NQDXHEM89BV2', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_27R95D9AB5SHN4FK734GW8S9FG', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_EYMQCAPBF7B8RSDR033JSN5YC8', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_27R95D9AB5SHN4FK734GW8S9FG', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_27R95D9AB5SHN4FK734GW8S9FG', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_27R95D9AB5SHN4FK734GW8S9FG', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_BP3QNHHNAVT3Y4NQDXHEM89BV2', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_27R95D9AB5SHN4FK734GW8S9FG', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYMQCAPBF7B8RSDR033JSN5YC8', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYMQCAPBF7B8RSDR033JSN5YC8', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYMQCAPBF7B8RSDR033JSN5YC8', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYMQCAPBF7B8RSDR033JSN5YC8', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_EYMQCAPBF7B8RSDR033JSN5YC8', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_R8K3XXYFH9N0K3ZSVVDFPXNWJ4', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_0YE1QPJFJY4T9Q2Z0ARBR5YJ6T', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_5MQYMJFTWYR7KDJ6CW3VPVP26K', false, 'app', 'k-2', 21);
INSERT INTO public.t_t3_v1 VALUES ('r_N8VBM84PPDVZ91H6DACXCK2DAZ', false, 'app', 'k-1', 12);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_5MQYMJFTWYR7KDJ6CW3VPVP26K', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_N8VBM84PPDVZ91H6DACXCK2DAZ', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_W32Q000R051HZZQDG07PHZ0AMT', false, 'half of lunch', 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2');


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_W32Q000R051HZZQDG07PHZ0AMT', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_W32Q000R051HZZQDG07PHZ0AMT', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_BP3QNHHNAVT3Y4NQDXHEM89BV2');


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

\unrestrict caAufw02ecvUJt24FzRFciA7eaVHq0odenRN8Lnw36r04d7HR8PKGhaYmqIcLZb

