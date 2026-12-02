--
-- PostgreSQL database dump
--

\restrict ltTGasSmjv2Bmgfxm4RucvxxckPU7ce1bYLdZaQT3hBZ0TPWZVXyU0zH6ZiphAm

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

INSERT INTO public.base_sources VALUES (11, 'r_X81619PS6T28YCJQ1BAHG5351H', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_X81619PS6T28YCJQ1BAHG5351H', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_X81619PS6T28YCJQ1BAHG5351H', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_X81619PS6T28YCJQ1BAHG5351H', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_0N3239J26NDMER62NSREP1MGHJ', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_0N3239J26NDMER62NSREP1MGHJ', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_0N3239J26NDMER62NSREP1MGHJ', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_0N3239J26NDMER62NSREP1MGHJ', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_0N3239J26NDMER62NSREP1MGHJ', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_MTGVR03DMEK9HEQ711RJ5ESFDS', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_MTGVR03DMEK9HEQ711RJ5ESFDS', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_X2YX9G55WK6H30907NHWXVB14R', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_X2YX9G55WK6H30907NHWXVB14R', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_X2YX9G55WK6H30907NHWXVB14R', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_ZCX7BS401WVFVW3AZP07QAY8VP', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_ZCX7BS401WVFVW3AZP07QAY8VP', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_ZCX7BS401WVFVW3AZP07QAY8VP', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_X2YX9G55WK6H30907NHWXVB14R', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_436923WHRMM8ZD1V', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_436923WHRMM8ZD1V', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_436923WHRMM8ZD1V', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_436923WHRMM8ZD1V', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_436923WHRMM8ZD1V', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.content VALUES (1, 'system', '{"kind":"system","principal":"system"}', 'a2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'tenant', '{"event_format":1,"storage_format":5,"tenant_id":"tn_TQDKM7W5X42G1TBH1KXB1RXKF8"}', '820c8643f6e8f0da31ba0a8108f752570df4d0d03b868ffd64d4e0ed67093287', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'user', '{"kind":"user","principal":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA"}', 'a0957a52dd844e6a9d950f6a8273c727ac0cc33a0dbd766d52a92958913660ce', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'ctx', '{"now":"2026-12-02T14:04:53.782Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '70419671759bfae415a109208964aae4e26a9922a4a4e70ffaa2a771d80845c8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'request_key', '{"key":"ba31599ea2896504959189c68714e5cc41e649c4f4232abfb85520465850094b"}', 'fee39f368652671e8def265323c2cf2df8e143c828815943ec7da1bb1fcb50ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_VECC4HWD9JAWGBFN"}', 'd31df02c2d98605e459387e2bef3b408046c8b4f72865e544525b7e3626882ac', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_436923WHRMM8ZD1V","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', '8564e46ae265960320f476b78f1e9bd026798ff0178c0be5229d9f28952caea3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'target', '{"draft_id":"d_VECC4HWD9JAWGBFN","outcome":"applied","target_version":1}', 'ec2a06e2d7819561c914f508dfc3ffd7d57b97b4bab2ba08224f392bd1abe0da', NULL, NULL, NULL);
INSERT INTO public.content VALUES (4, 'target', '{"by":"auto","draft_id":"d_VECC4HWD9JAWGBFN","target_version":1}', '7f8b7342bbcc238cb65d7ef0088de069a929ca98e2068a6cc381a6132c81ed2e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL);
INSERT INTO public.content VALUES (6, 'target', '{"draft_id":"d_VECC4HWD9JAWGBFN","rebuilt_tables":[],"to_version":1}', 'ab36281d26d5e7700dbf5357c5b6a39f51b98c222a72f2abc36f245286235ebd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'ctx', '{"now":"2026-12-02T14:04:53.796Z","ruleset_version":1}', 'de3d4cd28ba69f6cddba76e6d8b73b3912fcc22d29060008370b7a1392863096', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'name', '{"name":"sample agent"}', '0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '80f39bc67e781c5492e5b20a55b120c5f048511b707f5f050fadae96f866ddd6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'ctx', '{"now":"2026-12-02T14:04:53.798Z","ruleset_version":1}', '632ac1a34cbf3eeb1f4ccbe62af078e5d91e9782c92933e7b2518d24353b18e6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'name', '{"name":"another agent"}', '95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '174b714c993efb2b4d9bf9adca447f7c687a8b950f54b4ce0c8c7ea1eb280c3a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.800Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', 'eeeb6ff86fedf37b624376591084e8dc36f1b902437453b4e8967fc3fe0024b1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f2', '"45"', '2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f3', '"lunch"', '861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_X81619PS6T28YCJQ1BAHG5351H","table":"t1"}', '1155dab29cd452b45ce0ea97cb5df30f1dc76335bb18cc0c62c97a32fb97dce7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request_key', '{"key":"055d0a574fd43c9cf3b267ea2f95ae8bd63c081151ee88b64d03c09ead31a2ef"}', '64501b3c9629dd1903e8504d1a1d14dd4eeecd296edeb0f3e629b5b50a9f7f5f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_00AX3SH5JVCGQNFV"}', '9a95e4a3d77a33afcff05b5841d9d7dbb9ca5b2fb6fa7299a36ee3edab783677', NULL, NULL, NULL);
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
INSERT INTO public.content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_X81619PS6T28YCJQ1BAHG5351H","sv":1,"table":"t1"}', '0238751c54f75677f4cd0f84590b7c767f0e736a516cc9e5c34cf6d89a0df60f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'key', '{"values":["2026-11-02"]}', 'cc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'target', '{"emptied":false,"partition":"p_04HEXRG830PMNMWW","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '9b372c8b3ab2541940202ec352f4fca11b537e1f1e17b3021af23fedcaf61367', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.810Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '7fe44eb118518c5f0e397b029a2686c0d33292a2516b8f13d7113fdf340592dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f2', '"30"', 'f20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f3', '"taxi"', '7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","table":"t1"}', '511d5ceed9ea242c6140189997d82df23a60680f5da899a0b27af48a6cf35429', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request_key', '{"key":"e8dff628271de11383452652835aab71327b3540e53730c20a57f0fac5da65ab"}', '331ff24c5daec3c2f0cd61459f9e740d006b824c5869338f2ae15ee73f742861', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', 'd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_XJGSZE5SP37KMM4B"}', 'ce53953de22195fbb085b99e940dd54c9343de09c1dc8f59798d9ccd91148e78', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', 'ca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","sv":1,"table":"t1"}', '9efd391f7007eb6bad08cabec3f4cb3992dff17818c337e7d0fd078097f9e584', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'target', '{"emptied":false,"partition":"p_04HEXRG830PMNMWW","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'b704994a6e47cfe7ee2f7586b4f3336da398b622726e4f5dc2c1f319925b83e9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.818Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', 'af10285680082990f6a6dccd45c6439eaf6938c5ef38c018b931f07e48c63115', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', 'd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f2', '"18"', '0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f3', '"coffee"', '0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_3R85R6A5CADBWNEGHYV0FJ69Q5","table":"t1"}', '4cc1fc4fd21508f1166a41fb351da12344277d543b22fa6718da976d61e08801', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request_key', '{"key":"5572e9d556bfe0a39cd7f8666264d588ef58acf649bdbda5e90e2df591d9f731"}', '2e1806233d78a42e44e89cf1115a2b4c0ef44d8343a8b25e1fc94fcfdbe2d757', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_NXB31CSR34MBVD7F"}', '26ee93d4bfa68196fe5d0dab5976f5a224d90521d39876e786c0b50328ef89ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_3R85R6A5CADBWNEGHYV0FJ69Q5","sv":1,"table":"t1"}', '950f1906160c2cd99707a6ff2b6511046408180eb53bd70e15a46bb9ffe7bec4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'key', '{"values":["2026-11-03"]}', '197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'target', '{"emptied":false,"partition":"p_DJ6B4SK202Q49RT4","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '08a9c18fd3a3cb4ea7cc9b1d21b65ef8b7da62421b66f3ae35b6645e55bc5a60', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.826Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '270bd7c51611cadc9286e64585537e8632b58da1b3d6f270e16c82ab16ec59e1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/set/f2', '"54"', '6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_X81619PS6T28YCJQ1BAHG5351H","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', 'd1303e747cb0664e757f8b03d0e98f48894ec5feee9c0dadcb9ac337dcf198a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request_key', '{"key":"3824d186f3ee9bad2d92c295439b16bc61d6ae0b85f4ae31997411047ab3eae6"}', 'a1abf52b38e74c31d4cbba92175521c2a06560a40b6d640dcb0aeb087779e1d7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_RPR66XKWEEZNZJ44"}', 'd9f60ac6f43785b1f6d1a2c66eed1cd82bc29019f3fb73999a10e1ae7c8f8e0e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_X81619PS6T28YCJQ1BAHG5351H","sv":1,"table":"t1"}', 'a9705bfb46e1381a8cfbc82a3eae2068ad2faa95f91c39f877aa5127d3f866c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'target', '{"emptied":false,"partition":"p_04HEXRG830PMNMWW","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '90fc8ba774564634d6f3ad90da55c05cd3956030fe9b6fc1952a465709b7ad4e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.834Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '1768c212f9932f5d48b7cbaea7bfc6c41734bca235d4ef56d032a64e76ed6a9f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_3R85R6A5CADBWNEGHYV0FJ69Q5","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '53dd1e659dcbc0089ef79ce638a0bf27028d2a13308ac813da66d8669605b02a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request_key', '{"key":"fe0e5ba40a0cba7513affbe3f934bdc2c656ef5e9b36f002634d9d173284d85c"}', '766cb4d15bc7fd048022f9db8dd01e7babedd1e4131a178c145f6ace9b14a134', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'request', '{"intent":"revoke","row":"r_3R85R6A5CADBWNEGHYV0FJ69Q5","table":"household.expenses","ver":"v17.0"}', '3d74fd7ea75098d8d669fbcd6e4abdfeac7be9b3dfc5957c4d60e854bccb7c03', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_1TR6HSFGB11H37Y8"}', '6d66861f20ef8d1c3bb404fa6a3d8918809fc5107037152698bfcc9741dfb3ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'op_sources', '[26]', '9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_3R85R6A5CADBWNEGHYV0FJ69Q5","sv":1,"table":"t1"}', '06d75e5ef5f4f8749963030aa03918acfb26cfff1de8b342a8d714b341e46a30', NULL, NULL, NULL);
INSERT INTO public.content VALUES (28, 'target', '{"emptied":true,"partition":"p_DJ6B4SK202Q49RT4","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '72478e555f81fff168938a5219d442ba33bbbd7db5e650cbdd9bf793e63e17b5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.843Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', 'fa7a6539648180e651f80e206806817e16f6b8ed54407ecdb7fbe42a76a8edda', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', 'ba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f2', '"9"', '986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f3', '"snack"', '176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_0N3239J26NDMER62NSREP1MGHJ","table":"t1"}', 'ba4e277b4d1ee3fba669a68e9272e421fa48856f9b961cc442e8e9d17aa1917a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request_key', '{"key":"d9579553a6b8724553b1d5111a1f06b06a03a5619031ded2bb8db9a7dbf8e73e"}', 'e40b359bfc73da62040c9fe79502c5e7dfc8344cc3caaa38c4781131893766ce', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Z6Y4MGQF014XA161"}', '9911c8392a01304ec68a7e999a3a1047e9a79008a1c745bab1f22418b3c05e10', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_0N3239J26NDMER62NSREP1MGHJ","sv":1,"table":"t1"}', '711217bc53de48a41605bf15ead23ff542727a4a9f0e90ba5f89331623e54f73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'key', '{"values":["2026-11-04"]}', '604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'target', '{"emptied":false,"partition":"p_WNY3NNTWA9NFQ7H5","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '67b02879662251c43f6c6f0e6f96b2f5d5bec531ac57ed9f04289ba450b90ba6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.851Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', 'f81a16eb07913ae901cb761cd95c5657f87e6f3e6bb8a3410d54f434900e4a9e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_0N3239J26NDMER62NSREP1MGHJ","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', 'd3cd681d1f7f2a80fd2cc277b38cd8682ee27b7af36082dab67099b4c7b46b56', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request_key', '{"key":"8b97b82790e77cd3768f42723ed13d24dd384ff055aea739aef5a0ac8ec2fbf9"}', 'f3606d7f3c1828ef952f994a48fa4b4fed3cee5b55143c23f05910b34cb87c85', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'request', '{"intent":"revoke","row":"r_0N3239J26NDMER62NSREP1MGHJ","table":"household.expenses","ver":"v29.0"}', 'ff8fcba7691f3cbf8a2fb95f507a1ee38777ba6820247678587fdb1c36542fa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0MZY7VYHGTHPMV3J"}', '5ec770933ec9d0f880756fd1ad5fbbef8aed02cb6d80a111e462f7a2e14b68e1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'op_sources', '[34]', 'cf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_0N3239J26NDMER62NSREP1MGHJ","sv":1,"table":"t1"}', '5346c7fd3f3c1344dd85f69409501612fe69c9f9fdc9e89c22d93b958f9bbbb9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (36, 'target', '{"emptied":true,"partition":"p_WNY3NNTWA9NFQ7H5","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '10f72d07afdcb1eeb75e1a4657ad8b9896e9622d7f03f056b67445d4ab76b166', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.859Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '79310d80c08c41e1bf53bf76d83d58e9aef0a1018215ec3937cacdefdfe2fcd7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_0N3239J26NDMER62NSREP1MGHJ","table":"t1"}', '95096c52704b13feced462610c0b9df6954e95eafeb338c28c85e12466605506', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request_key', '{"key":"b913a6dabd82ee3a15a786ce8ba81ef725746098956e130fea282aaeb0ad8334"}', '46f8678dfb91681ea3e7f45290b08656ff3c760a995e5d63749f123ce6f5a721', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_0N3239J26NDMER62NSREP1MGHJ","table":"household.expenses"}', '9435d2887b6b41be69dda39ec2c194c410e9209e1eb9ed196e80235ef620882b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RPBGDC6GW0CE35M2"}', '235b10b4e31a1fbebc5c44a09b77af58c8740fe997d54aa5ab36ec226b3ee3a1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'op_sources', '[38]', '3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', 'dcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_0N3239J26NDMER62NSREP1MGHJ","sv":1,"table":"t1"}', '5346c7fd3f3c1344dd85f69409501612fe69c9f9fdc9e89c22d93b958f9bbbb9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'target', '{"emptied":false,"partition":"p_WNY3NNTWA9NFQ7H5","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'a9be475742c577771210b73cd8011bb8916ae9ef8d26d0de2d69a18a7e4f04de', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.866Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '77663c16fff82958169f734941563873059ea26046bcbe52f4342aa753e2b6f7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/set/f2', '"32"', 'ca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', 'd9ea42e58cfe24c6de606be0b079135310dafd997ec9610349e65b19ac99bc93', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request_key', '{"key":"23e5e6a00e33fe835e2c08e310c032c6115e110f958dce40056166682ff79496"}', '401335f36413279db50ab7ede5d29ec499d6449d338b88032801a0694000b60b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'request', '{"intent":"update","row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', '7a66c936b293487d5331f2c46a21ce638f791a16816c7859fb91a7d71871a5da', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_6CZJ89083PEREN3F"}', '28b22a4c0eede0f69d5801c42adc55a521c492b72523fa7537523403f58e67f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', 'd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","sv":1,"table":"t1"}', '645a7615fe27386137d52efefca1c29185dcd256ccbad19fd40b6bec3dd09a9f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', 'a21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'target', '{"emptied":false,"partition":"p_04HEXRG830PMNMWW","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'bcfa5160c9fdea917a1c85d0cf5c8375187276edbe20467831672fe45163f8d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.876Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', 'e33947f7aad64f3cae5a8b84fb3f2564513b4c99047cae6194cf84d24fdb7ae2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/set/f2', '"35"', '4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', 'ad2a977fafebcc96ca1000ad639e8122d226bd9b54eb9ba2bfb7756663444728', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request_key', '{"key":"58556c9380e4ac3dfe442e2bdd2141abd29edb6a1cf484e16c8f17961513efe2"}', '9b54d5f46faac36c2cef8562117b1afc32b902b5ed645941d8036bfa3dbea82f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'request', '{"intent":"update","row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', '4deaa41e6b6797585fefb959d4aa0629eb41dbb3682d7faf7d5d0c4323e57fa4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0KKDAC20Z9E2A99E"}', 'e97488cbd938611febf8da74189f835e76bfdf49aed87da9a78cf772bf56b174', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', 'ec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', 'b073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","sv":1,"table":"t1"}', '645a7615fe27386137d52efefca1c29185dcd256ccbad19fd40b6bec3dd09a9f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', 'fae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'target', '{"item":"pi_ECSP60ZYJ5F0WCA1","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', 'bb001b271353bce6db90d53f477700888a92739ccf0c578877a05175167adbe6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.884Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '19cddce322f8d095060ec41c73787185d5b1a7833629f86a40fc45cb5ee5294a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_X81619PS6T28YCJQ1BAHG5351H","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '4c8ba06051b7e56bb123ad61a4c36deb44f4527859600667b82b3e0f40c54aed', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f1', '"half of lunch"', 'c41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f2', '"r_X81619PS6T28YCJQ1BAHG5351H"', 'd70a476786ac132d4c7f924afd642079d1c516dbde0cb2e89bcc52de084df04b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_MTGVR03DMEK9HEQ711RJ5ESFDS","table":"t4"}', 'e5ec3b18fbe8d31eafe83c8a8650b5d1d4090052d2ac7d3a5f11e2259c6f6108', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request_key', '{"key":"331b634a8ddd389eb3765d2f2ce33337a0fbebc28ccdeb79f5b3e29080d94ebf"}', '484f394687aab68facfeb98168d866529a3cfabd2aa3d452d04b627b35a748d5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_X81619PS6T28YCJQ1BAHG5351H","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_X81619PS6T28YCJQ1BAHG5351H","note":"half of lunch"},"table":"household.refunds"}', '34094a574d5fcc60ca090165dcf53f1b7f957c5d98ef80c3dd3e1a11fb05b425', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_F9GPPEPMC78WZZSN"}', 'cd65dc64789b593023e881120b4df1b134779a94c06051658f509a282f7cfa39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_X81619PS6T28YCJQ1BAHG5351H"}', '41f77eb912b50f5db87ad9f09e111ab8b5521b5a30dc9edca1dd1c53197788f2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_MTGVR03DMEK9HEQ711RJ5ESFDS","sv":1,"table":"t4"}', 'e34ccef9f1750ace9613fb73f7490ee4a85249a09081f7c4558d08ac216391dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.891Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', 'e61ced881b3c99e03bdf9b571932be9999384bb3465e3deeaced2bf02373e199', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f1', '"food"', '90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f2', '"5000"', '804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_01VTTV3HAVW0Z5XA9XKCAFYZJN","intent":"update","table":"t2"}', '1787b65508547ad6a70cd2dce46867d40a77268573e3c3f6fb5f7f8f0fbaefe6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request_key', '{"key":"6b50129ff89fb351b6ed7d76a6506eab7ff47dd7ad692107f2b9e0f5ac07a8fe"}', 'b197323c160f8de7e55f338d9fcd42b7b5996f788887f78c7362e69fcdae5e62', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', 'e8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_CVNQJ0B2V280C531"}', '24a69b6167a35677433b6ffad4e67540f6db3bda1ee92863dc3a1bd7ed020b48', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_01VTTV3HAVW0Z5XA9XKCAFYZJN","intent":"update","op_index":0,"sv":1,"table":"t2"}', '1aad7978c34018f72f8d49706459474836120262e98c3eff17efcf94a661315b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'valid_sources', '[53]', '17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.899Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '89635c7c6a26874833888119b78f6cc70d8b0e9d020da38043198a8b00d7dc99', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/set/f2', '"4000"', '91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_01VTTV3HAVW0Z5XA9XKCAFYZJN","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', 'e00c42c6d6fcf2dd71185b2b48c8f6cd42309b95e0c123e88f777331e65ec4f6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request_key', '{"key":"1638f58eb615e187eb9db72f76efc0b5ebaa7a3b6307e56311a4f3c5c9f9b462"}', 'b4fd120fc141d1d0126b7006a17eda604624cda32a0a9dbf594d6f34ec1a49b7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WNTHY0NY93WG2HJH"}', '316fc59a91e3af3aa4fc192d3d8103eff9ca2e8fb4c4e086b6893cfd71c8c551', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', 'b903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'target', '{"cause":"request","entity":"e_01VTTV3HAVW0Z5XA9XKCAFYZJN","intent":"update","op_index":0,"sv":1,"table":"t2"}', '2996125674568147bd57282d23207cb1e664f18b29d6d50169b541d6be5e3864', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'valid_sources', '[56]', '0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.908Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '226740156ff10cf7173c33a53b44b46dcfd216461b1d7ac29c3c4fcd308b85b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/set/f2', '"4500"', 'bf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_01VTTV3HAVW0Z5XA9XKCAFYZJN","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '7c707342e6af41abd494d4d567f2ba099ef9f76ffa68329e3896f728fc59b298', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request_key', '{"key":"f8046d271cbc9013f6d7362d1c54fbc4b00170fa4d91d51d761be7077aab29a1"}', 'ea5c877e922d468c321a5a4faaf5090c7d9c7d08e20987a908f26a537da27dec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', 'c5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_6F2TY8RMV484QG1H"}', 'c9afd90e7d0df43f6ef9599df88c30901befc97c77e2d436fefde10d9a7d70d9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', 'f288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', 'ef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', 'ee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', 'e6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'target', '{"cause":"request","entity":"e_01VTTV3HAVW0Z5XA9XKCAFYZJN","intent":"update","op_index":0,"sv":1,"table":"t2"}', '2996125674568147bd57282d23207cb1e664f18b29d6d50169b541d6be5e3864', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'valid_sources', '[59]', '8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/set/f3', '"12"', 'f9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', 'e2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', 'f6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', 'f698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'target', '{"entity":"e_01VTTV3HAVW0Z5XA9XKCAFYZJN","item":"pi_FEK6BJZA8METBXVB","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', 'ffc30bafcd15386a0d3b61fb387e2c310c1505b1559c2e885b8ba7c1e5f8827c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.919Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', 'cdf6c5f48d89e2767bcf63297bd065c1baa3d0139480e06a6c79073335f26a22', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f2', '"k-1"', 'f613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f3', '"10"', '536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_X2YX9G55WK6H30907NHWXVB14R","table":"t3"}', '9caa56519b266a4c9a0cb002fed8123c1a40a8ff12b9aa65c092f1f8c1c58a5a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f2', '"k-2"', '242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f3', '"21"', '6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_ZCX7BS401WVFVW3AZP07QAY8VP","table":"t3"}', '0f853eb7e6d4a14fe448dd9f014e1dc16f6a70bb098ad56df4c39246910953ec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', 'e0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_PKC16ABCZGM7XB6D"}', 'e1cddfa91bd6184948d7affb00264c7279b07714f7cdeb80f36faeebab30e58b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_B6YN1EGX8156VE5Q"}', 'b9d69c26d96b8c5926dbd540756f3cbfc3b582e8b762faf7c0a3a80e22666090', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', 'f1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', 'c5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_X2YX9G55WK6H30907NHWXVB14R","sv":1,"table":"t3"}', '6121b521adce37d34d2ea2813ebf0782e37e53283539f311ed2763e69713b3c8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', 'a00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', 'db2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_ZCX7BS401WVFVW3AZP07QAY8VP","sv":1,"table":"t3"}', 'd6a2b8734ac91031944cfa4a0bec69299635d36f42a7996d7a0063ad2085f0d2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-02T14:04:53.928Z","policy_version":1,"ruleset_version":1,"today":"2026-12-02"}', '3c34160694cb23799c9557cab37f1223e789e4b2f7a64bd371cba5fd66865a66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/baseline', '{"f3":62}', '850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/noop', '["f1","f2"]', '8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_X2YX9G55WK6H30907NHWXVB14R","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '3054ff8e8a84fc5f6bdb86a991907667a5e9d62139483051f012784791fd1a34', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_JH2ASMBVYVMR1RWA"}', '3e6d8fb38060b9639c3459ee23d2839df2720900f82f83aa3f6cc2b142c8f547', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', 'ea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', 'a85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_X2YX9G55WK6H30907NHWXVB14R","sv":1,"table":"t3"}', 'aa2057f67b667949b7d6a6e0e9745e95230a23fc6e4ed7b4ec92328111645759', NULL, NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_WNY3NNTWA9NFQ7H5', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_04HEXRG830PMNMWW', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_04HEXRG830PMNMWW', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_04HEXRG830PMNMWW', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_DJ6B4SK202Q49RT4', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_04HEXRG830PMNMWW', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_DJ6B4SK202Q49RT4', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_WNY3NNTWA9NFQ7H5', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_WNY3NNTWA9NFQ7H5', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_WNY3NNTWA9NFQ7H5', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_04HEXRG830PMNMWW', 1, 43);


