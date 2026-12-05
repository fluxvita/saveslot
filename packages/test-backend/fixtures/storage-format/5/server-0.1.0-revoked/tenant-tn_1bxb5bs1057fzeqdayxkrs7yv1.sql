--
-- PostgreSQL database dump
--

\restrict zyrpKSa388wH4OEBAV6oUAgVqmzM02gor6E2aj6FajPsi1khk9SVmOBwkRFu9Fs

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

INSERT INTO public.base_sources VALUES (11, 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_D3QDYCNAG9779KJMX0F1679HP8', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_D3QDYCNAG9779KJMX0F1679HP8', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_D3QDYCNAG9779KJMX0F1679HP8', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_D3QDYCNAG9779KJMX0F1679HP8', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_FS2XQGEQTMJ7792CB016RNGR8K', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_FS2XQGEQTMJ7792CB016RNGR8K', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_FS2XQGEQTMJ7792CB016RNGR8K', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_FS2XQGEQTMJ7792CB016RNGR8K', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_FS2XQGEQTMJ7792CB016RNGR8K', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_8NJMDGJ0TQANSK28960RJ5G1EH', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_8NJMDGJ0TQANSK28960RJ5G1EH', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_8NJMDGJ0TQANSK28960RJ5G1EH', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_VK682GDEDS52R6M7JBR3PC1679', 'f1', 0, 0, 'value', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_VK682GDEDS52R6M7JBR3PC1679', 'f1', 0, 1, 'interval', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_VK682GDEDS52R6M7JBR3PC1679', 'f2', 0, 0, 'value', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_VK682GDEDS52R6M7JBR3PC1679', 'f2', 0, 1, 'interval', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (75, 'e_VK682GDEDS52R6M7JBR3PC1679', 'existence', 0, 0, 'operation', 74, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_64STN65M74FMY3V6', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_64STN65M74FMY3V6', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_64STN65M74FMY3V6', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_64STN65M74FMY3V6', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_64STN65M74FMY3V6', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.content VALUES (1, 'system', '{"kind":"system","principal":"system"}', 'a2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'tenant', '{"event_format":1,"storage_format":5,"tenant_id":"tn_1BXB5BS1057FZEQDAYXKRS7YV1"}', 'd77af657004b018f7b411e49bd3927e585080da0074ff9aebdda744e2c0c36c2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'user', '{"kind":"user","principal":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS"}', '0d5b3240f7e79cef1f002e29158b7a71d010f51ec95c201b70346d856ebef113', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'ctx', '{"now":"2026-12-05T02:06:17.078Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'c7a30f42521a33a724f5a5e2c47d876b0ee9cbfd2e0c101e36317e1feec1164b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'request_key', '{"key":"6d75f3934423f5bf4954762794f01dcc898bfc91d6bc6bde9909a8b334a7f37a"}', '0aa3ab874fc950bb788fc6c07ad074f6de320aa1c4715d86e39e366ffb6e5043', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_WWCGAWW1CHKVW064"}', 'ce1d7eab68674eaede678e2beffe6ff213d8ba7788e86c74cb103883a4aa216b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_64STN65M74FMY3V6","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', 'd6e425abbac2e38435b8a21a2871785c28cf423db5f0dbeef464bc37cdc0ba19', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'target', '{"draft_id":"d_WWCGAWW1CHKVW064","outcome":"applied","target_version":1}', 'a3e45f629787ca019f8b91c0ff1cdc1a43ac84d806f20c85fc36c76a6a4f970b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (4, 'target', '{"by":"auto","draft_id":"d_WWCGAWW1CHKVW064","target_version":1}', '0e29e953cc00251ca78092f411d9e62da5d5e5e1d066e9543650702a426c22b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL);
INSERT INTO public.content VALUES (6, 'target', '{"draft_id":"d_WWCGAWW1CHKVW064","rebuilt_tables":[],"to_version":1}', 'abe7b495bfaeb0ebd9903bbd36c4da5317272396df6b4a0ac5c4fe412e9e00e6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'ctx', '{"now":"2026-12-05T02:06:17.096Z","ruleset_version":1}', 'a2fc76d15d68fc699a3e929769b9a2cd278cf48ac3a9cd07a681cdce01d5bc8e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'name', '{"name":"sample agent"}', '0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_A273EBAK3RPM3DPBC1XZJK4KND","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '5c77a0f815f9679f70bffd2e750d788b4814f7cb7d0e49a998838b9d06f45fd0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'ctx', '{"now":"2026-12-05T02:06:17.100Z","ruleset_version":1}', 'e159eb9ce0a0dc2cffacc752aae63f342c872ee8fd3c05604ebc3ba98dfc6474', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'name', '{"name":"another agent"}', '95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_DT3R6YW2VP2NESRHER0ES2VR4K","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'd1c9ca6028268ead85d83afd4db5a420eb33fdeaa83306025cd7776f3bd64263', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.103Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '868632a48e3114d3ad2a70f7a98f6baabd954c33f18ed455e67b5315e8650064', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f2', '"45"', '2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f3', '"lunch"', '861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_PBZ07CW8AVJP8HXF40AV9XVY0E","table":"t1"}', 'd7c784559f577c1f8e9329ca293b7989dcdfe230192fc397f494bcd4380b5412', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request_key', '{"key":"53e5183a64d936836a320bb219a1b3d611ccd7f89f4d66f07ca31e2ca2268a0e"}', 'aa01444eb4467a37b5e518f1b0ba3a8b39414757675a58b1898422a1e99b9447', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_W0HFJ2M83EQEHGSD"}', '03768632b92575d22367c927550e315c50841b1d4f4d94b8c434d0096c90f76a', NULL, NULL, NULL);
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
INSERT INTO public.content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_PBZ07CW8AVJP8HXF40AV9XVY0E","sv":1,"table":"t1"}', '0d0aa9552304ca0aa11283c9c139103d0194e4fc3c3a82cb336c92ca02172a8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'key', '{"values":["2026-11-02"]}', 'cc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'target', '{"emptied":false,"partition":"p_ASXECNR09Z9VRH6K","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'c40ff726f403c043d4221d23fd2ee0510bc7ebb2e43b332b48d6769961d8c73d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.119Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '0d0b2bfe64023e46a1de4ea3170e0f3239c407df9c15c7f617327a47a5d0c735', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f2', '"30"', 'f20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f3', '"taxi"', '7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","table":"t1"}', '17982d600baad9a4c53578e111dfe5d6e56ec88ce1212b5279be0a8445d762cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request_key', '{"key":"2decc481e067a0cf1901fb5a076b293272d6f62344f509c693f26e370d66252e"}', '97688b4155176752efc863dfdf96f51d78223d402d9abe97a100f1e047cbf0d9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', 'd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_YY5EHYC1QFYCZHWZ"}', '308bbe893c6fc35aca26cbf3e574f7d1cf92ef3a208f3b11cbe6f60206e03a69', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', 'ca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","sv":1,"table":"t1"}', '3ef438d45e3785dc16cbead04105687aee66c7a712844cb6624b1e636648bc7f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'target', '{"emptied":false,"partition":"p_ASXECNR09Z9VRH6K","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '98b40739a961c88ef0dd919f4c2a40934168d5398fd37f464759725fabab5616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.130Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '2cf7f577b41eb8337a613d6346cdb27646e37236bb4974f3ed474843e9cf26d5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', 'd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f2', '"18"', '0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f3', '"coffee"', '0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_D3QDYCNAG9779KJMX0F1679HP8","table":"t1"}', '61b7f6b24385657d350796a1f6f8ce21463f1810d05ad7d9778643085bd466b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request_key', '{"key":"28ab8af21fdd15ce3452a8717ee922e8cd691e04f25b37748dcfcc815c1f3e1a"}', '9199df3e2d1821b3279f269f09ce625bb1529d09bb393efaefb0b00d81ad4b75', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_HJ84YCZ5SD3982CV"}', '065926be1ef9882310136741ed7a510ac721633b75764c9febb048cb04fdd4ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_D3QDYCNAG9779KJMX0F1679HP8","sv":1,"table":"t1"}', '3df151fa4c8bb15cf024ca7d408f080734742543b6984cf777a7d464c9fc49e2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'key', '{"values":["2026-11-03"]}', '197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'target', '{"emptied":false,"partition":"p_3Y4NNS5RJAQWYHCW","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'b4b184906f584bda542d92972584cb315e093284b250b9a93f7ad505ba77a1e4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.143Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '00fbffb5b365cff46d157292c94f542fbbacbc57bf7159f4ee52a5c1fa520920', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/set/f2', '"54"', '6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_PBZ07CW8AVJP8HXF40AV9XVY0E","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', 'd7574ec25bba9ca21f47db19046c65584db17e9a735a8ee69ecb3a290a232241', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request_key', '{"key":"c43c1f0fb96e99d6ed8f10ef7070bc4635d33803c35c0980dfc581b73872b57a"}', 'c78310f376c4cefc21cbac4bab3d9a543aa4fa4ee68c0b2280329f5cb4806400', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_D725KBW1AN3KCRDJ"}', 'cc733946cf8a3c5fc2e6b93fcef7b196a3e6c8e38f0a8239269d9b139542723c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_PBZ07CW8AVJP8HXF40AV9XVY0E","sv":1,"table":"t1"}', '5fea3be3fe193997598766d3466c562876c5489f1cf80757a3f1c42e9bf8dc75', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'target', '{"emptied":false,"partition":"p_ASXECNR09Z9VRH6K","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '803c9cac76e9c23e25f1678ef6fd102a67c47470625f625889fe522216c2bf9d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.154Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'aa41a9848893f0c5f784475816280fcf6364a3b966a36edfd7d16ef50f050b95', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_D3QDYCNAG9779KJMX0F1679HP8","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '0614cbed43ef6ea3cf38b12ae42ef290e321bdab63743edd5f88518c6977b846', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request_key', '{"key":"f3660e593e68d240fcb9ca1178a482a104d4b51262ea8148559ab577d8d2b946"}', '272e7aea8ade3e47addd72b9fee68994b8c8690f560e1893b569d26b500dfcc1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'request', '{"intent":"revoke","row":"r_D3QDYCNAG9779KJMX0F1679HP8","table":"household.expenses","ver":"v17.0"}', 'ffb713b3b9117b8ae29af3b7c10f1c2ce5a6080b18f1f29966a68474ee199ce8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_E140FW5MAK1MP9S2"}', '9c00ea9232f3d3f91b0842ce97bbacff7fb4590e80b70d048d9cdefa44620984', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'op_sources', '[26]', '9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_D3QDYCNAG9779KJMX0F1679HP8","sv":1,"table":"t1"}', '5cd2915f93674aa1835305e9f8002b020083d5070a1def2bec9a567d94ff817b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (28, 'target', '{"emptied":true,"partition":"p_3Y4NNS5RJAQWYHCW","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'a2a9da65275dc80ce4092db9c65171a5fe99526a17d96fdabb113cdc65e6cc83', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.163Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '7ceb0595fb479e8ccfd1aed2a381288f4d0ce9fa24cdbd2f5ab5fbd9e537ccdd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', 'ba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f2', '"9"', '986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f3', '"snack"', '176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_FS2XQGEQTMJ7792CB016RNGR8K","table":"t1"}', '1afb7f9ace9cd1281c72aeefdd5c9e680427afd1da5c4da6a45fed851cc8a251', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request_key', '{"key":"206f38abc55a758ea39063dc670d5f7c46057704cfd4fc1d31138532485d97bb"}', '94ff2fa08a974323a455435115769982a723150b145fc7ae8709e45b93d606fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_A8F2RE1G2HSTARC8"}', '0501bc67ba1a6f25660ca3616a588140cd0293adf91e1fa60e045c09731dfba7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_FS2XQGEQTMJ7792CB016RNGR8K","sv":1,"table":"t1"}', 'e1e128cb6e5bc2fed599ea59ffda9e7c51fa88d82bbedcfe4b5e936c154016da', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'key', '{"values":["2026-11-04"]}', '604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'target', '{"emptied":false,"partition":"p_CQRQWCKY4KQFK91P","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '652c3fe40226378de8e32801dbddd23786dd8548a79be3c868b67d3e56c82c74', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.173Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '2c135c47bc6769dac40f5a0ea2c037aaf9f51a079e754a570b1ca767cd2d1fb1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_FS2XQGEQTMJ7792CB016RNGR8K","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '09a449a1006484ab4d1fc149285a4ecff7625cdb5fb907563e81620d5e6f3e54', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request_key', '{"key":"34aeeda2d6ee8a2e832c5b8ab416af81b3660401bbb8f4a87223207ae96c8e93"}', '514a67167ffc7dcde46b69e0096a9722d37063711334cf09b89b81e499ccd623', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'request', '{"intent":"revoke","row":"r_FS2XQGEQTMJ7792CB016RNGR8K","table":"household.expenses","ver":"v29.0"}', 'e512d1593046d686ae374c6a2ee04e78bfe7dc12d697b08b495d198b93beae61', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_3ECX01HAPSX91J5Z"}', 'dce002caa332289a2511de4126ac42e6c3e530046505a89a3162c20a119482b2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'op_sources', '[34]', 'cf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_FS2XQGEQTMJ7792CB016RNGR8K","sv":1,"table":"t1"}', '60f57a87cc5cf91fc9e8b16c56919ba9ff0eaa1d3bd4f723c0cd43d4a83f7dad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (36, 'target', '{"emptied":true,"partition":"p_CQRQWCKY4KQFK91P","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '6237577a875e563bbe5908e607dcd10253ae695fda00f6432006a397d0f2c4f2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.181Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '9aecb8abc93f344424b1172004a2989865e112d8c26e619e9b3fe7a236c6655a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_FS2XQGEQTMJ7792CB016RNGR8K","table":"t1"}', 'e0cab67bb8d3cebef67a57f06a9d2ace62d6577545bd4e550d4f4f78a7e9c227', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request_key', '{"key":"63180aa1058b23e596ad78bd4c815f7ffb058eab9451c90a4a17bba7cf975c2b"}', 'ce7cdc4ff202a6965edd874fc341b4e7e84b3fe1680ce4fa3aeb390fef1ce129', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_FS2XQGEQTMJ7792CB016RNGR8K","table":"household.expenses"}', '256cf0b448281b3acfba029791e009bb0d36bb64e4f4146f30a87c3807f68f3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_17J33WWAMY1E8Z4H"}', '4c8856af5ac8c22a0731054d182fea576b6a9a980375300d532f155c3e3d673d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'op_sources', '[38]', '3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', 'dcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_FS2XQGEQTMJ7792CB016RNGR8K","sv":1,"table":"t1"}', '60f57a87cc5cf91fc9e8b16c56919ba9ff0eaa1d3bd4f723c0cd43d4a83f7dad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'target', '{"emptied":false,"partition":"p_CQRQWCKY4KQFK91P","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'e2ff05b0b40f0071d33b950dfe5eb6729f5f6d845d29bf827f89b07e46ef8a49', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.189Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '098f3d81a4fe0a6fb66c957ec6e83ad4f07afd7063b0f068c9e7da8e0ec28bdd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/set/f2', '"32"', 'ca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '9072608485376dbdd38039f308ff320ac9455eb190f579c9fac14c6efbead4d2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request_key', '{"key":"a4eb4eade7f1565943feb759fc7c9a05e565fc8ea2fdce96684624289a1338fe"}', '14e0b275e61810904dab859fb4ea869a00d428cddfd69e39266d3cb1237be409', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'request', '{"intent":"update","row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', '528624bad8ab04206ac24afded2a51d88944e6c69a32ef0b84f725f227fb59ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_81BMT74D5EMFCH01"}', '3a38774909308c02fa4b42ba8fbfc26648225725508844a3d1bc7e4de24ab10a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', 'd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","sv":1,"table":"t1"}', '84bf297baff0dd608bfee8f6f10cc60c9459734fe73d8fbd657d647c2b0087a9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', 'a21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'target', '{"emptied":false,"partition":"p_ASXECNR09Z9VRH6K","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'a46d7ebd199914d17ed14f11e0481550bdaab5f9c3ca5900009d655efc043048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.197Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '6e0f5c23e3e95e82dcff4e5ce361fc2121c81b71b7026c3f968bcb07c8471d2a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/set/f2', '"35"', '4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '6bc54edc5ce717202eac209a1f16cde353c2433127d48dd52f76af4d886443cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request_key', '{"key":"033af9e5093d952554fbed6a84c49f07f98a8167d7f8ace3025ae6e0dea1d1ac"}', '11141216de50898e75612012f5eeb153a1fc9e5c90eda70f9f2c2c90143f2756', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'request', '{"intent":"update","row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', '9749c68cfaef5da48497e2465056ac83e7560fda727d34ce3b75bcde55b77745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WDR4TTPMM0YTSFVY"}', '2c0daa374733348f4ab3806e48976fb63858e2c1e592200e8dcfc4758915df79', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', 'ec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', 'b073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","sv":1,"table":"t1"}', '84bf297baff0dd608bfee8f6f10cc60c9459734fe73d8fbd657d647c2b0087a9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', 'fae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'target', '{"item":"pi_9TENDFR73CNVVWJH","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_7G9BBAHWZRDAFZMW8FTM8DME73","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '9883a76aa31c13937f8ea8849657b03beacb4825db3acc3647ee39cd2b3985d2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.207Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '43fca7c3e40c9c9911de876f7bd4ce50cdc6253000b28c3b5001d2f77b8f4415', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_PBZ07CW8AVJP8HXF40AV9XVY0E","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', '3ad8c4225eb1658265221ba2108e887709a5a9de8b7d6516f738702d0ae0d9ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f1', '"half of lunch"', 'c41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f2', '"r_PBZ07CW8AVJP8HXF40AV9XVY0E"', '9c057a3245ba4baf1d5cf8bfb69c5f4f71bac0d5e7b529caf0e46789785e45f2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_F2HJ0C52J8K2A3NHDZ4M3HPYHT","table":"t4"}', '299c2c05b9f1d0cd257bbc763545a74c817026b7950d91cb711ebaf032d87203', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request_key', '{"key":"3cafd75353eac037335f4fa8aa85a34d3256bf60d0390cf66702015eef99d723"}', 'dd5cb03dc5289bdd0c6d4db7c48fa7b1eb8eb019baa529123dd57bb2f6bc57dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_PBZ07CW8AVJP8HXF40AV9XVY0E","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_PBZ07CW8AVJP8HXF40AV9XVY0E","note":"half of lunch"},"table":"household.refunds"}', 'd9c31e33abe67410d278bd221c718b824d9365e8fe0d16fb5ca3510103e287c9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_KRM3X16P2HGXBJ94"}', '6dadfc74916d7fb6124598cee9a85dded5e732ab2161cf3d29b0fe8a77b92676', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_PBZ07CW8AVJP8HXF40AV9XVY0E"}', '519114fa56f430f3d0a7b6c3537165d326258904989502023f68bdd55dd98474', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_F2HJ0C52J8K2A3NHDZ4M3HPYHT","sv":1,"table":"t4"}', '42f8f61704d1dcd8c0914b0bc2bf9a9d4dde67ea29d6aa684deb0f4cb3ebac88', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.215Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'cf68421729c974fd8daa9967abce273704a6983d3a0d4b5af79ff40ebcafc85a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f1', '"food"', '90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f2', '"5000"', '804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_599P345JZJ9XDZZ2ANCV5QDZ04","intent":"update","table":"t2"}', '79f8e09d1081deafdff461ae3cdbc5876ee73af3fc00e3016db959f041602a19', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request_key', '{"key":"d114c2254c75689d217b2fbd205667ac3dace9ca313041b7e1ef4de13dd2f554"}', 'ff976e3b21c910ababe0e4c47c98ea94eabd635a6cae800635e791bb0610ec0a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', 'e8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_1XKCV8V8A1V0SB6H"}', '60986933dffdc2377ffba35e5d5413e04d378b909475c0a28372e71922654a32', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_599P345JZJ9XDZZ2ANCV5QDZ04","intent":"update","op_index":0,"sv":1,"table":"t2"}', '209b03e4adc639377ae74c8a38cf124afb17a7a7683280ec7057499131a00a9f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'valid_sources', '[53]', '17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.223Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '6ecb70ae27934fddfe0ed98c61bb05ca0f54df8e689aecffaa735462ec99056a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/set/f2', '"4000"', '91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_599P345JZJ9XDZZ2ANCV5QDZ04","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', 'eba41086e1f6b838df0516e776f85940680c5e60224efb7b9953f68ba82aebd6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request_key', '{"key":"e88bb2ba8ef70757a70e3cdc929cd367b79ee569dd153ab4638e294186b81674"}', 'd82dd9600bc7950529e52316485b96aafc98c9b196660c4eee757bd5a5c632ed', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_XVRSJGV9VZ4NZ3DW"}', '223a2eb096e00bf9b4d2baa0359329e5a0d6bcd43f0b0bfd8a10ed66943a57a8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', 'b903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'target', '{"cause":"request","entity":"e_599P345JZJ9XDZZ2ANCV5QDZ04","intent":"update","op_index":0,"sv":1,"table":"t2"}', '79b5d0291008e457d0110375134d9409d4470f5193e5a7b4b8ed56b40642b8b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'valid_sources', '[56]', '0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.231Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'c337b6eeeb0b3404a29fe1347b55d0fb487883cfc5a7c8816f9a1e7b2bf812b1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/set/f2', '"4500"', 'bf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_599P345JZJ9XDZZ2ANCV5QDZ04","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '14ec859b8b4d5cee54615da7d707a5f8d50630b6c9459e6eb1088f3da6f9a6bd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request_key', '{"key":"bdbc5f88faf73de5a1f764046522b451826678f7f088065395a91475de2e88f6"}', '23ff88efb9b2c523d5786a7b67aea3f874efa8a886808cf7ca5d45371ed038a1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', 'c5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_X42JBRKZ5DGBYNWG"}', '8ba3f1c8de67828a48fd75ecde2f1ea937c0fe4e52cba8a5f66bca320021b2a8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', 'f288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', 'ef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', 'ee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', 'e6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'target', '{"cause":"request","entity":"e_599P345JZJ9XDZZ2ANCV5QDZ04","intent":"update","op_index":0,"sv":1,"table":"t2"}', '79b5d0291008e457d0110375134d9409d4470f5193e5a7b4b8ed56b40642b8b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'valid_sources', '[59]', '8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/set/f3', '"12"', 'f9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', 'e2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', 'f6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', 'f698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'target', '{"entity":"e_599P345JZJ9XDZZ2ANCV5QDZ04","item":"pi_63NYV09DZSY1BNJJ","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', 'f0eaf07fe9b1d07ad1bb11359fb8cc1d483642e63c9f8b283253f3636aaaa301', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.241Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '2bc823d1716d29fe286ac18615ef827fb135fe6939aa8b26c7b329c9017f0643', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f2', '"k-1"', 'f613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f3', '"10"', '536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_TB5KZVVWRN1JPYP659GNVCZAZ2","table":"t3"}', '7f683ad316c6959ad9d86a667c11ea0c618232c193203d2fad016b5ad0b6d0a0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f2', '"k-2"', '242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f3', '"21"', '6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_8NJMDGJ0TQANSK28960RJ5G1EH","table":"t3"}', 'cee3d0d0fb4d1cf8c1143ba9cbc53120ce0b1eafccfc3f15908df7648fca7b02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', 'e0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M69052PNPD4J46J3"}', '9faf9e81070c682e7c471d4af70ce6478db51afca40eb17e7cd15a6d6ef20846', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_7M61CFZVEVJD7A97"}', 'ab104f67bd5258a2333f9c42260f9009108836c4e9704a6de699f0225a50dc09', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', 'f1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', 'c5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_TB5KZVVWRN1JPYP659GNVCZAZ2","sv":1,"table":"t3"}', '2cbbb7d73c82fdd2d9f345c0205f67cfdd5caaadebb197d5b9324674538a1a6c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', 'a00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', 'db2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_8NJMDGJ0TQANSK28960RJ5G1EH","sv":1,"table":"t3"}', '532b026345d9fef7b58442d178b9d472fa597c2d5e60f4552f9efde524b2dc15', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.250Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'a177b96b7a39d74eedefffe0155e58544f43cc887841a5261cb82df5e270a7c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/baseline', '{"f3":62}', '850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/noop', '["f1","f2"]', '8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_TB5KZVVWRN1JPYP659GNVCZAZ2","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', '702739d024a329a90c40ad61614916862f70ff8baa103184dc1769b873f3ae80', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_YENM0RGSNG4YHXAX"}', '9a592b6e97272c5c397bb21516fb15db55e2e0f3cbdd6abcebc1a8ebb7eac64d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', 'ea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', 'a85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_TB5KZVVWRN1JPYP659GNVCZAZ2","sv":1,"table":"t3"}', '7a1f32982a8e642c268d300f1693c4cf8c8158133218a2e16361a6e996bb09f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.275Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '07b1715224f150bbf582d9481cef68892b758905e4398da2034ac70261e1d4ab', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/set/f1', '"travel"', '25db593a98a3eed671b300e600cbb331a4219cf1624c56b9b4ab4e6cfe493642', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/set/f2', '"800"', '7aab2b02a05b2763b3e055ca7b18c4248899377d2462a624e1c75fe10bf0dbcf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_VK682GDEDS52R6M7JBR3PC1679","intent":"update","table":"t2"}', '3616264267ec1f01909aad75da5393ec6900141f576866fe71dd324d3cc333c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'request_key', '{"key":"1f704b2f05244876c324d05c4a2f44c8ecf36b3e93236c8910c371b72075ea48"}', '6776e20c94545c8ed6fed68e60632ddd9a3f76b9eda499e65a6a61863c20e2b2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (71, 'request', '{"entity_key":{"kind":"travel"},"intent":"update","set":{"amount":800},"table":"household.budgets","valid_from":"2026-10-01"}', 'e1819478ddb67e0fe9476bf1aa8d010dcc8459b9706be052f97ec1cd2d8793ae', NULL, NULL, NULL);
INSERT INTO public.content VALUES (71, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_NCF42850KK39JDPY"}', '6d0f2081670d79840ba4ad44079304450ef00b47f4c83504d0a2c190a64162dc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'fields/f1/0', '{"status":"applied","value":"travel"}', '0867b5917ba2a3f7902a0fe42ce617956dcec4d63ed72978d2e1a67993c5dacc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'fields/f2/0', '{"status":"applied","value":"800"}', '3cf99d3f108e3a1ef707e720a585158162af56b545c87cc20cdf99c52ffa88a0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'literal/f1/0', '{"segments":[{"result":"na","source":71}]}', '82f7cef7148b9a7e85e9d3d90c4da456a05080adbaf99acea357288c288b83b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'literal/f2/0', '{"segments":[{"result":"na","source":71}]}', '82f7cef7148b9a7e85e9d3d90c4da456a05080adbaf99acea357288c288b83b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'sources/f1/0', '[{"kind":"value","source":71}]', '27f0e50b755457701b89e10f2022a695b618a8455eb81e60fe30e81207188aec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'sources/f2/0', '[{"kind":"value","source":71}]', '27f0e50b755457701b89e10f2022a695b618a8455eb81e60fe30e81207188aec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'target', '{"cause":"request","created":true,"entity":"e_VK682GDEDS52R6M7JBR3PC1679","intent":"update","op_index":0,"sv":1,"table":"t2"}', '51b3718f256827790bc234a8d426f5edb46404a2800a90e4afa725aa9df4dc28', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'valid_sources', '[71]', 'd0b27c6068daa984b157c433af92c3c6967c1e92343a51495c901fabc2b0cf1c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:17.285Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'cd9817f6b5f98abced37a517daf2b92c871bad1e7ca39ae67f8715ab5578f93e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'ops/0/target', '{"entity":"e_VK682GDEDS52R6M7JBR3PC1679","intent":"revoke","table":"t2","ver":{"basis":"explicit","current":true,"op":70,"restore_count":0}}', '62d37485a8760e9aa9e7e2ad89d7c2e1afd1b9ba0db5d57d14c1b93b009a70d7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'request_key', '{"key":"38872fd69758f6c6ce785040adb4727f5e1ad0eb60e193b9b9e2c69c0051fbb5"}', '084e95f9c34250496dcd18ddc16b79048507d5845def8781d5d7089be1b4b139', NULL, NULL, NULL);
INSERT INTO public.content VALUES (74, 'request', '{"entity":"e_VK682GDEDS52R6M7JBR3PC1679","intent":"revoke","table":"household.budgets","ver":"v70.0"}', 'ef0644f6108cbfb232d8f35e92af349a460bb1a800b4b85810b66ad959fb7458', NULL, NULL, NULL);
INSERT INTO public.content VALUES (74, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Y32VDCS1Q99DHGY0"}', '5c50880bbe178100dc7172b10080c385eb091f2f1251b2cfa10878b0409512af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (75, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (75, 'op_sources', '[74]', '5fb6526ed57d24d42814dce7d26e69870bf77750eb91ecb11501b8d9a4781e51', NULL, NULL, NULL);
INSERT INTO public.content VALUES (75, 'target', '{"cause":"request","entity":"e_VK682GDEDS52R6M7JBR3PC1679","intent":"revoke","op_index":0,"sv":1,"table":"t2"}', '007f7985fc9a23d249f1c28292ae61b9015435ed39e1f3216515686b9e465ec7', NULL, NULL, NULL);


--
-- Data for Name: counts; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.counts VALUES ('t1', '', 3);
INSERT INTO public.counts VALUES ('t4', '', 1);
INSERT INTO public.counts VALUES ('t3', '', 2);
INSERT INTO public.counts VALUES ('t2', '', 2);


--
-- Data for Name: d_t5_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.d_t5_v1 VALUES ('p_CQRQWCKY4KQFK91P', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_ASXECNR09Z9VRH6K', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_ASXECNR09Z9VRH6K', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_ASXECNR09Z9VRH6K', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_3Y4NNS5RJAQWYHCW', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_ASXECNR09Z9VRH6K', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_3Y4NNS5RJAQWYHCW', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_CQRQWCKY4KQFK91P', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_CQRQWCKY4KQFK91P', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_CQRQWCKY4KQFK91P', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_ASXECNR09Z9VRH6K', 1, 43);


--
-- Data for Name: events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.events VALUES (1, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:16.872Z","node_id":"n_BWVSZK7K1MS7QJ77RXBE5J6THZ","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', 'c0d7965b02fa43920483760a58b2d6ac514ea483c64ecf1915f0c124a0ebede4', 'tenant.genesis', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:16.872Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (2, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:17.078Z","prev_hash":"c0d7965b02fa43920483760a58b2d6ac514ea483c64ecf1915f0c124a0ebede4","seq":2,"slot":"sl_64STN65M74FMY3V6","type":"schema.draft_submitted","v":1}', 'b001a43a9d4b6f316594c55b4deb61af5820265138c13fe201029d8dfdb95736', 'schema.draft_submitted', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:17.078Z', 2, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (3, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:17.078Z","op":2,"prev_hash":"b001a43a9d4b6f316594c55b4deb61af5820265138c13fe201029d8dfdb95736","seq":3,"slot":"sl_64STN65M74FMY3V6","type":"schema.compiled","v":1}', 'a639f118e05cae1f8544a206731ebf2d1c2b5d4d1023e00c0adbbcc6c65566a9', 'schema.compiled', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:17.078Z', 2, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (4, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:17.078Z","op":2,"prev_hash":"a639f118e05cae1f8544a206731ebf2d1c2b5d4d1023e00c0adbbcc6c65566a9","seq":4,"slot":"sl_64STN65M74FMY3V6","type":"schema.confirmed","v":1}', '7dbbc35e11cac96a71c1042fbd3542b8046aaba057ab3fa2df4a00998d22a288', 'schema.confirmed', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:17.078Z', 2, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (5, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:17.078Z","op":2,"prev_hash":"7dbbc35e11cac96a71c1042fbd3542b8046aaba057ab3fa2df4a00998d22a288","seq":5,"slot":"sl_64STN65M74FMY3V6","type":"slot.policy_set","v":1}', '6b63f165862b61543ffafb1429da89f8e54c9639be6011cea1054aca73ae35c6', 'slot.policy_set', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:17.078Z', 2, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (6, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:17.078Z","op":2,"prev_hash":"6b63f165862b61543ffafb1429da89f8e54c9639be6011cea1054aca73ae35c6","seq":6,"slot":"sl_64STN65M74FMY3V6","type":"schema.switched","v":1}', '944b26b50b98e329238765d5b595d88fcca75d7b289f333d7e65625bd7de1528', 'schema.switched', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:17.078Z', 2, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (7, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:17.096Z","prev_hash":"944b26b50b98e329238765d5b595d88fcca75d7b289f333d7e65625bd7de1528","seq":7,"type":"principal.registered","v":1}', 'eeb9e261f08fb58304b2b471333a4ad7aba145db42d720c5fa734476e373130b', 'principal.registered', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:17.096Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (8, '{"actor":"u_CN8F6CFZZAAGM9KRGC7MMRKVBS","at":"2026-12-05T02:06:17.100Z","prev_hash":"eeb9e261f08fb58304b2b471333a4ad7aba145db42d720c5fa734476e373130b","seq":8,"type":"principal.registered","v":1}', '6f073b129ae35de1220a7d6d7d27e23ef94d37c50ab01b9edbe517b7645ef053', 'principal.registered', 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '2026-12-05T02:06:17.100Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (9, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.103Z","prev_hash":"6f073b129ae35de1220a7d6d7d27e23ef94d37c50ab01b9edbe517b7645ef053","seq":9,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', 'b5f7beee5291bdb4b22715564197703bb453daeddcf17beefac6cd29d6dae2e8', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.103Z', 9, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (10, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.103Z","op":9,"prev_hash":"b5f7beee5291bdb4b22715564197703bb453daeddcf17beefac6cd29d6dae2e8","seq":10,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '842bb8d529d4ad3b85126c6ce3167f62db9bb6a7b7b8848ced27c1a336f0e257', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.103Z', 9, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (11, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.103Z","op":9,"prev_hash":"842bb8d529d4ad3b85126c6ce3167f62db9bb6a7b7b8848ced27c1a336f0e257","seq":11,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '42326578c4facb9432df12afba8cc22e1791b33841235c9ba9de9c4c40bff072', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.103Z', 9, 'sl_64STN65M74FMY3V6', 't1', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', NULL);
INSERT INTO public.events VALUES (12, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.103Z","op":9,"prev_hash":"42326578c4facb9432df12afba8cc22e1791b33841235c9ba9de9c4c40bff072","seq":12,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', 'c7c6386f6af7242eeab489cfc6c4b0516f8032a524fd1ab954d950c7355cadf0', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.103Z', 9, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (13, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.119Z","prev_hash":"c7c6386f6af7242eeab489cfc6c4b0516f8032a524fd1ab954d950c7355cadf0","seq":13,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', 'ebf3727ad7c61fc0fdedc99b0aea8ef54e1c90253122485047945dfa163bdcbe', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.119Z', 13, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (14, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.119Z","op":13,"prev_hash":"ebf3727ad7c61fc0fdedc99b0aea8ef54e1c90253122485047945dfa163bdcbe","seq":14,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', 'ae800fc84a9b4dc5f7dc07b6f7395ff594b8069cd502e4043b3e7849544818ad', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.119Z', 13, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (15, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.119Z","op":13,"prev_hash":"ae800fc84a9b4dc5f7dc07b6f7395ff594b8069cd502e4043b3e7849544818ad","seq":15,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '544d4456752d34fee4c822c1c2c4cfb2471b25bf01da9b8d511624a79248c7be', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.119Z', 13, 'sl_64STN65M74FMY3V6', 't1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', NULL);
INSERT INTO public.events VALUES (16, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.119Z","op":13,"prev_hash":"544d4456752d34fee4c822c1c2c4cfb2471b25bf01da9b8d511624a79248c7be","seq":16,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '5bbb7e87287f4d8663f1088f5a4863969ef527c625e42740a25c7e99906dd19a', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.119Z', 13, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (17, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.130Z","prev_hash":"5bbb7e87287f4d8663f1088f5a4863969ef527c625e42740a25c7e99906dd19a","seq":17,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '2f47992db9176f16a9e40daab28709f611bf1d80494f5c6248797c029485d42d', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.130Z', 17, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (18, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.130Z","op":17,"prev_hash":"2f47992db9176f16a9e40daab28709f611bf1d80494f5c6248797c029485d42d","seq":18,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '75dabbd7e3c39c295e68d2b64252498756bd795d066d71213c7835270ef2ab49', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.130Z', 17, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (19, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.130Z","op":17,"prev_hash":"75dabbd7e3c39c295e68d2b64252498756bd795d066d71213c7835270ef2ab49","seq":19,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '7de12d446658b5e4ae4ca2db2f990f6df176b146568894de9422c46aa0d4f63e', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.130Z', 17, 'sl_64STN65M74FMY3V6', 't1', 'r_D3QDYCNAG9779KJMX0F1679HP8', NULL);
INSERT INTO public.events VALUES (20, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.130Z","op":17,"prev_hash":"7de12d446658b5e4ae4ca2db2f990f6df176b146568894de9422c46aa0d4f63e","seq":20,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '9a2c4704f517d65868b14fa322d00b918bbc2c077ea9161eda96abff74aa1245', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.130Z', 17, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (21, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.143Z","prev_hash":"9a2c4704f517d65868b14fa322d00b918bbc2c077ea9161eda96abff74aa1245","seq":21,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '5f0254c47d86797604ad372a0b2674cb1fd0eee25561947248640efd0db8fe6e', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.143Z', 21, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (22, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.143Z","op":21,"prev_hash":"5f0254c47d86797604ad372a0b2674cb1fd0eee25561947248640efd0db8fe6e","seq":22,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', 'b3046d986c545dfb1065aa3d431eeff72780e529396ca777e34af51508c154d3', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.143Z', 21, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (23, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.143Z","op":21,"prev_hash":"b3046d986c545dfb1065aa3d431eeff72780e529396ca777e34af51508c154d3","seq":23,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '832eb183a9ccd43b817f26012192d080c414991dbabe5035e8735496cf37e1e1', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.143Z', 21, 'sl_64STN65M74FMY3V6', 't1', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', NULL);
INSERT INTO public.events VALUES (24, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.143Z","op":21,"prev_hash":"832eb183a9ccd43b817f26012192d080c414991dbabe5035e8735496cf37e1e1","seq":24,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '3540e0855267a7a3a27f1dc750b1d09806e0e1268a7d2d9af2329d1c88265ace', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.143Z', 21, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (25, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.154Z","prev_hash":"3540e0855267a7a3a27f1dc750b1d09806e0e1268a7d2d9af2329d1c88265ace","seq":25,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '8b33a94f21da0634e7408f53d4de056e0428f7154b9a114b48b38773af95d122', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.154Z', 25, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (26, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.154Z","op":25,"prev_hash":"8b33a94f21da0634e7408f53d4de056e0428f7154b9a114b48b38773af95d122","seq":26,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '15e376a6798d4ba2e9ece6e5d247ae5db68db8e9551e9970a73ef5cf1ff08ec5', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.154Z', 25, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (27, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.154Z","op":25,"prev_hash":"15e376a6798d4ba2e9ece6e5d247ae5db68db8e9551e9970a73ef5cf1ff08ec5","seq":27,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'd8fddee04fc63d37d101ee067b668158e6515b000cd54e85d9c70b4b3bfdb2a5', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.154Z', 25, 'sl_64STN65M74FMY3V6', 't1', 'r_D3QDYCNAG9779KJMX0F1679HP8', NULL);
INSERT INTO public.events VALUES (28, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.154Z","op":25,"prev_hash":"d8fddee04fc63d37d101ee067b668158e6515b000cd54e85d9c70b4b3bfdb2a5","seq":28,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '1db413ec5d0bb5c7e04be9174a3c7d4ec23a1ff6832e426ba7adfe8ff0222d32', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.154Z', 25, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (29, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.163Z","prev_hash":"1db413ec5d0bb5c7e04be9174a3c7d4ec23a1ff6832e426ba7adfe8ff0222d32","seq":29,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', 'c87f2dd6d8b915ba505a9e70305142f8d21d58ff4149be9ede521caac483d9ce', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.163Z', 29, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (30, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.163Z","op":29,"prev_hash":"c87f2dd6d8b915ba505a9e70305142f8d21d58ff4149be9ede521caac483d9ce","seq":30,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '62d2a4278fa96361f7c79cf74e3a2ac0f0ecfe1104ad1d373b620d4278adad37', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.163Z', 29, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (31, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.163Z","op":29,"prev_hash":"62d2a4278fa96361f7c79cf74e3a2ac0f0ecfe1104ad1d373b620d4278adad37","seq":31,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '8e8f2aa29d5ba95193a6b9ad4f26e1419bfb1331c82d48811f3bc20a77519068', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.163Z', 29, 'sl_64STN65M74FMY3V6', 't1', 'r_FS2XQGEQTMJ7792CB016RNGR8K', NULL);
INSERT INTO public.events VALUES (32, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.163Z","op":29,"prev_hash":"8e8f2aa29d5ba95193a6b9ad4f26e1419bfb1331c82d48811f3bc20a77519068","seq":32,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '42def463d78adc3ca7cddb5cdbf58043bd5c0c9f5a87cc62b5b7fda87d01ea8a', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.163Z', 29, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (33, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.173Z","prev_hash":"42def463d78adc3ca7cddb5cdbf58043bd5c0c9f5a87cc62b5b7fda87d01ea8a","seq":33,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '1ffa3e5bd152332a879d0d2922cc74f181a4938cb7f9aaea1f0cebe986c5ca7b', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.173Z', 33, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (34, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.173Z","op":33,"prev_hash":"1ffa3e5bd152332a879d0d2922cc74f181a4938cb7f9aaea1f0cebe986c5ca7b","seq":34,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '43fc05c1976138ac68d37cef132c5eafa79a740670e66858efccd59992d82f6a', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.173Z', 33, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (35, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.173Z","op":33,"prev_hash":"43fc05c1976138ac68d37cef132c5eafa79a740670e66858efccd59992d82f6a","seq":35,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'e3bcc9241b1d98b80e711e5d5f23ec368b7e68d564e936ce9c2b40c71181383a', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.173Z', 33, 'sl_64STN65M74FMY3V6', 't1', 'r_FS2XQGEQTMJ7792CB016RNGR8K', NULL);
INSERT INTO public.events VALUES (36, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.173Z","op":33,"prev_hash":"e3bcc9241b1d98b80e711e5d5f23ec368b7e68d564e936ce9c2b40c71181383a","seq":36,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '5a1e1d9547de7859bfb4f10fd1aced9ffd3edadcef0881b815e23d62d92f8e2e', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.173Z', 33, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (37, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.181Z","prev_hash":"5a1e1d9547de7859bfb4f10fd1aced9ffd3edadcef0881b815e23d62d92f8e2e","seq":37,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', 'ddf763936d060fc644c6d958fe833898b2910ea336b342fb661d01fae0a80fa9', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.181Z', 37, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (38, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.181Z","op":37,"prev_hash":"ddf763936d060fc644c6d958fe833898b2910ea336b342fb661d01fae0a80fa9","seq":38,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '96d21e76c9264f1d6f6fdf7bcf3487f2a27ef29daf40fcee42a4577467db61a6', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.181Z', 37, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (39, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.181Z","op":37,"prev_hash":"96d21e76c9264f1d6f6fdf7bcf3487f2a27ef29daf40fcee42a4577467db61a6","seq":39,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '282ec7f721d91bb62e3467367d3b6e65bb442d8ade19c2d1fdee48042ddace33', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.181Z', 37, 'sl_64STN65M74FMY3V6', 't1', 'r_FS2XQGEQTMJ7792CB016RNGR8K', NULL);
INSERT INTO public.events VALUES (40, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.181Z","op":37,"prev_hash":"282ec7f721d91bb62e3467367d3b6e65bb442d8ade19c2d1fdee48042ddace33","seq":40,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '06ef78f48cb74a0e0b852147b9d6a9b955f7bf95c1a9511ed95d8e4d86428891', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.181Z', 37, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (41, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.189Z","prev_hash":"06ef78f48cb74a0e0b852147b9d6a9b955f7bf95c1a9511ed95d8e4d86428891","seq":41,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '0c97f3e569b261482d17b6e31be05d5b21a662fb8fce3baf98baa7f8618149ff', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.189Z', 41, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (42, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.189Z","op":41,"prev_hash":"0c97f3e569b261482d17b6e31be05d5b21a662fb8fce3baf98baa7f8618149ff","seq":42,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '28b9c47240ad75f196ab8c79cedc93060cc20e8c9dbe004369eab01955f88622', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.189Z', 41, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (43, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.189Z","op":41,"prev_hash":"28b9c47240ad75f196ab8c79cedc93060cc20e8c9dbe004369eab01955f88622","seq":43,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'cf79f71ff71f12f40e8c545ccf5b0581273602d4b5632e13037caca64c4e42fa', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.189Z', 41, 'sl_64STN65M74FMY3V6', 't1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', NULL);
INSERT INTO public.events VALUES (44, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.189Z","op":41,"prev_hash":"cf79f71ff71f12f40e8c545ccf5b0581273602d4b5632e13037caca64c4e42fa","seq":44,"slot":"sl_64STN65M74FMY3V6","type":"write.derived","v":1}', '1b5ead7a6145264a9fa5ebe08d6fb29a21eda15b4038e2e28e09b4e0f9f81460', 'write.derived', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.189Z', 41, 'sl_64STN65M74FMY3V6', 't5', NULL, NULL);
INSERT INTO public.events VALUES (45, '{"actor":"ci_DT3R6YW2VP2NESRHER0ES2VR4K","at":"2026-12-05T02:06:17.197Z","prev_hash":"1b5ead7a6145264a9fa5ebe08d6fb29a21eda15b4038e2e28e09b4e0f9f81460","seq":45,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '9d3923df644c441d58d36fb58d80bfa8987ab6f6cb90d7e7b1d205bc8941cfa0', 'write.head', 'ci_DT3R6YW2VP2NESRHER0ES2VR4K', '2026-12-05T02:06:17.197Z', 45, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (46, '{"actor":"ci_DT3R6YW2VP2NESRHER0ES2VR4K","at":"2026-12-05T02:06:17.197Z","op":45,"prev_hash":"9d3923df644c441d58d36fb58d80bfa8987ab6f6cb90d7e7b1d205bc8941cfa0","seq":46,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '4c7148ac7593af9aac82a18680cdcfa6266b084357ed30db6452d16849d01cf2', 'source.recorded', 'ci_DT3R6YW2VP2NESRHER0ES2VR4K', '2026-12-05T02:06:17.197Z', 45, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (47, '{"actor":"ci_DT3R6YW2VP2NESRHER0ES2VR4K","at":"2026-12-05T02:06:17.197Z","op":45,"prev_hash":"4c7148ac7593af9aac82a18680cdcfa6266b084357ed30db6452d16849d01cf2","seq":47,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '984dac9cc870079c4e4ae3cc82e894f517dd276a8382931ef6060923b19a4926', 'write.base', 'ci_DT3R6YW2VP2NESRHER0ES2VR4K', '2026-12-05T02:06:17.197Z', 45, 'sl_64STN65M74FMY3V6', 't1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', NULL);
INSERT INTO public.events VALUES (48, '{"actor":"ci_DT3R6YW2VP2NESRHER0ES2VR4K","at":"2026-12-05T02:06:17.197Z","op":45,"prev_hash":"984dac9cc870079c4e4ae3cc82e894f517dd276a8382931ef6060923b19a4926","seq":48,"slot":"sl_64STN65M74FMY3V6","type":"item.created","v":1}', 'b87dbabf07796e01ad49afb596e92edc6b1d9cebdb5437c08b793e359fe51f50', 'item.created', 'ci_DT3R6YW2VP2NESRHER0ES2VR4K', '2026-12-05T02:06:17.197Z', 45, 'sl_64STN65M74FMY3V6', 't1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 47);
INSERT INTO public.events VALUES (49, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.207Z","prev_hash":"b87dbabf07796e01ad49afb596e92edc6b1d9cebdb5437c08b793e359fe51f50","seq":49,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', 'd99f19b9e39c55aaad4db5b615cd80f82bd7327e67cecfdaf9099d8ae8ca7eea', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.207Z', 49, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (50, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.207Z","op":49,"prev_hash":"d99f19b9e39c55aaad4db5b615cd80f82bd7327e67cecfdaf9099d8ae8ca7eea","seq":50,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '83a562f5eb800a69dbcd7aacebfb7e4b31f13ebf168a7427a92f13f4615ee9c3', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.207Z', 49, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (51, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.207Z","op":49,"prev_hash":"83a562f5eb800a69dbcd7aacebfb7e4b31f13ebf168a7427a92f13f4615ee9c3","seq":51,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'ce48ac95c69d4e6ee66823675d3bec0b98c46347fa4cd950899ad4ef496e9ab9', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.207Z', 49, 'sl_64STN65M74FMY3V6', 't4', 'r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', NULL);
INSERT INTO public.events VALUES (52, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.215Z","prev_hash":"ce48ac95c69d4e6ee66823675d3bec0b98c46347fa4cd950899ad4ef496e9ab9","seq":52,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', 'dc71156ec5ccb186c3847bf5da0650b36dc0935b97df2d2348cbc5714aac0b0a', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.215Z', 52, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (53, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.215Z","op":52,"prev_hash":"dc71156ec5ccb186c3847bf5da0650b36dc0935b97df2d2348cbc5714aac0b0a","seq":53,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', 'f41213018fc505374f16cf898f8ac2d9807befb9c5260f6ac2e53057722141d1', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.215Z', 52, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (54, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.215Z","op":52,"prev_hash":"f41213018fc505374f16cf898f8ac2d9807befb9c5260f6ac2e53057722141d1","seq":54,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'fcd36ceda432c61940fe0acb28fd24a63ff697792f464d19fe4c8839d81737c1', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.215Z', 52, 'sl_64STN65M74FMY3V6', 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', NULL);
INSERT INTO public.events VALUES (55, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.223Z","prev_hash":"fcd36ceda432c61940fe0acb28fd24a63ff697792f464d19fe4c8839d81737c1","seq":55,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '6fb2baf6fb4e63897e3f6954531029d1678699658753cd4b0316f4b2d32f3769', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.223Z', 55, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (56, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.223Z","op":55,"prev_hash":"6fb2baf6fb4e63897e3f6954531029d1678699658753cd4b0316f4b2d32f3769","seq":56,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '7e9627d286ce4fc32492bb15825a42ea172bc1650a7911e9647046a73804015d', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.223Z', 55, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (57, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.223Z","op":55,"prev_hash":"7e9627d286ce4fc32492bb15825a42ea172bc1650a7911e9647046a73804015d","seq":57,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'a222887c4c312f83f94aeb6e52828c57b97e571cfb23b19fd97e266643cd77aa', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.223Z', 55, 'sl_64STN65M74FMY3V6', 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', NULL);
INSERT INTO public.events VALUES (58, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.231Z","prev_hash":"a222887c4c312f83f94aeb6e52828c57b97e571cfb23b19fd97e266643cd77aa","seq":58,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '42984eeb3a69b9eb37aea4466791241d34f3ad0a20abf301712923e8a4fb2414', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.231Z', 58, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (59, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.231Z","op":58,"prev_hash":"42984eeb3a69b9eb37aea4466791241d34f3ad0a20abf301712923e8a4fb2414","seq":59,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '2e5c269b3c84445ce71a294625d0318400ea9ac9b8cda8c3f3d7061eb7ee64d3', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.231Z', 58, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (60, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.231Z","op":58,"prev_hash":"2e5c269b3c84445ce71a294625d0318400ea9ac9b8cda8c3f3d7061eb7ee64d3","seq":60,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'f8d6178f8b5910688d46182ccf4e3af1f08a4a148d4ed3fc8b06bb3caf4e6ec7', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.231Z', 58, 'sl_64STN65M74FMY3V6', 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', NULL);
INSERT INTO public.events VALUES (61, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.231Z","op":58,"prev_hash":"f8d6178f8b5910688d46182ccf4e3af1f08a4a148d4ed3fc8b06bb3caf4e6ec7","seq":61,"slot":"sl_64STN65M74FMY3V6","type":"item.created","v":1}', 'f0e1f8843d2edb2d28617e99eda06b3ac5cd1a67adccb7314db6b02c77d65318', 'item.created', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.231Z', 58, 'sl_64STN65M74FMY3V6', 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 60);
INSERT INTO public.events VALUES (62, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.241Z","prev_hash":"f0e1f8843d2edb2d28617e99eda06b3ac5cd1a67adccb7314db6b02c77d65318","seq":62,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '79c8e8ea5ad148ae914ccd6f03f3129cb8678fbba2794bfdd2117488bbbcbde7', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.241Z', 62, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (63, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.241Z","op":62,"prev_hash":"79c8e8ea5ad148ae914ccd6f03f3129cb8678fbba2794bfdd2117488bbbcbde7","seq":63,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '0bedfda37474bf40690cc33d943d275be1f8266c8d9186f03314558cc2f1ac2c', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.241Z', 62, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (64, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.241Z","op":62,"prev_hash":"0bedfda37474bf40690cc33d943d275be1f8266c8d9186f03314558cc2f1ac2c","seq":64,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', 'b04d1838094740344513ccc243e40ac10eac0eb03901212691d2da8834d91ff4', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.241Z', 62, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (65, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.241Z","op":62,"prev_hash":"b04d1838094740344513ccc243e40ac10eac0eb03901212691d2da8834d91ff4","seq":65,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'd355535e30f80819f3908eb5afe1df0ef49681ff7438692646e640821e77574b', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.241Z', 62, 'sl_64STN65M74FMY3V6', 't3', 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', NULL);
INSERT INTO public.events VALUES (66, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.241Z","op":62,"prev_hash":"d355535e30f80819f3908eb5afe1df0ef49681ff7438692646e640821e77574b","seq":66,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '9205063653103974cce991927f1b30f29e05b38c5b728563236ec639a2a9569f', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.241Z', 62, 'sl_64STN65M74FMY3V6', 't3', 'r_8NJMDGJ0TQANSK28960RJ5G1EH', NULL);
INSERT INTO public.events VALUES (67, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.250Z","prev_hash":"9205063653103974cce991927f1b30f29e05b38c5b728563236ec639a2a9569f","seq":67,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '39fd08b0f64e4d75f68d91f97f71cbf02ab51d15efa891eb841318bab4d58e8f', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.250Z', 67, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (68, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.250Z","op":67,"prev_hash":"39fd08b0f64e4d75f68d91f97f71cbf02ab51d15efa891eb841318bab4d58e8f","seq":68,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '683edad92b829971125f5a9a54e552bdf3635020a911efa17b972d643283ab5d', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.250Z', 67, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (69, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.250Z","op":67,"prev_hash":"683edad92b829971125f5a9a54e552bdf3635020a911efa17b972d643283ab5d","seq":69,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'bc155f61c9cf7ae3891ec1763c97a0a84a4eb8727c1de10ac254cca430e0dd1c', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.250Z', 67, 'sl_64STN65M74FMY3V6', 't3', 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', NULL);
INSERT INTO public.events VALUES (70, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.275Z","prev_hash":"bc155f61c9cf7ae3891ec1763c97a0a84a4eb8727c1de10ac254cca430e0dd1c","seq":70,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '528b07169738fd04fa51725e4c1deaa52c4547e5a6098f66267bb0a02858be3a', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.275Z', 70, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (71, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.275Z","op":70,"prev_hash":"528b07169738fd04fa51725e4c1deaa52c4547e5a6098f66267bb0a02858be3a","seq":71,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '6a7e83b2175cf5935287b930a927e38b47ce97b4a1305e831181f0872f637096', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.275Z', 70, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (72, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.275Z","op":70,"prev_hash":"6a7e83b2175cf5935287b930a927e38b47ce97b4a1305e831181f0872f637096","seq":72,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', 'bc2e95e67efe9bc5ec58f5a991a86131afa005d52074ac6093bda87edfaabe5a', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.275Z', 70, 'sl_64STN65M74FMY3V6', 't2', 'e_VK682GDEDS52R6M7JBR3PC1679', NULL);
INSERT INTO public.events VALUES (73, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.285Z","prev_hash":"bc2e95e67efe9bc5ec58f5a991a86131afa005d52074ac6093bda87edfaabe5a","seq":73,"slot":"sl_64STN65M74FMY3V6","type":"write.head","v":1}', '4087e033f9787f5d46d2d9157cf95dd43b061c1db29a58ad8d25b44f131944e8', 'write.head', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.285Z', 73, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (74, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.285Z","op":73,"prev_hash":"4087e033f9787f5d46d2d9157cf95dd43b061c1db29a58ad8d25b44f131944e8","seq":74,"slot":"sl_64STN65M74FMY3V6","type":"source.recorded","v":1}', '7504055f38efc3c9663265665f8f09ef3a35e024322d597422dcc425aa05f872', 'source.recorded', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.285Z', 73, 'sl_64STN65M74FMY3V6', NULL, NULL, NULL);
INSERT INTO public.events VALUES (75, '{"actor":"ci_A273EBAK3RPM3DPBC1XZJK4KND","at":"2026-12-05T02:06:17.285Z","op":73,"prev_hash":"7504055f38efc3c9663265665f8f09ef3a35e024322d597422dcc425aa05f872","seq":75,"slot":"sl_64STN65M74FMY3V6","type":"write.base","v":1}', '1e0b8edb9b34a235581f7b6be90a6904f4063a9b84057432f7f7efd0a844506b', 'write.base', 'ci_A273EBAK3RPM3DPBC1XZJK4KND', '2026-12-05T02:06:17.285Z', 73, 'sl_64STN65M74FMY3V6', 't2', 'e_VK682GDEDS52R6M7JBR3PC1679', NULL);


--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_8NJMDGJ0TQANSK28960RJ5G1EH', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'disputed', 'pi_9TENDFR73CNVVWJH', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'awaiting', 'pi_63NYV09DZSY1BNJJ', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'r_FS2XQGEQTMJ7792CB016RNGR8K', 'ver', 37, 0, 'rd_9YNYWFR8TZ37SQ2W');
INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'ver', 41, 0, 'rd_9YNYWFR8TZ37SQ2W');
INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'ver', 21, 0, 'rd_9YNYWFR8TZ37SQ2W');
INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'ver', 67, 0, 'rd_B2WW5YBMFYVSM5RH');
INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'r_8NJMDGJ0TQANSK28960RJ5G1EH', 'ver', 62, 0, 'rd_B2WW5YBMFYVSM5RH');
INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 'ver', 49, 0, 'rd_P1GFE6W6HEZDRSKG');
INSERT INTO public.last_read VALUES ('ci_DT3R6YW2VP2NESRHER0ES2VR4K', '', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'ver', 21, 0, 'rd_6B6Z3MKZHAVP9A6R');
INSERT INTO public.last_read VALUES ('ci_DT3R6YW2VP2NESRHER0ES2VR4K', '', 'sl_64STN65M74FMY3V6', 'sv', 1, 0, 'rd_6B6Z3MKZHAVP9A6R');
INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'ver', 55, 0, 'rd_0DQ9MV5X1RY1KSJR');
INSERT INTO public.last_read VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', '', 'sl_64STN65M74FMY3V6', 'sv', 1, 0, 'rd_0DQ9MV5X1RY1KSJR');
INSERT INTO public.last_read VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '', 'r_FS2XQGEQTMJ7792CB016RNGR8K', 'ver', 37, 0, 'rd_YYG38GQCZCQ1MRFQ');
INSERT INTO public.last_read VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'ver', 41, 0, 'rd_YYG38GQCZCQ1MRFQ');
INSERT INTO public.last_read VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'ver', 21, 0, 'rd_YYG38GQCZCQ1MRFQ');
INSERT INTO public.last_read VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '', 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'ver', 67, 0, 'rd_JHDM4DYRQS10AHDG');
INSERT INTO public.last_read VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '', 'r_8NJMDGJ0TQANSK28960RJ5G1EH', 'ver', 62, 0, 'rd_JHDM4DYRQS10AHDG');
INSERT INTO public.last_read VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'ver', 55, 0, 'rd_F4Z288BRPYY8W4S3');
INSERT INTO public.last_read VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', '', 'sl_64STN65M74FMY3V6', 'sv', 1, 0, 'rd_F4Z288BRPYY8W4S3');


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '5');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_1BXB5BS1057FZEQDAYXKRS7YV1');
INSERT INTO public.meta VALUES ('ownership_epoch', '2');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_ASXECNR09Z9VRH6K', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_3Y4NNS5RJAQWYHCW', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_CQRQWCKY4KQFK91P', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_9TENDFR73CNVVWJH', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_9TENDFR73CNVVWJH', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_9TENDFR73CNVVWJH', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_9TENDFR73CNVVWJH', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_63NYV09DZSY1BNJJ', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_63NYV09DZSY1BNJJ', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_63NYV09DZSY1BNJJ', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_63NYV09DZSY1BNJJ', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_63NYV09DZSY1BNJJ', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_63NYV09DZSY1BNJJ', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_9TENDFR73CNVVWJH', 'conflict', 'sl_64STN65M74FMY3V6', 't1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 'open', NULL, 45);
INSERT INTO public.pending_items VALUES ('pi_63NYV09DZSY1BNJJ', 'awaiting_confirmation', 'sl_64STN65M74FMY3V6', 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 'open', NULL, 58);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 't1', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_A273EBAK3RPM3DPBC1XZJK4KND');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_CN8F6CFZZAAGM9KRGC7MMRKVBS', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_A273EBAK3RPM3DPBC1XZJK4KND', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_DT3R6YW2VP2NESRHER0ES2VR4K', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_9YNYWFR8TZ37SQ2W', 1, 'ci_A273EBAK3RPM3DPBC1XZJK4KND', NULL, '2026-12-05T02:06:17.256Z', 67, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_FYJFC8FT4XH7N7MD', 2, 'ci_A273EBAK3RPM3DPBC1XZJK4KND', NULL, '2026-12-05T02:06:17.260Z', 67, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_B2WW5YBMFYVSM5RH', 3, 'ci_A273EBAK3RPM3DPBC1XZJK4KND', NULL, '2026-12-05T02:06:17.263Z', 67, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_P1GFE6W6HEZDRSKG', 4, 'ci_A273EBAK3RPM3DPBC1XZJK4KND', NULL, '2026-12-05T02:06:17.266Z', 67, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_0A1HV403N1461S7Q', 5, 'ci_A273EBAK3RPM3DPBC1XZJK4KND', NULL, '2026-12-05T02:06:17.269Z', 67, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_6B6Z3MKZHAVP9A6R', 6, 'ci_DT3R6YW2VP2NESRHER0ES2VR4K', NULL, '2026-12-05T02:06:17.271Z', 67, 'history', false, false, 'sl_64STN65M74FMY3V6', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_PBZ07CW8AVJP8HXF40AV9XVY0E"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_0DQ9MV5X1RY1KSJR', 7, 'ci_A273EBAK3RPM3DPBC1XZJK4KND', NULL, '2026-12-05T02:06:17.291Z', 73, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_YYG38GQCZCQ1MRFQ', 8, 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', NULL, '2026-12-05T02:06:17.294Z', 73, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_JHDM4DYRQS10AHDG', 9, 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', NULL, '2026-12-05T02:06:17.297Z', 73, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_PA2JBTBDTDJ306CK', 10, 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', NULL, '2026-12-05T02:06:17.300Z', 73, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_F4Z288BRPYY8W4S3', 11, 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', NULL, '2026-12-05T02:06:17.302Z', 73, 'query', false, false, 'sl_64STN65M74FMY3V6', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_760ZPQ4VPXSB77GC', 12, 'u_CN8F6CFZZAAGM9KRGC7MMRKVBS', NULL, '2026-12-05T02:06:17.305Z', 73, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_9YNYWFR8TZ37SQ2W', 0, 't1', 'r_FS2XQGEQTMJ7792CB016RNGR8K', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9YNYWFR8TZ37SQ2W', 1, 't1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9YNYWFR8TZ37SQ2W', 2, 't1', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_FYJFC8FT4XH7N7MD', 0, 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B2WW5YBMFYVSM5RH', 0, 't3', 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_B2WW5YBMFYVSM5RH', 1, 't3', 'r_8NJMDGJ0TQANSK28960RJ5G1EH', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_P1GFE6W6HEZDRSKG', 0, 't4', 'r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0A1HV403N1461S7Q', 0, 't5', 'p_ASXECNR09Z9VRH6K', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0A1HV403N1461S7Q', 1, 't5', 'p_CQRQWCKY4KQFK91P', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_6B6Z3MKZHAVP9A6R', 0, 't1', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_0DQ9MV5X1RY1KSJR', 0, 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_YYG38GQCZCQ1MRFQ', 0, 't1', 'r_FS2XQGEQTMJ7792CB016RNGR8K', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_YYG38GQCZCQ1MRFQ', 1, 't1', 'r_7G9BBAHWZRDAFZMW8FTM8DME73', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_YYG38GQCZCQ1MRFQ', 2, 't1', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JHDM4DYRQS10AHDG', 0, 't3', 'r_TB5KZVVWRN1JPYP659GNVCZAZ2', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_JHDM4DYRQS10AHDG', 1, 't3', 'r_8NJMDGJ0TQANSK28960RJ5G1EH', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_PA2JBTBDTDJ306CK', 0, 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_F4Z288BRPYY8W4S3', 0, 't2', 'e_599P345JZJ9XDZZ2ANCV5QDZ04', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('6d75f3934423f5bf4954762794f01dcc898bfc91d6bc6bde9909a8b334a7f37a', 2, '2026-12-05T02:06:17.078Z', NULL);
INSERT INTO public.request_keys VALUES ('53e5183a64d936836a320bb219a1b3d611ccd7f89f4d66f07ca31e2ca2268a0e', 9, '2026-12-05T02:06:17.103Z', NULL);
INSERT INTO public.request_keys VALUES ('2decc481e067a0cf1901fb5a076b293272d6f62344f509c693f26e370d66252e', 13, '2026-12-05T02:06:17.119Z', NULL);
INSERT INTO public.request_keys VALUES ('28ab8af21fdd15ce3452a8717ee922e8cd691e04f25b37748dcfcc815c1f3e1a', 17, '2026-12-05T02:06:17.130Z', NULL);
INSERT INTO public.request_keys VALUES ('c43c1f0fb96e99d6ed8f10ef7070bc4635d33803c35c0980dfc581b73872b57a', 21, '2026-12-05T02:06:17.143Z', NULL);
INSERT INTO public.request_keys VALUES ('f3660e593e68d240fcb9ca1178a482a104d4b51262ea8148559ab577d8d2b946', 25, '2026-12-05T02:06:17.154Z', NULL);
INSERT INTO public.request_keys VALUES ('206f38abc55a758ea39063dc670d5f7c46057704cfd4fc1d31138532485d97bb', 29, '2026-12-05T02:06:17.163Z', NULL);
INSERT INTO public.request_keys VALUES ('34aeeda2d6ee8a2e832c5b8ab416af81b3660401bbb8f4a87223207ae96c8e93', 33, '2026-12-05T02:06:17.173Z', NULL);
INSERT INTO public.request_keys VALUES ('63180aa1058b23e596ad78bd4c815f7ffb058eab9451c90a4a17bba7cf975c2b', 37, '2026-12-05T02:06:17.181Z', NULL);
INSERT INTO public.request_keys VALUES ('a4eb4eade7f1565943feb759fc7c9a05e565fc8ea2fdce96684624289a1338fe', 41, '2026-12-05T02:06:17.189Z', NULL);
INSERT INTO public.request_keys VALUES ('033af9e5093d952554fbed6a84c49f07f98a8167d7f8ace3025ae6e0dea1d1ac', 45, '2026-12-05T02:06:17.197Z', NULL);
INSERT INTO public.request_keys VALUES ('3cafd75353eac037335f4fa8aa85a34d3256bf60d0390cf66702015eef99d723', 49, '2026-12-05T02:06:17.207Z', NULL);
INSERT INTO public.request_keys VALUES ('d114c2254c75689d217b2fbd205667ac3dace9ca313041b7e1ef4de13dd2f554', 52, '2026-12-05T02:06:17.215Z', NULL);
INSERT INTO public.request_keys VALUES ('e88bb2ba8ef70757a70e3cdc929cd367b79ee569dd153ab4638e294186b81674', 55, '2026-12-05T02:06:17.223Z', NULL);
INSERT INTO public.request_keys VALUES ('bdbc5f88faf73de5a1f764046522b451826678f7f088065395a91475de2e88f6', 58, '2026-12-05T02:06:17.231Z', NULL);
INSERT INTO public.request_keys VALUES ('1f704b2f05244876c324d05c4a2f44c8ecf36b3e93236c8910c371b72075ea48', 70, '2026-12-05T02:06:17.275Z', NULL);
INSERT INTO public.request_keys VALUES ('38872fd69758f6c6ce785040adb4727f5e1ad0eb60e193b9b9e2c69c0051fbb5', 73, '2026-12-05T02:06:17.285Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_PBZ07CW8AVJP8HXF40AV9XVY0E', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_7G9BBAHWZRDAFZMW8FTM8DME73', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_D3QDYCNAG9779KJMX0F1679HP8', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_FS2XQGEQTMJ7792CB016RNGR8K', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_599P345JZJ9XDZZ2ANCV5QDZ04', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_TB5KZVVWRN1JPYP659GNVCZAZ2', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_8NJMDGJ0TQANSK28960RJ5G1EH', 't3', 66);
INSERT INTO public.row_origins VALUES ('e_VK682GDEDS52R6M7JBR3PC1679', 't2', 72);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_64STN65M74FMY3V6', 1, 3, 'd_WWCGAWW1CHKVW064', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_64STN65M74FMY3V6', 'household', 'Asia/Shanghai', 1, 5, 1);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_W0HFJ2M83EQEHGSD', 'user_message', 'user_stated', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (14, 's_YY5EHYC1QFYCZHWZ', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (18, 's_HJ84YCZ5SD3982CV', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (22, 's_D725KBW1AN3KCRDJ', 'user_message', 'user_stated', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (26, 's_E140FW5MAK1MP9S2', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (30, 's_A8F2RE1G2HSTARC8', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (34, 's_3ECX01HAPSX91J5Z', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (38, 's_17J33WWAMY1E8Z4H', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (42, 's_81BMT74D5EMFCH01', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (46, 's_WDR4TTPMM0YTSFVY', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (50, 's_KRM3X16P2HGXBJ94', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (53, 's_1XKCV8V8A1V0SB6H', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (56, 's_XVRSJGV9VZ4NZ3DW', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (59, 's_X42JBRKZ5DGBYNWG', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (63, 's_M69052PNPD4J46J3', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (64, 's_7M61CFZVEVJD7A97', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (68, 's_YENM0RGSNG4YHXAX', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (71, 's_NCF42850KK39JDPY', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');
INSERT INTO public.sources VALUES (74, 's_Y32VDCS1Q99DHGY0', 'api_call', 'agent_inferred', 'sl_64STN65M74FMY3V6', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_PBZ07CW8AVJP8HXF40AV9XVY0E', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_D3QDYCNAG9779KJMX0F1679HP8', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_FS2XQGEQTMJ7792CB016RNGR8K', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_7G9BBAHWZRDAFZMW8FTM8DME73', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_D3QDYCNAG9779KJMX0F1679HP8', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_D3QDYCNAG9779KJMX0F1679HP8', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_D3QDYCNAG9779KJMX0F1679HP8', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_PBZ07CW8AVJP8HXF40AV9XVY0E', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_D3QDYCNAG9779KJMX0F1679HP8', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_FS2XQGEQTMJ7792CB016RNGR8K', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_FS2XQGEQTMJ7792CB016RNGR8K', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_FS2XQGEQTMJ7792CB016RNGR8K', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_FS2XQGEQTMJ7792CB016RNGR8K', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_FS2XQGEQTMJ7792CB016RNGR8K', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_7G9BBAHWZRDAFZMW8FTM8DME73', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_599P345JZJ9XDZZ2ANCV5QDZ04', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_599P345JZJ9XDZZ2ANCV5QDZ04', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_599P345JZJ9XDZZ2ANCV5QDZ04', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_VK682GDEDS52R6M7JBR3PC1679', 'f1', '2026-10-01', NULL, 70, 73, 'update', 72, 'f1', 0, NULL, NULL, 'travel', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_VK682GDEDS52R6M7JBR3PC1679', 'f2', '2026-10-01', NULL, 70, 73, 'update', 72, 'f2', 0, NULL, NULL, NULL, 800);
INSERT INTO public.t_t2_v1__ver VALUES ('e_VK682GDEDS52R6M7JBR3PC1679', 'existence', '2026-10-01', NULL, 73, NULL, 'revoke', 75, 'existence', 0, true, NULL, NULL, NULL);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_8NJMDGJ0TQANSK28960RJ5G1EH', false, 'app', 'k-2', 21);
INSERT INTO public.t_t3_v1 VALUES ('r_TB5KZVVWRN1JPYP659GNVCZAZ2', false, 'app', 'k-1', 12);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_8NJMDGJ0TQANSK28960RJ5G1EH', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_8NJMDGJ0TQANSK28960RJ5G1EH', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_8NJMDGJ0TQANSK28960RJ5G1EH', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_TB5KZVVWRN1JPYP659GNVCZAZ2', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', false, 'half of lunch', 'r_PBZ07CW8AVJP8HXF40AV9XVY0E');


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_F2HJ0C52J8K2A3NHDZ4M3HPYHT', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_PBZ07CW8AVJP8HXF40AV9XVY0E');


--
-- Data for Name: task_cursors; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Name: read_log_n_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.read_log_n_seq', 12, true);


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

\unrestrict zyrpKSa388wH4OEBAV6oUAgVqmzM02gor6E2aj6FajPsi1khk9SVmOBwkRFu9Fs