--
-- Data for Name: events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.events VALUES (1, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.604Z","node_id":"n_TPDSZCWZ673YTGA48FSJHBW6C4","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', '351538ea2c1da81496d2ff2bf076395b31bfd2c606f0c504276de0b79e36d675', 'tenant.genesis', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.604Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (2, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.782Z","prev_hash":"351538ea2c1da81496d2ff2bf076395b31bfd2c606f0c504276de0b79e36d675","seq":2,"slot":"sl_436923WHRMM8ZD1V","type":"schema.draft_submitted","v":1}', 'b7cb4ead0f0708247c8534e7fdfb2195c36c41541501807e66de5309cff99209', 'schema.draft_submitted', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.782Z', 2, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (3, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.782Z","op":2,"prev_hash":"b7cb4ead0f0708247c8534e7fdfb2195c36c41541501807e66de5309cff99209","seq":3,"slot":"sl_436923WHRMM8ZD1V","type":"schema.compiled","v":1}', '1ee776ba3643eed3b6607b33dcf9d6ef9347ae031857f868f91d1ec3f6e57cf1', 'schema.compiled', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.782Z', 2, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (4, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.782Z","op":2,"prev_hash":"1ee776ba3643eed3b6607b33dcf9d6ef9347ae031857f868f91d1ec3f6e57cf1","seq":4,"slot":"sl_436923WHRMM8ZD1V","type":"schema.confirmed","v":1}', '0ba7086a978476bfab9ace42bb8e704fdb2978e645d3d5a374ae6c7725c5d4a7', 'schema.confirmed', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.782Z', 2, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (5, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.782Z","op":2,"prev_hash":"0ba7086a978476bfab9ace42bb8e704fdb2978e645d3d5a374ae6c7725c5d4a7","seq":5,"slot":"sl_436923WHRMM8ZD1V","type":"slot.policy_set","v":1}', '4ba0d2863ebf97d16f871a6efafb4800ac872b051ad4e4e1d71912d5b25dc7c7', 'slot.policy_set', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.782Z', 2, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (6, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.782Z","op":2,"prev_hash":"4ba0d2863ebf97d16f871a6efafb4800ac872b051ad4e4e1d71912d5b25dc7c7","seq":6,"slot":"sl_436923WHRMM8ZD1V","type":"schema.switched","v":1}', 'd079419cca9873b15e514c521bb7ea374a0eb7548d6b32c96c770b0d1e6823f7', 'schema.switched', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.782Z', 2, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (7, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.796Z","prev_hash":"d079419cca9873b15e514c521bb7ea374a0eb7548d6b32c96c770b0d1e6823f7","seq":7,"type":"principal.registered","v":1}', '6d49bba8ac0f9e78c5d8df1b8bb4eacc51e202f7fcb04c32982b771dc0f6a904', 'principal.registered', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.796Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (8, '{"actor":"u_9VGVWMCCMWP5ZTBEJNTCQ36VHA","at":"2026-12-02T14:04:53.798Z","prev_hash":"6d49bba8ac0f9e78c5d8df1b8bb4eacc51e202f7fcb04c32982b771dc0f6a904","seq":8,"type":"principal.registered","v":1}', '2eed7308e7078b57b36f4ab199041a4e415b3a04de68560cb8a77694e7934fa7', 'principal.registered', 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '2026-12-02T14:04:53.798Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (9, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.800Z","prev_hash":"2eed7308e7078b57b36f4ab199041a4e415b3a04de68560cb8a77694e7934fa7","seq":9,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', 'dfa60f8ebcc1112f97660d838d4df72fc197cac6a686bbfc61b28a8cc0c2846a', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.800Z', 9, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (10, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.800Z","op":9,"prev_hash":"dfa60f8ebcc1112f97660d838d4df72fc197cac6a686bbfc61b28a8cc0c2846a","seq":10,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', 'a6d929fffc0fdfc89bca1b4a58173f39c77295d7b2e894335580d6e720dee8e1', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.800Z', 9, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (11, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.800Z","op":9,"prev_hash":"a6d929fffc0fdfc89bca1b4a58173f39c77295d7b2e894335580d6e720dee8e1","seq":11,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', 'fc607346e4b173a6530d9b03b51d849031af8dabba86b1896b8e5dc3d2b75282', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.800Z', 9, 'sl_436923WHRMM8ZD1V', 't1', 'r_X81619PS6T28YCJQ1BAHG5351H', NULL);
INSERT INTO public.events VALUES (12, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.800Z","op":9,"prev_hash":"fc607346e4b173a6530d9b03b51d849031af8dabba86b1896b8e5dc3d2b75282","seq":12,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', '0d4100461eefdfcdeb36d71997838d819bb5e7692fe31ae173db4aa1e4d41936', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.800Z', 9, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (13, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.810Z","prev_hash":"0d4100461eefdfcdeb36d71997838d819bb5e7692fe31ae173db4aa1e4d41936","seq":13,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '0c60094e1dc5209e03e9d1e752ef420ef61830ed3fb97d6fabaf3693ab49f2a6', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.810Z', 13, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (14, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.810Z","op":13,"prev_hash":"0c60094e1dc5209e03e9d1e752ef420ef61830ed3fb97d6fabaf3693ab49f2a6","seq":14,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '74ac9107c7bb0f99cbcf90b828c55e0451174506239f2770599e22c984ac804f', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.810Z', 13, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (15, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.810Z","op":13,"prev_hash":"74ac9107c7bb0f99cbcf90b828c55e0451174506239f2770599e22c984ac804f","seq":15,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '579e9ba9a70fb9bbcda3dbb14061e02f1abcbf7cc12b76c5ed9fd77413be9270', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.810Z', 13, 'sl_436923WHRMM8ZD1V', 't1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', NULL);
INSERT INTO public.events VALUES (16, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.810Z","op":13,"prev_hash":"579e9ba9a70fb9bbcda3dbb14061e02f1abcbf7cc12b76c5ed9fd77413be9270","seq":16,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', '1e9531808a74f5803c2d361b1aaaecc65230c44bdc8f5f6cbec19c5f3b710b96', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.810Z', 13, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (17, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.818Z","prev_hash":"1e9531808a74f5803c2d361b1aaaecc65230c44bdc8f5f6cbec19c5f3b710b96","seq":17,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '7171b39ef475d34e4776492bb0f9e8b4b196f206a66224f64c920bd2e0f09cd6', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.818Z', 17, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (18, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.818Z","op":17,"prev_hash":"7171b39ef475d34e4776492bb0f9e8b4b196f206a66224f64c920bd2e0f09cd6","seq":18,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '396d7627b121a33dadfbd2537f55bb89d20ca668a200c6d1e64a9caf52872e46', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.818Z', 17, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (19, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.818Z","op":17,"prev_hash":"396d7627b121a33dadfbd2537f55bb89d20ca668a200c6d1e64a9caf52872e46","seq":19,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', 'be77d7179430177f0052a2bac0c2c50981728dc7cb249c1746761cf04d7ee7ac', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.818Z', 17, 'sl_436923WHRMM8ZD1V', 't1', 'r_3R85R6A5CADBWNEGHYV0FJ69Q5', NULL);
INSERT INTO public.events VALUES (20, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.818Z","op":17,"prev_hash":"be77d7179430177f0052a2bac0c2c50981728dc7cb249c1746761cf04d7ee7ac","seq":20,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', '489011b9656a19263394fe1ae885d3ea5f9dedc4cf969e1f4227ffee6dd1de58', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.818Z', 17, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (21, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.826Z","prev_hash":"489011b9656a19263394fe1ae885d3ea5f9dedc4cf969e1f4227ffee6dd1de58","seq":21,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', 'daf4dfbd6ef91176e7eded68371b2cdf14429ad1bd612e2a0c42635d9e3659c6', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.826Z', 21, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (22, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.826Z","op":21,"prev_hash":"daf4dfbd6ef91176e7eded68371b2cdf14429ad1bd612e2a0c42635d9e3659c6","seq":22,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '8c21957fc18c2fbe6cd8cf5fd7f3ded97443ea57f39d387bf3baacf34a623def', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.826Z', 21, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (23, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.826Z","op":21,"prev_hash":"8c21957fc18c2fbe6cd8cf5fd7f3ded97443ea57f39d387bf3baacf34a623def","seq":23,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '6d23c30a08e41586d1db925be35489a68f36ea0601a318beee560888bf83bca9', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.826Z', 21, 'sl_436923WHRMM8ZD1V', 't1', 'r_X81619PS6T28YCJQ1BAHG5351H', NULL);
INSERT INTO public.events VALUES (24, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.826Z","op":21,"prev_hash":"6d23c30a08e41586d1db925be35489a68f36ea0601a318beee560888bf83bca9","seq":24,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', '166e8e982147dc0c23b435cf821119553f14766b89b905fc7293c266dea5dfba', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.826Z', 21, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (25, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.834Z","prev_hash":"166e8e982147dc0c23b435cf821119553f14766b89b905fc7293c266dea5dfba","seq":25,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', 'd51f4bd940d932a343d92ebe99b996adf4663da11d414ca2387066590d8f8d9b', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.834Z', 25, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (26, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.834Z","op":25,"prev_hash":"d51f4bd940d932a343d92ebe99b996adf4663da11d414ca2387066590d8f8d9b","seq":26,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', 'd5c063bd52b655e6f0733bafab1665ece41486208794dbe82b90207970cd7818', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.834Z', 25, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (27, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.834Z","op":25,"prev_hash":"d5c063bd52b655e6f0733bafab1665ece41486208794dbe82b90207970cd7818","seq":27,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '92af4b805b08786fd5d403ec9255940527e9128a8bed22a56061ae079a2702c6', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.834Z', 25, 'sl_436923WHRMM8ZD1V', 't1', 'r_3R85R6A5CADBWNEGHYV0FJ69Q5', NULL);
INSERT INTO public.events VALUES (28, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.834Z","op":25,"prev_hash":"92af4b805b08786fd5d403ec9255940527e9128a8bed22a56061ae079a2702c6","seq":28,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', 'f07fcf8a084e34e968b038582ca457ae16112048be646d768e0c8f6f6d0e4e13', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.834Z', 25, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (29, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.843Z","prev_hash":"f07fcf8a084e34e968b038582ca457ae16112048be646d768e0c8f6f6d0e4e13","seq":29,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '490e5b2e2dc231468f54d929a80afa07ca91cec2c90ed5239aef469d56ae9482', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.843Z', 29, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (30, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.843Z","op":29,"prev_hash":"490e5b2e2dc231468f54d929a80afa07ca91cec2c90ed5239aef469d56ae9482","seq":30,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '2efa7a8ed862998d3d50e51bb96c04edb2776d09f33f9aee7d7f8f689e746907', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.843Z', 29, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (31, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.843Z","op":29,"prev_hash":"2efa7a8ed862998d3d50e51bb96c04edb2776d09f33f9aee7d7f8f689e746907","seq":31,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '1aba2b9ea741842559aa2bc6831461bcf1175847a876a81411cd2600b4b97f00', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.843Z', 29, 'sl_436923WHRMM8ZD1V', 't1', 'r_0N3239J26NDMER62NSREP1MGHJ', NULL);
INSERT INTO public.events VALUES (32, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.843Z","op":29,"prev_hash":"1aba2b9ea741842559aa2bc6831461bcf1175847a876a81411cd2600b4b97f00","seq":32,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', 'c5213356e0e3c42b7076aa9e10be22616ad41462b01a2f026dbee3f0282bc289', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.843Z', 29, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (33, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.851Z","prev_hash":"c5213356e0e3c42b7076aa9e10be22616ad41462b01a2f026dbee3f0282bc289","seq":33,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', 'c4220a4c53b6eba099e0ab5a30d4912af554e7397fe04f594b567e4ce464a666', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.851Z', 33, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (34, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.851Z","op":33,"prev_hash":"c4220a4c53b6eba099e0ab5a30d4912af554e7397fe04f594b567e4ce464a666","seq":34,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', 'dea7ae40f16a486aa4bf69b4e527cedbec0bdecfc73641148a64b67f14217bab', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.851Z', 33, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (35, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.851Z","op":33,"prev_hash":"dea7ae40f16a486aa4bf69b4e527cedbec0bdecfc73641148a64b67f14217bab","seq":35,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '91eb835a0e11bc4b371bfee663ffd391f77e5052d65efa507f3dee35ec226645', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.851Z', 33, 'sl_436923WHRMM8ZD1V', 't1', 'r_0N3239J26NDMER62NSREP1MGHJ', NULL);
INSERT INTO public.events VALUES (36, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.851Z","op":33,"prev_hash":"91eb835a0e11bc4b371bfee663ffd391f77e5052d65efa507f3dee35ec226645","seq":36,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', 'aaac21aae9af925402231c2db5bb9c88834e7ad15801ad359f1caee2aac93f33', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.851Z', 33, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (37, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.859Z","prev_hash":"aaac21aae9af925402231c2db5bb9c88834e7ad15801ad359f1caee2aac93f33","seq":37,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '05bd7958c93bb50aaeb40be100af3e1eadde3e41c5aac1c6a956b288ae2514b0', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.859Z', 37, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (38, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.859Z","op":37,"prev_hash":"05bd7958c93bb50aaeb40be100af3e1eadde3e41c5aac1c6a956b288ae2514b0","seq":38,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '88985c86e59629cd262192704958f916d90662190d60ebfda521f25924256e5a', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.859Z', 37, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (39, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.859Z","op":37,"prev_hash":"88985c86e59629cd262192704958f916d90662190d60ebfda521f25924256e5a","seq":39,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', 'bfbabdbd96d6f05b77e524af7b62c5cfa5e75b50aa3d06b66dae057903447dc2', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.859Z', 37, 'sl_436923WHRMM8ZD1V', 't1', 'r_0N3239J26NDMER62NSREP1MGHJ', NULL);
INSERT INTO public.events VALUES (40, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.859Z","op":37,"prev_hash":"bfbabdbd96d6f05b77e524af7b62c5cfa5e75b50aa3d06b66dae057903447dc2","seq":40,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', 'bbef9e2edd134680a9626cde6c26c37c835345b2b51d1e8b0ade6f860c22d4fc', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.859Z', 37, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (41, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.866Z","prev_hash":"bbef9e2edd134680a9626cde6c26c37c835345b2b51d1e8b0ade6f860c22d4fc","seq":41,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '9fbaddfb069c7c3014c7f18e6eca0a0dca4f239b8398834ba5a02c641ab24e03', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.866Z', 41, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (42, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.866Z","op":41,"prev_hash":"9fbaddfb069c7c3014c7f18e6eca0a0dca4f239b8398834ba5a02c641ab24e03","seq":42,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '5146f0c0321831c4837d8a73c9662c3ae6bf9c4ebc430953431dbfe9f8a3b4b5', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.866Z', 41, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (43, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.866Z","op":41,"prev_hash":"5146f0c0321831c4837d8a73c9662c3ae6bf9c4ebc430953431dbfe9f8a3b4b5","seq":43,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', 'd29dda0a0fa506d0557f47dc71e63187ba4beeb1fbe29c87fd0d3a6299035993', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.866Z', 41, 'sl_436923WHRMM8ZD1V', 't1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', NULL);
INSERT INTO public.events VALUES (44, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.866Z","op":41,"prev_hash":"d29dda0a0fa506d0557f47dc71e63187ba4beeb1fbe29c87fd0d3a6299035993","seq":44,"slot":"sl_436923WHRMM8ZD1V","type":"write.derived","v":1}', 'da2208367b16f792b15ca80a8d9836b61e460420aa1aa9c11063dab15c516303', 'write.derived', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.866Z', 41, 'sl_436923WHRMM8ZD1V', 't5', NULL, NULL);
INSERT INTO public.events VALUES (45, '{"actor":"ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB","at":"2026-12-02T14:04:53.876Z","prev_hash":"da2208367b16f792b15ca80a8d9836b61e460420aa1aa9c11063dab15c516303","seq":45,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '5df904bc2b75b7285fcd124326a39dba69e67218c7b54aeb9e1b2a4cafdc43fc', 'write.head', 'ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', '2026-12-02T14:04:53.876Z', 45, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (46, '{"actor":"ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB","at":"2026-12-02T14:04:53.876Z","op":45,"prev_hash":"5df904bc2b75b7285fcd124326a39dba69e67218c7b54aeb9e1b2a4cafdc43fc","seq":46,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '3487b38f5ea260a06e5637da6712ed0962484e540e2eee96574ba1a1a556554a', 'source.recorded', 'ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', '2026-12-02T14:04:53.876Z', 45, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (47, '{"actor":"ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB","at":"2026-12-02T14:04:53.876Z","op":45,"prev_hash":"3487b38f5ea260a06e5637da6712ed0962484e540e2eee96574ba1a1a556554a","seq":47,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '8350a5d8d0e4d86caf033c327adaffcb6eaffc8b7aea2d3641a042af244cb445', 'write.base', 'ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', '2026-12-02T14:04:53.876Z', 45, 'sl_436923WHRMM8ZD1V', 't1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', NULL);
INSERT INTO public.events VALUES (48, '{"actor":"ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB","at":"2026-12-02T14:04:53.876Z","op":45,"prev_hash":"8350a5d8d0e4d86caf033c327adaffcb6eaffc8b7aea2d3641a042af244cb445","seq":48,"slot":"sl_436923WHRMM8ZD1V","type":"item.created","v":1}', '0f77eb7300dc9516b0ac32127c6023d34ce2446a4f9bd41cc6b77d990273579c', 'item.created', 'ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', '2026-12-02T14:04:53.876Z', 45, 'sl_436923WHRMM8ZD1V', 't1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 47);
INSERT INTO public.events VALUES (49, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.884Z","prev_hash":"0f77eb7300dc9516b0ac32127c6023d34ce2446a4f9bd41cc6b77d990273579c","seq":49,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '1ced347e7bbaf6189d97da56a201e9135b4360f1992cefdbefbb0ee1a7d6e083', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.884Z', 49, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (50, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.884Z","op":49,"prev_hash":"1ced347e7bbaf6189d97da56a201e9135b4360f1992cefdbefbb0ee1a7d6e083","seq":50,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '3b866abe4ad29c0939668257f40cb10014858ea476eb5c42f919447d6ee9d33b', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.884Z', 49, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (51, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.884Z","op":49,"prev_hash":"3b866abe4ad29c0939668257f40cb10014858ea476eb5c42f919447d6ee9d33b","seq":51,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', 'e8716bcd27b430f92373779ae809edb5064d0097de06d471460c574e9262f768', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.884Z', 49, 'sl_436923WHRMM8ZD1V', 't4', 'r_MTGVR03DMEK9HEQ711RJ5ESFDS', NULL);
INSERT INTO public.events VALUES (52, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.891Z","prev_hash":"e8716bcd27b430f92373779ae809edb5064d0097de06d471460c574e9262f768","seq":52,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '775fe2acc455302ed08d59f578e50141d43ead0a39bfe9c432832095a64e32f3', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.891Z', 52, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (53, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.891Z","op":52,"prev_hash":"775fe2acc455302ed08d59f578e50141d43ead0a39bfe9c432832095a64e32f3","seq":53,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '6bbaf43e15cfc2e93cc9747076bec1f80060276851eeb34fc0c424a7f28dbd90', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.891Z', 52, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (54, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.891Z","op":52,"prev_hash":"6bbaf43e15cfc2e93cc9747076bec1f80060276851eeb34fc0c424a7f28dbd90","seq":54,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '11b5751bae8c871094a20b60c37cfc0bc65950687c3b06340476e1db67c11ed4', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.891Z', 52, 'sl_436923WHRMM8ZD1V', 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', NULL);
INSERT INTO public.events VALUES (55, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.899Z","prev_hash":"11b5751bae8c871094a20b60c37cfc0bc65950687c3b06340476e1db67c11ed4","seq":55,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '8ca96353b85ae4e1fbb47103bbe4df005445c795b78315b032571f8fcb99dc3c', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.899Z', 55, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (56, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.899Z","op":55,"prev_hash":"8ca96353b85ae4e1fbb47103bbe4df005445c795b78315b032571f8fcb99dc3c","seq":56,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '007860a982cbee59104b12f46f4f8205bfe797418a52a4f4d0e6f1cae70cfde2', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.899Z', 55, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (57, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.899Z","op":55,"prev_hash":"007860a982cbee59104b12f46f4f8205bfe797418a52a4f4d0e6f1cae70cfde2","seq":57,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', 'e5ec1ce3aa3a7f1f9aaf35a00f3b4834bcbf6eee6460b9e61187eb034d13bdf1', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.899Z', 55, 'sl_436923WHRMM8ZD1V', 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', NULL);
INSERT INTO public.events VALUES (58, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.908Z","prev_hash":"e5ec1ce3aa3a7f1f9aaf35a00f3b4834bcbf6eee6460b9e61187eb034d13bdf1","seq":58,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '73a1c1b9c1246ded82ca8025dec381750c358df85b80179a6c4adc79f2c00531', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.908Z', 58, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (59, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.908Z","op":58,"prev_hash":"73a1c1b9c1246ded82ca8025dec381750c358df85b80179a6c4adc79f2c00531","seq":59,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '4bab5f3a9591c9581062787a786e8ab8eb4ca188ea7f37e1dd0690115a2cb10e', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.908Z', 58, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (60, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.908Z","op":58,"prev_hash":"4bab5f3a9591c9581062787a786e8ab8eb4ca188ea7f37e1dd0690115a2cb10e","seq":60,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '058a07cf6d74f1475d0a27e5bf036d402a886823c3ecb891d0f95987dcf727e8', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.908Z', 58, 'sl_436923WHRMM8ZD1V', 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', NULL);
INSERT INTO public.events VALUES (61, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.908Z","op":58,"prev_hash":"058a07cf6d74f1475d0a27e5bf036d402a886823c3ecb891d0f95987dcf727e8","seq":61,"slot":"sl_436923WHRMM8ZD1V","type":"item.created","v":1}', '8be126f96141b1754dd6b16ea40533840ef3daf6b975a683627d613120db6c78', 'item.created', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.908Z', 58, 'sl_436923WHRMM8ZD1V', 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 60);
INSERT INTO public.events VALUES (62, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.919Z","prev_hash":"8be126f96141b1754dd6b16ea40533840ef3daf6b975a683627d613120db6c78","seq":62,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', '9623d83821199b4506df0c9d14ecdc49a5332d42d944785014bdf798e2406188', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.919Z', 62, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (63, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.919Z","op":62,"prev_hash":"9623d83821199b4506df0c9d14ecdc49a5332d42d944785014bdf798e2406188","seq":63,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', 'c35a80ba86ed9be4f115ab76f58002d517694d16b350c2d962fd74296ca535f3', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.919Z', 62, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (64, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.919Z","op":62,"prev_hash":"c35a80ba86ed9be4f115ab76f58002d517694d16b350c2d962fd74296ca535f3","seq":64,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', '1ebe6f6cf5c523be6d05650b64450563e42d611d1cb1e673fa24816032a900c5', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.919Z', 62, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (65, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.919Z","op":62,"prev_hash":"1ebe6f6cf5c523be6d05650b64450563e42d611d1cb1e673fa24816032a900c5","seq":65,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '5ed4f4c732bc3359ccbc3ef1de6ef0a99a0a2563e93021202ee9401ad874d11a', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.919Z', 62, 'sl_436923WHRMM8ZD1V', 't3', 'r_X2YX9G55WK6H30907NHWXVB14R', NULL);
INSERT INTO public.events VALUES (66, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.919Z","op":62,"prev_hash":"5ed4f4c732bc3359ccbc3ef1de6ef0a99a0a2563e93021202ee9401ad874d11a","seq":66,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', '842faa868284d08cb96e3b75c98c6d8ba7645f610902abba3b8c3eccfcb19beb', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.919Z', 62, 'sl_436923WHRMM8ZD1V', 't3', 'r_ZCX7BS401WVFVW3AZP07QAY8VP', NULL);
INSERT INTO public.events VALUES (67, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.928Z","prev_hash":"842faa868284d08cb96e3b75c98c6d8ba7645f610902abba3b8c3eccfcb19beb","seq":67,"slot":"sl_436923WHRMM8ZD1V","type":"write.head","v":1}', 'd4d790b787bdecb7b824aefb7a7fad09d0581ff5bc53a2e8093a9b04b5680875', 'write.head', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.928Z', 67, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (68, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.928Z","op":67,"prev_hash":"d4d790b787bdecb7b824aefb7a7fad09d0581ff5bc53a2e8093a9b04b5680875","seq":68,"slot":"sl_436923WHRMM8ZD1V","type":"source.recorded","v":1}', 'e17814030a176d9a7d181f90e57980b4ebdf10c2809d0dbdd181d426a8eab925', 'source.recorded', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.928Z', 67, 'sl_436923WHRMM8ZD1V', NULL, NULL, NULL);
INSERT INTO public.events VALUES (69, '{"actor":"ci_PJCS4X6PCRJ157SGRYD91YC5JD","at":"2026-12-02T14:04:53.928Z","op":67,"prev_hash":"e17814030a176d9a7d181f90e57980b4ebdf10c2809d0dbdd181d426a8eab925","seq":69,"slot":"sl_436923WHRMM8ZD1V","type":"write.base","v":1}', 'b31a13bfa2c03bf967a584e4c9b48e647c242a56838af0ce5e2347f2427954a5', 'write.base', 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', '2026-12-02T14:04:53.928Z', 67, 'sl_436923WHRMM8ZD1V', 't3', 'r_X2YX9G55WK6H30907NHWXVB14R', NULL);


--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_X2YX9G55WK6H30907NHWXVB14R', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_ZCX7BS401WVFVW3AZP07QAY8VP', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'disputed', 'pi_ECSP60ZYJ5F0WCA1', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'awaiting', 'pi_FEK6BJZA8METBXVB', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'r_0N3239J26NDMER62NSREP1MGHJ', 'ver', 37, 0, 'rd_E9M4G9BRB1GAFZDA');
INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'ver', 41, 0, 'rd_E9M4G9BRB1GAFZDA');
INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'r_X81619PS6T28YCJQ1BAHG5351H', 'ver', 21, 0, 'rd_E9M4G9BRB1GAFZDA');
INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'ver', 55, 0, 'rd_TV1BYY3B4X2JRPFB');
INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'r_X2YX9G55WK6H30907NHWXVB14R', 'ver', 67, 0, 'rd_0CZTGSHYDS3FMQTY');
INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'r_ZCX7BS401WVFVW3AZP07QAY8VP', 'ver', 62, 0, 'rd_0CZTGSHYDS3FMQTY');
INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'r_MTGVR03DMEK9HEQ711RJ5ESFDS', 'ver', 49, 0, 'rd_6B4HYTFC4XC9EP3R');
INSERT INTO public.last_read VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', '', 'sl_436923WHRMM8ZD1V', 'sv', 1, 0, 'rd_AH3MRRM6DK1V3YDH');
INSERT INTO public.last_read VALUES ('ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', '', 'sl_436923WHRMM8ZD1V', 'sv', 1, 0, 'rd_26BSC5N5H1GX7ET8');
INSERT INTO public.last_read VALUES ('ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', '', 'r_X81619PS6T28YCJQ1BAHG5351H', 'ver', 21, 0, 'rd_26BSC5N5H1GX7ET8');
INSERT INTO public.last_read VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '', 'r_0N3239J26NDMER62NSREP1MGHJ', 'ver', 37, 0, 'rd_BAYG02Q5SP5RET1Z');
INSERT INTO public.last_read VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'ver', 41, 0, 'rd_BAYG02Q5SP5RET1Z');
INSERT INTO public.last_read VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '', 'r_X81619PS6T28YCJQ1BAHG5351H', 'ver', 21, 0, 'rd_BAYG02Q5SP5RET1Z');
INSERT INTO public.last_read VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '', 'r_X2YX9G55WK6H30907NHWXVB14R', 'ver', 67, 0, 'rd_7K4B2ADFYGPFR6AD');
INSERT INTO public.last_read VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '', 'r_ZCX7BS401WVFVW3AZP07QAY8VP', 'ver', 62, 0, 'rd_7K4B2ADFYGPFR6AD');
INSERT INTO public.last_read VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '', 'sl_436923WHRMM8ZD1V', 'sv', 1, 0, 'rd_0J8PE32NRJK2NR4W');
INSERT INTO public.last_read VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', '', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'ver', 55, 0, 'rd_0J8PE32NRJK2NR4W');


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '5');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_TQDKM7W5X42G1TBH1KXB1RXKF8');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_04HEXRG830PMNMWW', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_DJ6B4SK202Q49RT4', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_WNY3NNTWA9NFQ7H5', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_ECSP60ZYJ5F0WCA1', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_ECSP60ZYJ5F0WCA1', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_ECSP60ZYJ5F0WCA1', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_ECSP60ZYJ5F0WCA1', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_FEK6BJZA8METBXVB', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_FEK6BJZA8METBXVB', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_FEK6BJZA8METBXVB', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_FEK6BJZA8METBXVB', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_FEK6BJZA8METBXVB', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_FEK6BJZA8METBXVB', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_ECSP60ZYJ5F0WCA1', 'conflict', 'sl_436923WHRMM8ZD1V', 't1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'open', NULL, 45);
INSERT INTO public.pending_items VALUES ('pi_FEK6BJZA8METBXVB', 'awaiting_confirmation', 'sl_436923WHRMM8ZD1V', 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'open', NULL, 58);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_MTGVR03DMEK9HEQ711RJ5ESFDS', 't1', 'r_X81619PS6T28YCJQ1BAHG5351H', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_PJCS4X6PCRJ157SGRYD91YC5JD');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_X81619PS6T28YCJQ1BAHG5351H', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_X81619PS6T28YCJQ1BAHG5351H', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_PJCS4X6PCRJ157SGRYD91YC5JD', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_E9M4G9BRB1GAFZDA', 1, 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', NULL, '2026-12-02T14:04:53.934Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_TV1BYY3B4X2JRPFB', 2, 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', NULL, '2026-12-02T14:04:53.940Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-02"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_0CZTGSHYDS3FMQTY', 3, 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', NULL, '2026-12-02T14:04:53.945Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_6B4HYTFC4XC9EP3R', 4, 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', NULL, '2026-12-02T14:04:53.949Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_AH3MRRM6DK1V3YDH', 5, 'ci_PJCS4X6PCRJ157SGRYD91YC5JD', NULL, '2026-12-02T14:04:53.954Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_26BSC5N5H1GX7ET8', 6, 'ci_MZVXQ70FM5RHNZN0Y4TKRR5QQB', NULL, '2026-12-02T14:04:53.958Z', 67, 'history', false, false, 'sl_436923WHRMM8ZD1V', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_X81619PS6T28YCJQ1BAHG5351H"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_BAYG02Q5SP5RET1Z', 7, 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', NULL, '2026-12-02T14:04:53.961Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_7K4B2ADFYGPFR6AD', 8, 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', NULL, '2026-12-02T14:04:53.965Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_7GZJHD38BEDKTZSB', 9, 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', NULL, '2026-12-02T14:04:53.968Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_0J8PE32NRJK2NR4W', 10, 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', NULL, '2026-12-02T14:04:53.972Z', 67, 'query', false, false, 'sl_436923WHRMM8ZD1V', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_3M4TWQGCHJABW16E', 11, 'u_9VGVWMCCMWP5ZTBEJNTCQ36VHA', NULL, '2026-12-02T14:04:53.975Z', 67, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_E9M4G9BRB1GAFZDA', 0, 't1', 'r_0N3239J26NDMER62NSREP1MGHJ', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_E9M4G9BRB1GAFZDA', 1, 't1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_E9M4G9BRB1GAFZDA', 2, 't1', 'r_X81619PS6T28YCJQ1BAHG5351H', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_TV1BYY3B4X2JRPFB', 0, 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0CZTGSHYDS3FMQTY', 0, 't3', 'r_X2YX9G55WK6H30907NHWXVB14R', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0CZTGSHYDS3FMQTY', 1, 't3', 'r_ZCX7BS401WVFVW3AZP07QAY8VP', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_6B4HYTFC4XC9EP3R', 0, 't4', 'r_MTGVR03DMEK9HEQ711RJ5ESFDS', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_AH3MRRM6DK1V3YDH', 0, 't5', 'p_04HEXRG830PMNMWW', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_AH3MRRM6DK1V3YDH', 1, 't5', 'p_WNY3NNTWA9NFQ7H5', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_26BSC5N5H1GX7ET8', 0, 't1', 'r_X81619PS6T28YCJQ1BAHG5351H', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_BAYG02Q5SP5RET1Z', 0, 't1', 'r_0N3239J26NDMER62NSREP1MGHJ', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_BAYG02Q5SP5RET1Z', 1, 't1', 'r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_BAYG02Q5SP5RET1Z', 2, 't1', 'r_X81619PS6T28YCJQ1BAHG5351H', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_7K4B2ADFYGPFR6AD', 0, 't3', 'r_X2YX9G55WK6H30907NHWXVB14R', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_7K4B2ADFYGPFR6AD', 1, 't3', 'r_ZCX7BS401WVFVW3AZP07QAY8VP', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_7GZJHD38BEDKTZSB', 0, 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0J8PE32NRJK2NR4W', 0, 't2', 'e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('ba31599ea2896504959189c68714e5cc41e649c4f4232abfb85520465850094b', 2, '2026-12-02T14:04:53.782Z', NULL);
INSERT INTO public.request_keys VALUES ('055d0a574fd43c9cf3b267ea2f95ae8bd63c081151ee88b64d03c09ead31a2ef', 9, '2026-12-02T14:04:53.800Z', NULL);
INSERT INTO public.request_keys VALUES ('e8dff628271de11383452652835aab71327b3540e53730c20a57f0fac5da65ab', 13, '2026-12-02T14:04:53.810Z', NULL);
INSERT INTO public.request_keys VALUES ('5572e9d556bfe0a39cd7f8666264d588ef58acf649bdbda5e90e2df591d9f731', 17, '2026-12-02T14:04:53.818Z', NULL);
INSERT INTO public.request_keys VALUES ('3824d186f3ee9bad2d92c295439b16bc61d6ae0b85f4ae31997411047ab3eae6', 21, '2026-12-02T14:04:53.826Z', NULL);
INSERT INTO public.request_keys VALUES ('fe0e5ba40a0cba7513affbe3f934bdc2c656ef5e9b36f002634d9d173284d85c', 25, '2026-12-02T14:04:53.834Z', NULL);
INSERT INTO public.request_keys VALUES ('d9579553a6b8724553b1d5111a1f06b06a03a5619031ded2bb8db9a7dbf8e73e', 29, '2026-12-02T14:04:53.843Z', NULL);
INSERT INTO public.request_keys VALUES ('8b97b82790e77cd3768f42723ed13d24dd384ff055aea739aef5a0ac8ec2fbf9', 33, '2026-12-02T14:04:53.851Z', NULL);
INSERT INTO public.request_keys VALUES ('b913a6dabd82ee3a15a786ce8ba81ef725746098956e130fea282aaeb0ad8334', 37, '2026-12-02T14:04:53.859Z', NULL);
INSERT INTO public.request_keys VALUES ('23e5e6a00e33fe835e2c08e310c032c6115e110f958dce40056166682ff79496', 41, '2026-12-02T14:04:53.866Z', NULL);
INSERT INTO public.request_keys VALUES ('58556c9380e4ac3dfe442e2bdd2141abd29edb6a1cf484e16c8f17961513efe2', 45, '2026-12-02T14:04:53.876Z', NULL);
INSERT INTO public.request_keys VALUES ('331b634a8ddd389eb3765d2f2ce33337a0fbebc28ccdeb79f5b3e29080d94ebf', 49, '2026-12-02T14:04:53.884Z', NULL);
INSERT INTO public.request_keys VALUES ('6b50129ff89fb351b6ed7d76a6506eab7ff47dd7ad692107f2b9e0f5ac07a8fe', 52, '2026-12-02T14:04:53.891Z', NULL);
INSERT INTO public.request_keys VALUES ('1638f58eb615e187eb9db72f76efc0b5ebaa7a3b6307e56311a4f3c5c9f9b462', 55, '2026-12-02T14:04:53.899Z', NULL);
INSERT INTO public.request_keys VALUES ('f8046d271cbc9013f6d7362d1c54fbc4b00170fa4d91d51d761be7077aab29a1', 58, '2026-12-02T14:04:53.908Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_X81619PS6T28YCJQ1BAHG5351H', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_3R85R6A5CADBWNEGHYV0FJ69Q5', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_0N3239J26NDMER62NSREP1MGHJ', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_MTGVR03DMEK9HEQ711RJ5ESFDS', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_X2YX9G55WK6H30907NHWXVB14R', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_ZCX7BS401WVFVW3AZP07QAY8VP', 't3', 66);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_436923WHRMM8ZD1V', 1, 3, 'd_VECC4HWD9JAWGBFN', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_436923WHRMM8ZD1V', 'household', 'Asia/Shanghai', 1, 5, 1);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_00AX3SH5JVCGQNFV', 'user_message', 'user_stated', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (14, 's_XJGSZE5SP37KMM4B', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (18, 's_NXB31CSR34MBVD7F', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (22, 's_RPR66XKWEEZNZJ44', 'user_message', 'user_stated', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (26, 's_1TR6HSFGB11H37Y8', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (30, 's_Z6Y4MGQF014XA161', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (34, 's_0MZY7VYHGTHPMV3J', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (38, 's_RPBGDC6GW0CE35M2', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (42, 's_6CZJ89083PEREN3F', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (46, 's_0KKDAC20Z9E2A99E', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (50, 's_F9GPPEPMC78WZZSN', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (53, 's_CVNQJ0B2V280C531', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (56, 's_WNTHY0NY93WG2HJH', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (59, 's_6F2TY8RMV484QG1H', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (63, 's_PKC16ABCZGM7XB6D', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (64, 's_B6YN1EGX8156VE5Q', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');
INSERT INTO public.sources VALUES (68, 's_JH2ASMBVYVMR1RWA', 'api_call', 'agent_inferred', 'sl_436923WHRMM8ZD1V', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_X81619PS6T28YCJQ1BAHG5351H', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_3R85R6A5CADBWNEGHYV0FJ69Q5', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_0N3239J26NDMER62NSREP1MGHJ', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_X81619PS6T28YCJQ1BAHG5351H', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_X81619PS6T28YCJQ1BAHG5351H', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_X81619PS6T28YCJQ1BAHG5351H', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_X81619PS6T28YCJQ1BAHG5351H', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3R85R6A5CADBWNEGHYV0FJ69Q5', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0N3239J26NDMER62NSREP1MGHJ', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0N3239J26NDMER62NSREP1MGHJ', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0N3239J26NDMER62NSREP1MGHJ', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_0N3239J26NDMER62NSREP1MGHJ', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_0N3239J26NDMER62NSREP1MGHJ', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_M1P0R8HJ6ZZ5WR9GK03DMQBN8F', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_01VTTV3HAVW0Z5XA9XKCAFYZJN', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_01VTTV3HAVW0Z5XA9XKCAFYZJN', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_01VTTV3HAVW0Z5XA9XKCAFYZJN', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_ZCX7BS401WVFVW3AZP07QAY8VP', false, 'app', 'k-2', 21);
INSERT INTO public.t_t3_v1 VALUES ('r_X2YX9G55WK6H30907NHWXVB14R', false, 'app', 'k-1', 12);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_X2YX9G55WK6H30907NHWXVB14R', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_X2YX9G55WK6H30907NHWXVB14R', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZCX7BS401WVFVW3AZP07QAY8VP', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZCX7BS401WVFVW3AZP07QAY8VP', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_ZCX7BS401WVFVW3AZP07QAY8VP', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_X2YX9G55WK6H30907NHWXVB14R', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_X2YX9G55WK6H30907NHWXVB14R', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_MTGVR03DMEK9HEQ711RJ5ESFDS', false, 'half of lunch', 'r_X81619PS6T28YCJQ1BAHG5351H');


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_MTGVR03DMEK9HEQ711RJ5ESFDS', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_MTGVR03DMEK9HEQ711RJ5ESFDS', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_X81619PS6T28YCJQ1BAHG5351H');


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

\unrestrict ltTGasSmjv2Bmgfxm4RucvxxckPU7ce1bYLdZaQT3hBZ0TPWZVXyU0zH6ZiphAm

