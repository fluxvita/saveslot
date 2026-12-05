--
-- PostgreSQL database dump
--

\restrict XdYmbKb5cxfMl5ppodz8lsrA6owNGuGZVMcXvGQZSx03rjhKnz3dbumMPWZeZwB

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

INSERT INTO public.base_sources VALUES (11, 'r_BVAB521EF7APFGYKGXG2S802VH', 'f1', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_BVAB521EF7APFGYKGXG2S802VH', 'f2', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (11, 'r_BVAB521EF7APFGYKGXG2S802VH', 'f3', 0, 0, 'value', 10, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'f1', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'f2', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (15, 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'f3', 0, 0, 'value', 14, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_F3WA8ZN5991V88218C2ZGMGRQJ', 'f1', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_F3WA8ZN5991V88218C2ZGMGRQJ', 'f2', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (19, 'r_F3WA8ZN5991V88218C2ZGMGRQJ', 'f3', 0, 0, 'value', 18, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (23, 'r_BVAB521EF7APFGYKGXG2S802VH', 'f2', 0, 0, 'value', 22, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (27, 'r_F3WA8ZN5991V88218C2ZGMGRQJ', 'existence', 0, 0, 'operation', 26, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_3ATZC151MS54W42831F6565SKA', 'f1', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_3ATZC151MS54W42831F6565SKA', 'f2', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (31, 'r_3ATZC151MS54W42831F6565SKA', 'f3', 0, 0, 'value', 30, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (35, 'r_3ATZC151MS54W42831F6565SKA', 'existence', 0, 0, 'operation', 34, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[{"op":37,"valid":[{"from":null,"to":null}]}]', NULL, NULL);
INSERT INTO public.base_sources VALUES (39, 'r_3ATZC151MS54W42831F6565SKA', 'existence', 0, 0, 'operation', 38, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (43, 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'f2', 0, 0, 'value', 42, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_N6104Z5A3JB5NX2BFKNCBWTDNC', 'f1', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (51, 'r_N6104Z5A3JB5NX2BFKNCBWTDNC', 'f2', 0, 0, 'value', 50, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f1', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f1', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f2', 0, 0, 'value', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (54, 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f2', 0, 1, 'interval', 53, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f2', 0, 0, 'value', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (57, 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f2', 0, 1, 'interval', 56, NULL, NULL, NULL, NULL, 'applied', '2026-11-10', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_S472AP9F3WPNRZNJ0P3SAFD752', 'f1', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_S472AP9F3WPNRZNJ0P3SAFD752', 'f2', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (65, 'r_S472AP9F3WPNRZNJ0P3SAFD752', 'f3', 0, 0, 'value', 63, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'f1', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'f2', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (66, 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'f3', 0, 0, 'value', 64, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (69, 'r_S472AP9F3WPNRZNJ0P3SAFD752', 'f3', 0, 0, 'value', 68, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_NP7M8M381QCWB7BT1PXTRHCS4X', 'f1', 0, 0, 'value', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_NP7M8M381QCWB7BT1PXTRHCS4X', 'f1', 0, 1, 'interval', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_NP7M8M381QCWB7BT1PXTRHCS4X', 'f2', 0, 0, 'value', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (72, 'e_NP7M8M381QCWB7BT1PXTRHCS4X', 'f2', 0, 1, 'interval', 71, NULL, NULL, NULL, NULL, 'applied', '2026-10-01', NULL, false, NULL, '[]', NULL, NULL);
INSERT INTO public.base_sources VALUES (75, 'e_NP7M8M381QCWB7BT1PXTRHCS4X', 'existence', 0, 0, 'operation', 74, NULL, NULL, NULL, NULL, 'applied', NULL, NULL, false, NULL, '[]', NULL, NULL);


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

INSERT INTO public.catalog VALUES ('t5', 1, 'sl_14RAJWPQ92CATQTG', '{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t1', 1, 'sl_14RAJWPQ92CATQTG', '{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","time":{"field":"f1","type":"event"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t2', 1, 'sl_14RAJWPQ92CATQTG', '{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t3', 1, 'sl_14RAJWPQ92CATQTG', '{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","time":{"type":"none"}}', NULL, NULL);
INSERT INTO public.catalog VALUES ('t4', 1, 'sl_14RAJWPQ92CATQTG', '{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","time":{"type":"none"}}', NULL, NULL);


--
-- Data for Name: content; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.content VALUES (1, 'system', '{"kind":"system","principal":"system"}', 'a2a35fe2925b9b16c34e619069b782461a1ed680a95a60d70eeb5ce5f88ce770', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'tenant', '{"event_format":1,"storage_format":5,"tenant_id":"tn_0WRT9K9E9QRP2XNSGSCRDR25M6"}', '80c1fb2b17e388888848afdb6b0f201a639c0a5d5b4b9896a20508935949f4dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (1, 'user', '{"kind":"user","principal":"u_AVNRRH49PN140VYG6ATDFQ0GZ9"}', '2e65a02d5a9dfbfdbe1261178efa70ede60623274485ffc7ad7887e3eb920c68', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'ctx', '{"now":"2026-12-05T02:06:16.549Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'f5d358b5df166ac63be651c3334553134239073ba386c894a530720026e26ae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'draft', '{"base_version":null,"slot":"household","tables":[{"description":"one row per expense","fields":[{"description":"the day","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","name":"amount","type":"integer"},{"description":"what for","name":"note","type":"text"}],"kind":"base","name":"expenses","time":{"field":"date","type":"event"}},{"description":"a monthly budget by kind","entity_key":["kind"],"fields":[{"description":"what the budget is for","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","name":"amount","required":true,"type":"integer"}],"kind":"base","name":"budgets","time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["origin","external_id"],"fields":[{"description":"the app","name":"origin","type":"text"},{"description":"its ID there","name":"external_id","type":"text"},{"description":"how much","name":"fare","type":"integer"}],"kind":"base","name":"rides","time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","name":"note","required":true,"type":"text"},{"description":"the expense refunded","name":"expense","ref":{"table":"expenses","target":"row"},"type":"ref"}],"kind":"base","name":"refunds","time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","name":"day"},{"description":"the sum","name":"total"},{"description":"how many","name":"n"}],"kind":"derived","name":"spent_by_day","rule":{"sql":"SELECT date AS day, sum(amount) AS total, count(*) AS n FROM expenses GROUP BY 1","time_dependency":"bucketed"}}],"timezone":"Asia/Shanghai"}', '6445068c0f251c0434a5deb3094dc975f2eabd6b2db0798f06876a7f4497f1b6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'request_key', '{"key":"d455751c2e7b7e89c4af2e1f6ca235536cb158a90cfa310fea6735d8f5f54a11"}', '31c195c10382cfc42a1176470699ad16286cead172aa5885c62b53238725e3c5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (2, 'target', '{"creates_slot":true,"draft_id":"d_EHMXMPK39XKHS9BW"}', '9232fe73a4bad5dfee1339aec7b44aa0c0f5d3af1424f53ad75eac64c4e902ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'changes', '[{"auto":true,"change":"create_slot","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"slot":true}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t1"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t2"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t3"}},{"auto":true,"change":"add_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t4"}},{"auto":true,"change":"add_derived_table","class":"create","compatible_with_old_writes":true,"destructive":false,"target":{"table":"t5"}}]', '7693e6615a0b0b02e421cfc07d012ee09421e5b1c3597b0698dcf4214e131875', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'compiled', '{"compiler":1,"name":"household","rsql":"rsql@1","slot":"sl_14RAJWPQ92CATQTG","sv":1,"tables":[{"description":"one row per expense","fields":[{"description":"the day","id":"f1","name":"date","required":true,"type":"date"},{"description":"how much, in yuan","id":"f2","name":"amount","type":"integer"},{"description":"what for","id":"f3","name":"note","type":"text"}],"id":"t1","kind":"base","name":"expenses","physical":{"table":"t_t1_v1"},"time":{"field":"f1","type":"event"}},{"description":"a monthly budget by kind","entity_key":["f1"],"fields":[{"description":"what the budget is for","id":"f1","name":"kind","required":true,"type":"text"},{"description":"the budget, in yuan","id":"f2","name":"amount","required":true,"type":"integer"}],"id":"t2","kind":"base","name":"budgets","physical":{"table":"t_t2_v1"},"time":{"granularity":"date","type":"state"}},{"description":"rides from an app","external_key":["f1","f2"],"fields":[{"description":"the app","id":"f1","name":"origin","type":"text"},{"description":"its ID there","id":"f2","name":"external_id","type":"text"},{"description":"how much","id":"f3","name":"fare","type":"integer"}],"id":"t3","kind":"base","name":"rides","physical":{"table":"t_t3_v1"},"time":{"type":"none"}},{"description":"one row per refund of an expense","fields":[{"description":"why","id":"f1","name":"note","required":true,"type":"text"},{"description":"the expense refunded","id":"f2","name":"expense","ref":{"table":"t1","target":"row"},"type":"ref"}],"id":"t4","kind":"base","name":"refunds","physical":{"table":"t_t4_v1"},"time":{"type":"none"}},{"description":"what was spent each day","fields":[{"description":"the day","id":"f1","name":"day","type":"date"},{"description":"the sum","id":"f2","name":"total","type":"integer"},{"description":"how many","id":"f3","name":"n","type":"integer"}],"id":"t5","kind":"derived","name":"spent_by_day","physical":{"table":"d_t5_v1"},"rule":{"depends_on":[{"field":"f1","table":"t1"},{"field":"f2","table":"t1"}],"id":"r1","rsql":"rsql@1","scope":{"key":["f1"],"key_from_free_text":false,"kind":"group"},"sql":"SELECT \"t1\".\"f1\" AS \"f1\", CAST(sum(\"t1\".\"f2\") AS bigint) AS \"f2\", count(*) AS \"f3\" FROM \"t1\" GROUP BY 1","time_dependency":"bucketed","version":1}}],"timezone":"Asia/Shanghai"}', 'c164a334bccef6a8f57f9fc5675ada8d043b8582015cc9ea3b157a1509187961', NULL, NULL, NULL);
INSERT INTO public.content VALUES (3, 'target', '{"draft_id":"d_EHMXMPK39XKHS9BW","outcome":"applied","target_version":1}', 'fa6ee1f05c0a4cf9d5734b5c1d83c3277b70ecb45b44bb56dc1ea2d2af0f8480', NULL, NULL, NULL);
INSERT INTO public.content VALUES (4, 'target', '{"by":"auto","draft_id":"d_EHMXMPK39XKHS9BW","target_version":1}', 'ace33886637597b42742b302ac25eb50c4163a7b9b4484320ffd8df3654f2dfa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (5, 'policy', '{"auto_apply":["add_table","add_derived_table","add_optional_field","description","rename_unused","loosen_constraint","duplicate_keys","restructure_unused"],"effective_value_rule":"keep_current","high_impact":[],"policy_version":1,"rank":{"agent_inferred":1,"miss":0,"user_stated":2},"user_session_only":[]}', '41f24c1878d2f9158397f7d9f675bdff962fb35398d8e890b3c0189f76a21363', NULL, NULL, NULL);
INSERT INTO public.content VALUES (6, 'target', '{"draft_id":"d_EHMXMPK39XKHS9BW","rebuilt_tables":[],"to_version":1}', 'ca664bd0a8561cc43a1950f8447d048990ff1261bcad7b567bfdf5646551b251', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'ctx', '{"now":"2026-12-05T02:06:16.599Z","ruleset_version":1}', 'cfad02551d60c6137586ac95e04a34242793c6f2ad86ccf7780cb12c1b69bd38', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'name', '{"name":"sample agent"}', '0957e5e5000dc767fb05ce8147d97d2657ac9a78f515adbc977be857b71de0d1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (7, 'principal', '{"kind":"connection","principal":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', '0bd99df992e1ff9ba643020e777db339a59b81635c84acce2afe26e199b867b4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'ctx', '{"now":"2026-12-05T02:06:16.605Z","ruleset_version":1}', '280e2a8ad25b087c717744ee3b167aa055ee7236ea91584ac574fb32ad138bea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'name', '{"name":"another agent"}', '95f97e5914d91f1ab0571d876aed20feb5977513c223d29b3d6c4ecf9f84847e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (8, 'principal', '{"kind":"connection","principal":"ci_FXN84F518ASQVGAVFSED6MHZPS","scopes":["saveslot.read","saveslot.write","saveslot.schema"],"via":"token"}', 'b6bfea6dd14452886eafdcc7068ac5efbd32f6ccc8927fe901d72988dde6a6c3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.610Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '91efdff6cd0ef7a6cf47c2e467404c51d9072e08d513b42d0babdc9a7ac7272b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f2', '"45"', '2eecac45827ede372449b7bd78a82139db639d810ebce98caef91e5d1a2fe422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/set/f3', '"lunch"', '861315d6dc2fae3332121172cefb27dbbc4f45d0422d6c7a700e861baadf4f8d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_BVAB521EF7APFGYKGXG2S802VH","table":"t1"}', 'cf0f970953489dea8416b6c1846c195159afa0c8308b14b4740c7190627ef489', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (9, 'request_key', '{"key":"b18539cc16d6d21ac44718e1b1c32b12be16fecebde4af540ec6ea691d70e41e"}', '3d730d090c0a57a022ccebf3112563cfcadefc1a5c3fd9d63ca2af6490a1ed4b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (10, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_QWRTCCSZHGAZ1V44"}', '7e39ab5ca7c7001a34d0a08dfa6ca23781e7a99790df89a5d05566995fe221c1', NULL, NULL, NULL);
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
INSERT INTO public.content VALUES (11, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_BVAB521EF7APFGYKGXG2S802VH","sv":1,"table":"t1"}', 'c914048e8695f51689986c5506fe034af3720ce9638c7726442735f81516f925', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'checksum', '{"checksum":"47747ef5d44f61b2b8d2bca0722b3bccbd836a4860e44353c624370fb2e57386"}', '527f6e06439803548234e5f825f437597b39c7ff2a494893e5c624bef97bfb98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'key', '{"values":["2026-11-02"]}', 'cc51a7db3e7d0a58c48bf5231237b844def245dd03281bd3f72ded939cff012c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (12, 'target', '{"emptied":false,"partition":"p_BNEQD658MPFMPDQX","read_pos":11,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '9e964df7b8e9b2195173a04453e9e4b0d146684e20f0fa99841ae8a8e22b75d2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.640Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '55383aabf2489947d0cc0240d8b65cf60982a9555a9ed58b02073bee47192abc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f1', '"2026-11-02"', 'bb1de3879fc3904da5b8b20834d8d58eac44c618f8305a7357557ae506daf77f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f2', '"30"', 'f20e4586c63ba3b2c06a97c4e585acea4a2977c3d8d81dc2d1f2275439ad90a7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/set/f3', '"taxi"', '7a064c2491cc802c8ed3d43507560ab951779574b21991954294405e57be3745', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_PYS61TYM2PEPJN5YMY1960HY6T","table":"t1"}', 'd16d0df00602255e3a4d85d75a7561ea9fabab6ebf433932e2e20eed066919ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (13, 'request_key', '{"key":"0814f3bfb564a413e60b9f1f6faa5afa13cba4bd9506c190bfebc5777708b0b9"}', 'beeda5a0bb701de50c5be9840a733c5d52cd6f44170a02054429d8f66ffbfa6b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'request', '{"intent":"insert","set":{"amount":30,"date":"2026-11-02","note":"taxi"},"table":"household.expenses"}', 'd9e9ed8dd8d23adf88d6185adafe2254e272a0ecd451d4e2f45bce543f3bfada', NULL, NULL, NULL);
INSERT INTO public.content VALUES (14, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_AR2YBDJJ8JNDNPTS"}', '16ab37b8bb94177051eb3dff058a028db30090cb11e70b0b921cc79752d5bc44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f1/0', '{"status":"applied","value":"2026-11-02"}', '96a119bb0a7bc53bfaa2b66ba49a944c8959ef63f8218c5af954c7f093c803a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f2/0', '{"status":"applied","value":"30"}', '1712bdc8cfafa74ec9f72dc98448d3d1c62b78b6a7e3151d98154cd62872d59e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'fields/f3/0', '{"status":"applied","value":"taxi"}', 'ca8af995f357da958ad27752fa8f8064ea0cccc9ebbc49097f1b971e69a186d4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f1/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f2/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'literal/f3/0', '{"segments":[{"result":"na","source":14}]}', 'e05b307243777b6813b055f65fdf8e07b3fc003f3f4cfe5c8d252c266a522d97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f1/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f2/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'sources/f3/0', '[{"kind":"value","source":14}]', '0c2e432acf8d5e0ebb8b3ccff0fa23f57b1788d2c11a8b7dd55c5a4df69c37b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (15, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_PYS61TYM2PEPJN5YMY1960HY6T","sv":1,"table":"t1"}', 'ab8090ddb16ae1d527732fa7ac758a16f9f655eceaf998cf3379f8c0afeee0e4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'checksum', '{"checksum":"02cfce4fdae133910f70340dd233e8f0bba42d37f0c5d998442390dfdbb426f0"}', '8466d6b60445e9f1e7b0d5a4efd5d66ec181a0111ebfbce9da69eff2891cc0b3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (16, 'target', '{"emptied":false,"partition":"p_BNEQD658MPFMPDQX","read_pos":15,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '677a60b0c9fbc893485ec031f6cf2198f692f071f8c819d0e687575d9896d9ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.655Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '5dcdb5eb83ad7d98a618f05e46fa33c0bcf6c5b14c14b400695234f43fbccf15', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f1', '"2026-11-03"', 'd658e2a3b5597fab6e1c619fb80cdf08d37763c2d403667798cddcf65eeccb97', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f2', '"18"', '0234a350f4d56ae45c5ece57b08c54496f372bc570bd83a465fb6d2d85531479', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/set/f3', '"coffee"', '0f52baaa23b045e196e5c8bffd06442c98eca166ca9d77582ce939d5f1b67a7d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_F3WA8ZN5991V88218C2ZGMGRQJ","table":"t1"}', '835ff1a3147007bfdd7815202383b0faca5159b94bcee410da25465ce33826be', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (17, 'request_key', '{"key":"8bbe4d21e7212eac589270ca617df12b83877d8a7ca46a4d87418ac181c3852a"}', '753a48ed86e224a9bbb8d8c11311a3f456074735aca343b77c63a4560858c99f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'request', '{"intent":"insert","set":{"amount":18,"date":"2026-11-03","note":"coffee"},"table":"household.expenses"}', '6da0ef3e89920647fdb115c80b2a013c88124bcb6196612e78670c5eae4d9692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (18, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_Q1ZHFFW6NA5CVAJM"}', 'a35323550620ea69c13b3f908d3ae62b14e9bb7bee548ce781e66445bac7f165', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f1/0', '{"status":"applied","value":"2026-11-03"}', '54dff293fa73477624b85fd869155a45261fa9df38233ae3c67233b985538f91', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f2/0', '{"status":"applied","value":"18"}', '751b79871b4d159bc5c227b5a148469189fbce2f626be069f2569073af35daaa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'fields/f3/0', '{"status":"applied","value":"coffee"}', '24ee69f41a25745b6cdb4e2910f9a6041cd302067b02f167fdc0e0e95f137c02', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f1/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f2/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'literal/f3/0', '{"segments":[{"result":"na","source":18}]}', '4a58ed960a93a8baf068beb9c9dc53968928ddc2e4c32292bb87467a49116653', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f1/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f2/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'sources/f3/0', '[{"kind":"value","source":18}]', '319b9de0cbecc6b80f3925d4ca8167b0a3934443f98d4627237125576b1ae684', NULL, NULL, NULL);
INSERT INTO public.content VALUES (19, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_F3WA8ZN5991V88218C2ZGMGRQJ","sv":1,"table":"t1"}', 'fb21395b3886c92f82c93228530b73b4135effef1fc8fffe80e8d65d73be4ce9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'checksum', '{"checksum":"2fdb99b9e376a0eeb9374c90106ded3f433d35bc1a11400eea77fa992ffc1b74"}', '2b6486c5a4c6121ac9f7a151dd594635971ef3202c83a53472eee255f03746ef', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'key', '{"values":["2026-11-03"]}', '197cbb7c11daaeba4de02e882703c19e248a409995fb839b5ad392c09d93f8dd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (20, 'target', '{"emptied":false,"partition":"p_R7NF3HN9HK92SJ11","read_pos":19,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '56f2e16e624f4b1e5f0d3a8b881e916245330b359f364bb32f244740b9aaffd2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.670Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '579795aebe9ecdca29f019c2c8854b3b68a3b700b23dea1ab189ca325645620d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/set/f2', '"54"', '6ce1ced1ac1f56f8cd7ee5c55d117fe99c805b89a603e36c41852fea49853068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'ops/0/target', '{"intent":"correct","row":"r_BVAB521EF7APFGYKGXG2S802VH","table":"t1","ver":{"basis":"explicit","current":true,"op":9,"restore_count":0}}', '773eee4062b4f3006c37813b67ca2546aba40c870309b02d3fddcb8f5b0d21fa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (21, 'request_key', '{"key":"2aa2753f88b8f4834c6314822070cb029cfd0eef48e8aabaa7962d4f894fc418"}', '14e60a85cccbcfb5e58f7d314a5918bb4a8b7c2bf252767690d7e71aeba24a0c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'target', '{"kind":"user_message","level":"user_stated","source_id":"s_DZJRDPPYFADER948"}', 'a6c124869e147ef1744d826d3b63bb31885a735b03755ed47bd2c69c76a59e25', NULL, NULL, NULL);
INSERT INTO public.content VALUES (22, 'text', '{"text":"sorry, lunch was 54"}', '09db22c6ce9b888483906e0876b820f9021653c803cd9a16790a11f4e740081b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'fields/f2/0', '{"status":"applied","value":"54"}', '3066d5922eca1709cab4c55d047596dc085c9289eb0e69902f10bdafc414ee89', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'literal/f2/0', '{"segments":[{"result":"hit","source":22}]}', '4f71b5712c5b41e18380034068b347aebb77c5689a10fd56ecdb06563ff837e8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'sources/f2/0', '[{"kind":"value","source":22}]', '6dbed4dff6a4840169d6cfbd4eb235fde4756a6ffdd1b298f89c0adababc0022', NULL, NULL, NULL);
INSERT INTO public.content VALUES (23, 'target', '{"cause":"request","intent":"correct","op_index":0,"row":"r_BVAB521EF7APFGYKGXG2S802VH","sv":1,"table":"t1"}', '23a2ec35a038375c39d747f7b45795acb2950d809df5736ec2c445caf33dd0e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'checksum', '{"checksum":"3eaa57f629c2a16acdfd512fb6ff4bec8d27f9ae97841034db8e35931425ff82"}', '39adea92dc1a7ba45beaca0e29d34ad976f8b8c60620a2631154d90778de98cb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (24, 'target', '{"emptied":false,"partition":"p_BNEQD658MPFMPDQX","read_pos":23,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'f229793ba75188a0c594f3435faec82dbbfd468ce6311bbbd3ce092ee23ca27a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.684Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'b88543190c5604e781a2fe830cbd39b54b1523201c54e421a6ddc9a5fdeb6aa9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'ops/0/target', '{"intent":"revoke","row":"r_F3WA8ZN5991V88218C2ZGMGRQJ","table":"t1","ver":{"basis":"explicit","current":true,"op":17,"restore_count":0}}', '5e100dc39c3fe5fcfd00a2479304f1eafae568240de3f0b964881a6f6a6553a6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (25, 'request_key', '{"key":"2398c24d3dfa70dc6a91238072f245ac777bf9d329cba1b382ff9908ab4e92e4"}', '98f821cf8fa94cd650bb4ec2a0486cf326aad65b7e48edac74d632fc597fea15', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'request', '{"intent":"revoke","row":"r_F3WA8ZN5991V88218C2ZGMGRQJ","table":"household.expenses","ver":"v17.0"}', '581fc8b3c21e601f8658cdaf98ea8099704e1066bdf4433bd64a1cab2b689d98', NULL, NULL, NULL);
INSERT INTO public.content VALUES (26, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_0CVSW64SZ174KF4T"}', 'fa72919353c15d1d426241d81dd542ba87ef6d5dd5b9a208457dfa937acb5772', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'op_sources', '[26]', '9cab0519f56f13acec86572516e8ebe7b99aa40011ec3171c9c8af90c08cae7a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (27, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_F3WA8ZN5991V88218C2ZGMGRQJ","sv":1,"table":"t1"}', '459985ea647256388ef9262db6cfd1824870e5e55a4c1086c9d8e78d5ba946c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (28, 'target', '{"emptied":true,"partition":"p_R7NF3HN9HK92SJ11","read_pos":27,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '6ea17575ed495cff4d40c27a462a47cc92640f8d2742b6ca8d6e25f178dcf6a3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.698Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'fe4e26433233410977b1f05b4e7f2610a370922f8d8f00f0a6d00f07bb6428f8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f1', '"2026-11-04"', 'ba9fc93c7ed70a8b525f0a62023d41e1344542f7d58b17385ccc81443bf5421c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f2', '"9"', '986b79d4b69dffb1d19836f47b27073d95bf55201b3385aceb7e0687a21d8667', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/set/f3', '"snack"', '176fabc59f5999b35a637537307adcad5b993e0c555bf86e403953b5bdd86a7e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_3ATZC151MS54W42831F6565SKA","table":"t1"}', '0c2bf8dbdd49e5967676fc26503baf906d977e236ad162eca13685a6b993fe4d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (29, 'request_key', '{"key":"7ce8c66a3ef0e71ceb0e590e026dddcd8a126974f8e49d7607b3890463095435"}', 'e80e70b6f8cf13ccc27fa9a6b1e2d102b3dfc84c48dd19bf131e1e86eb2701cf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'request', '{"intent":"insert","set":{"amount":9,"date":"2026-11-04","note":"snack"},"table":"household.expenses"}', '1e6e090a868923bafd27c360a50ab1d8bf00f4cedd7b02ccf64f898deee5a144', NULL, NULL, NULL);
INSERT INTO public.content VALUES (30, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_MJHZ9W0NQR6KHR46"}', '13587bc203bdf1b757f14c2a4477ffd08cee4c62686c521bc4c1a9f6ccbb3811', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f1/0', '{"status":"applied","value":"2026-11-04"}', '44b6698d9440c789295afb873b3ac44d7074d41b719e4df1a846a31176d561ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f2/0', '{"status":"applied","value":"9"}', '61a0d6511cffcfb500d40f4e295289bdaef54675ed7241046e86da526085d56b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'fields/f3/0', '{"status":"applied","value":"snack"}', '79e9d32653ca14f4fdcec42e8e4b56080f01c897eeec3b97c1e7f22fc968a812', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f1/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f2/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'literal/f3/0', '{"segments":[{"result":"na","source":30}]}', '7af69cfa023aa24d18ec68e07573f47a474e1d13da839998df0e1c363cf6f334', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f1/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f2/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'sources/f3/0', '[{"kind":"value","source":30}]', '75e656324aefbcea4bd4431d6f5bedfcd073b73471966079df82048672fc3d66', NULL, NULL, NULL);
INSERT INTO public.content VALUES (31, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_3ATZC151MS54W42831F6565SKA","sv":1,"table":"t1"}', '3c4680411f2b4fd04dc01d314976270329584313319a7e47eaf98bad5376f12a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'key', '{"values":["2026-11-04"]}', '604bbd9e49c4a6737a3e5339db270d2778e5ed0ba7e814c136b4310d52da0b40', NULL, NULL, NULL);
INSERT INTO public.content VALUES (32, 'target', '{"emptied":false,"partition":"p_6C9HJPMDN5ANKXW4","read_pos":31,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'e0112cd9dd697d7e84797abbf9d8355508e092d490b16781e5defeaf8a33840a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.711Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'bcd14a22eab4a30df59af9baa9c76695ed26167fc51f92a15820504fba8cbaf7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'ops/0/target', '{"intent":"revoke","row":"r_3ATZC151MS54W42831F6565SKA","table":"t1","ver":{"basis":"explicit","current":true,"op":29,"restore_count":0}}', '0e7c82d203c1178c21bdbeb82ca048af2125183c3f7cdbcfdf96741ebe90e06a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (33, 'request_key', '{"key":"1edb523dd70ac3e418435489738eb574ebeb33ca6585f301c65c23b733f7749f"}', 'a86b2bbf943ee0c75b9e69ccaa43797e33dc1977757525bf59bd834877205a1b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'request', '{"intent":"revoke","row":"r_3ATZC151MS54W42831F6565SKA","table":"household.expenses","ver":"v29.0"}', 'b831f0499bc6a344ad28f1059534ab9642cbde2c80a0665e39648653c2252273', NULL, NULL, NULL);
INSERT INTO public.content VALUES (34, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_AK7E6Z3WGN76GNHE"}', '91b46d4db8393bcf0947172b089ba40e4f88244e05181f60e325266ccad17633', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'op_sources', '[34]', 'cf898e079ee71e303468636c3d556a4b0748b4d896c226e31cbdc1f1c20932e5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (35, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_3ATZC151MS54W42831F6565SKA","sv":1,"table":"t1"}', 'f6408b948ca34296f3e191a18ba105421302c45f0971aac429bf69f59492c101', NULL, NULL, NULL);
INSERT INTO public.content VALUES (36, 'target', '{"emptied":true,"partition":"p_6C9HJPMDN5ANKXW4","read_pos":35,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', 'd3983f28ddb369eb71cfd6596f70e7927ee69999b5fa761f3489caee7f97acab', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.723Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '8c969865999f5e5b7138e31faf53eb325a47e99235200684c2a401dbc5688068', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/revert', '{"include_later":false,"undo_op":33}', '79752873190e2f65f33153cf3fb49caa616976cd990b5b33a7504ff220add01b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'ops/0/target', '{"intent":"revoke","row":"r_3ATZC151MS54W42831F6565SKA","table":"t1"}', 'ecf29d9e0a224fb765cc7aca39b8d09dc4d4ef15ef7c4e5ff54339481e6a6597', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (37, 'request_key', '{"key":"146d54be49d3a6f65ff3d8d479a1a356e44f04cc1898609b268eeb7fe8e63370"}', '93c1132d0f9f7352da63635b08ea816d987d9fca29e70264eaccea1c7fcddbb1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'request', '{"revert":{"undo":33},"row":"r_3ATZC151MS54W42831F6565SKA","table":"household.expenses"}', 'f473f255766d91ce40bca8b0a699e759316017b99c6ffa554bb1ac26832b0044', NULL, NULL, NULL);
INSERT INTO public.content VALUES (38, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_M5HQSA96RBZFHVXZ"}', 'be16687ae820034f6bb0e620148421104f551635f1b5f603f7431cc0170d6d51', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'existence/0', '{"restored":true,"scope":"whole","status":"applied"}', '989e2e5071049ed6593c6ff63c96b6521f8c23fc8e1bfa4eb479dfb610f5a74f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'op_sources', '[38]', '3c2487b1e732eb168accd2f394b776519932cd77d5b74840e575428a0e87b71d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'revert', '{"before_op":33,"items":[{"event":35,"existence":true}]}', 'dcab9f5b1aecea8241e226a5962f39fff3421dc142c03c109ddf69dd08a2f9cd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (39, 'target', '{"cause":"request","intent":"revoke","op_index":0,"row":"r_3ATZC151MS54W42831F6565SKA","sv":1,"table":"t1"}', 'f6408b948ca34296f3e191a18ba105421302c45f0971aac429bf69f59492c101', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'checksum', '{"checksum":"352a37dda5548e17e41bc41d1faa41d33dfcf315b1b402cb40e86eb72eb109d9"}', 'f90a6949e3b50c947cbebb1eae26b3cd72eaadbef3fc613c8acfa2681db8358b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (40, 'target', '{"emptied":false,"partition":"p_6C9HJPMDN5ANKXW4","read_pos":39,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '664cd865260bd7bbcaaf1e184b495cfcba327125b5b3a2ed6b1d531019806367', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.735Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '99c75abde4a462f7552e0acd0c76cdabf9e52ee50de54f7f6d8bc3490f54fadd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/set/f2', '"32"', 'ca30de1c42bd3e0fdbeb7fb612cbf42e8e757b6948b7a51a67827df28b65107b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'ops/0/target', '{"intent":"update","row":"r_PYS61TYM2PEPJN5YMY1960HY6T","table":"t1","ver":{"basis":"explicit","current":true,"op":13,"restore_count":0}}', '2cdee9e27a6ca5927d0d5e389f4b871adf04e04b83812304ddcf1b31ce53588c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (41, 'request_key', '{"key":"a0f7589fd59488d9a458ef1f2041692a659f62a444f66da45b913175e1a683c4"}', 'c607749502cdc7dc8ee4ebc1e53b773ab5bcddce09eb84300e7eea8c8a2cfe11', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'request', '{"intent":"update","row":"r_PYS61TYM2PEPJN5YMY1960HY6T","set":{"amount":32},"table":"household.expenses","ver":"v13.0"}', 'b8beee4cd9c2a4d93fa1203b39d557fce6aab926e57314d33260655706fdf422', NULL, NULL, NULL);
INSERT INTO public.content VALUES (42, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_TRXB2ANHYY6B83Z4"}', '88037b8f8915e51d9638eb5523238b6daa8adb5f0f4d7a1c648aca54d3f010a1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'fields/f2/0', '{"status":"applied","value":"32"}', 'd01ac326febf20813c49818b031035331a6f1e7ded0b73a8b97106cec8d47823', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'literal/f2/0', '{"segments":[{"result":"na","source":42}]}', '1a687bdc91fa9ef800597fc2cd0f41c7108d749595bed18fb74240e3f9ea68ad', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'sources/f2/0', '[{"kind":"value","source":42}]', '3e7a7b48647625cc8a330c1532e3369fce25d168ab0f7550f5277aa9ece719ea', NULL, NULL, NULL);
INSERT INTO public.content VALUES (43, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_PYS61TYM2PEPJN5YMY1960HY6T","sv":1,"table":"t1"}', '9890b630dd79dbea889a05fe21639b22ef4e59c0f96afffbb2aa87683633d51a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'checksum', '{"checksum":"5aa3eee0bb3c73e7b833ae4779c454cd1706ac1c695777f62fbac858f284a139"}', 'a21a42a61794912949d594a6d2bf584300603cc131bfa770b320ee28bf982b08', NULL, NULL, NULL);
INSERT INTO public.content VALUES (44, 'target', '{"emptied":false,"partition":"p_BNEQD658MPFMPDQX","read_pos":43,"reads":[{"table":"t1"}],"rule":"r1","rule_version":1,"table":"t5"}', '2e1c22b6e628889ff533899a5faa72ffcf38f0f0b94cdcc40e9768429a416e0f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.744Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'c8dbd92d6ca945f51ff75dc1f2f9ce2a2f3a6468e8787ee2b0a1a8f9833c3ef4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/set/f2', '"35"', '4bf17f4cd842cc1812f81a696010ee962c1c6f4db784a26b47cfde3144db8ae4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'ops/0/target', '{"intent":"update","row":"r_PYS61TYM2PEPJN5YMY1960HY6T","table":"t1","ver":{"basis":"explicit","op":13,"restore_count":0}}', '1f01ae3ce0577e41adcc02302a923ae3f4ebc86c03179768a45df26322f9caa9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (45, 'request_key', '{"key":"a0799c888b8bba8cb3d843f1587be6092347f003f9094b4f5b03353af1ce2903"}', '8858c1f6625677482ed77a62aa409002b1061c14b7c2c0b63dc3a9ab6d35d9e9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'request', '{"intent":"update","row":"r_PYS61TYM2PEPJN5YMY1960HY6T","set":{"amount":35},"table":"household.expenses","ver":"v13.0"}', 'a5d41adbbd4e2c08a06686b34fc8df6801f2d40889708b5adba9744c73088c38', NULL, NULL, NULL);
INSERT INTO public.content VALUES (46, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_4E458VVR7G8X5PFW"}', '6cf9605bc3ceeee0cc6080bba8c863f871a75dcaeca7e175369f438ef13e3d6a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'fields/f2/0', '{"status":"candidate","value":"35"}', '0a46b36e4a8dcb521e89b693b64fb7ed71b710c7c253e001ab2d859ae7e6c13c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'literal/f2/0', '{"segments":[{"result":"na","source":46}]}', 'ec9a7df5f7d36e2816c86bda732347207da16137a062374518ad63eab7918133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'sources/f2/0', '[{"kind":"value","source":46}]', 'b073fca649b906c9bf85d19138aa9815cd7bdf17d1dc4c51b535ded225066ef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (47, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_PYS61TYM2PEPJN5YMY1960HY6T","sv":1,"table":"t1"}', '9890b630dd79dbea889a05fe21639b22ef4e59c0f96afffbb2aa87683633d51a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'candidates/0', '{"cause":"stale_write","deps":[{"event":47,"field":"f2","k":0}],"event":47,"intent":"update","items":[{"field":"f2","k":0,"value":"35"}],"seen":{"op":13,"restore_count":0}}', '065fc524c2f0fbb871cfbd39e9ee0066e0b87479a0bff27648841667910e752f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'current/0', '{"deps":[{"event":43,"field":"f2","k":0}],"field":"f2","op":41,"value":"32"}', '0c88032ef80c150050b77d11b9327972c67ab4ea3a6fbb5b5b8949dc6ef4dbb2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'impact/0', '{"deps":[{"event":43,"field":"f2","k":0}],"kind":"reverted_write","op":41}', '781a112cf029985289bd07f26a2dea668fd6e9323c41b08e9dd99a5e79592e45', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'previous/0', '{"deps":[{"event":15,"field":"f2","k":0}],"field":"f2","value":"30"}', 'fae62666626a12c8b83c7a340e9588ee0da9a0d3a64b6136433e8578e60f82cc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (48, 'target', '{"item":"pi_X4N4262M3P5GR0ZS","merge_base_op":13,"origin_event":47,"policy_version":1,"reason":"stale_write","row":"r_PYS61TYM2PEPJN5YMY1960HY6T","ruleset_version":1,"table":"t1","type":"conflict","unit":["f2"]}', '7bb456677fef4f8534432030c873dccdfcd166ca8013142c0c782bd5bba220fb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.754Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'fef37587af4cd8b16ab025f35365c09e06528bcffb553591baf5d1a1b1d0d9a9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/premises/0', '{"fields":["f2"],"range":"whole","row":"r_BVAB521EF7APFGYKGXG2S802VH","state":"current","table":"t1","ver":{"basis":"explicit","op":21,"restore_count":0}}', 'bdd0a398cc3d66ca7f1e7a97444ba2e1e052faec7a0af5600345424985e6c7e4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f1', '"half of lunch"', 'c41224c57a8fe82b0d2e8c579ce6599dedf399a406007932a8013d383f495748', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/set/f2', '"r_BVAB521EF7APFGYKGXG2S802VH"', '5ffd6dc13b5b7109d9faad63a0b10a948b7a37139304e54cad4bea1aab53b06d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'ops/0/target', '{"created":true,"intent":"insert","row":"r_N6104Z5A3JB5NX2BFKNCBWTDNC","table":"t4"}', '42addfc6f807a4693cbf04dbd50eedc853540d8c545f2b13a4f3f8ee1f7604a0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (49, 'request_key', '{"key":"7a9155373c178d966117ff0066cf2ba416eb0a444c34809728b754b34625236b"}', 'd4e28043edfa88633baf18ca92627f63107b5598a1b7fcdbb70e876eccc8cd38', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'request', '{"intent":"insert","premises":[{"fields":["amount"],"row":"r_BVAB521EF7APFGYKGXG2S802VH","table":"household.expenses","ver":"v21.0"}],"set":{"expense":"r_BVAB521EF7APFGYKGXG2S802VH","note":"half of lunch"},"table":"household.refunds"}', '8ed2332fba3ef98526dcd63568569f17c8e6382e98f9c65f9136753375cbc133', NULL, NULL, NULL);
INSERT INTO public.content VALUES (50, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_BVZ0X629M95CZDMR"}', '5562a82434f383114c167cbdd216ea633cedf20dd65c45f8276c259b018a3efb', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f1/0', '{"status":"applied","value":"half of lunch"}', '6731b651c19eec0bf119411356eedb0d936803628773af9b41f5c8023511d907', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'fields/f2/0', '{"status":"applied","value":"r_BVAB521EF7APFGYKGXG2S802VH"}', '77dc1bb23dc9f6b0d2a97cba64ee92934c6f7c22d020c51adddd79385f05639b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f1/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'literal/f2/0', '{"segments":[{"result":"na","source":50}]}', '47b1956d41eaa447fffc4d8db1ff7cdb9186a0bf686582c5531d51a398c87729', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f1/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'sources/f2/0', '[{"kind":"value","source":50}]', 'cd8ffd1b682a43ec63e90b2f0816a49abf4870fae625151a8e201616ea0c273d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (51, 'target', '{"cause":"request","created":true,"intent":"insert","op_index":0,"row":"r_N6104Z5A3JB5NX2BFKNCBWTDNC","sv":1,"table":"t4"}', '3297d0bc88e9f8184df4a8e903b3814217047ccef5cf60676ca6324ddaa97df1', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.763Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '3f952313d4d222db01de81227eb4fc48b1a54dc82ac7a97ec8cff21f9f1022a3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f1', '"food"', '90960c7a6145a97cbb09d6478535c2b31f76050310286dabe9ae2463ee003850', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/set/f2', '"5000"', '804856326d54d734f3b3212c16f6eef4ed73817278ad5262df1c40fc895feaca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_Z5JBAKJEWDHW3VEKX3DKP21C3X","intent":"update","table":"t2"}', '947a0afad2692e0f73cad66d18e3609702a98179288f8036c6dc94673a3e8be0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (52, 'request_key', '{"key":"db414fc9e22fa7c01fcfeeaf14c64d423faa3ef6b28cf6a86eaccf19b4787574"}', 'e90c3136d19bec5ef74ed5e8e55f15061e50e8fba6440ab4743498c6c7680aae', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":5000},"table":"household.budgets","valid_from":"2026-10-01"}', 'e8c41a2624b6b6a263306b0402ba6c0950daa36a0e9f1dc65ef3082e621faa1e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (53, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_ES1SND7QV2K49XM7"}', '883f484fc2e84a3ee28e768f095fe6c350089267871f64c5d2d9acdb8a4bea14', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f1/0', '{"status":"applied","value":"food"}', '3ce851fafc17dadf27fb8a73401c468b44acda2ff106fc54a0c477d259dd9fb7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'fields/f2/0', '{"status":"applied","value":"5000"}', '0b0ab42381e2bb4d2859ec1864e72f7807787fd2bad4a716a2874538ba39f214', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f1/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'literal/f2/0', '{"segments":[{"result":"na","source":53}]}', 'b82e3ae156e1b50b66bf59d1eb89210ade76c884a0f4c0e8a77ece34fafe938a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f1/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'sources/f2/0', '[{"kind":"value","source":53}]', 'b863cc4850ac41d72e8c726892506c422beb9b9afad12203c31d774c5e150d73', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'target', '{"cause":"request","created":true,"entity":"e_Z5JBAKJEWDHW3VEKX3DKP21C3X","intent":"update","op_index":0,"sv":1,"table":"t2"}', 'de505fa8d36afa83cfc077b6f06393a840770dd6a0244228957db4242f81c18d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (54, 'valid_sources', '[53]', '17673dea3b100a600846ee04777d0c0c2379258f5b5cb1757f7a36f4956a6c41', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.773Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '0c67fa3ae8ed36ef56b065dab4e2dcb4852477a31741fe45d148be29a8f31662', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/set/f2', '"4000"', '91197d7b81dc27b9b94cf890932114c5ab712da496885ba5cc01ee4617bfaae0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/target', '{"by_entity_key":true,"entity":"e_Z5JBAKJEWDHW3VEKX3DKP21C3X","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":52,"restore_count":0}}', 'a81b49d24fc45a4ffeafab7a4d9c402d429f3cd20c1ea78212fae9cf5ca42001', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-11-10"},"to":{"mode":"next_change"}}', '7c600349a954d222ff1f1271eaa0a9c540445c22d7e96a9a016d8d264664137a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (55, 'request_key', '{"key":"a877f3f1a0ceb6dbfc39ea8c506b0d672b0a8cadc208a8ed9c30cae643e08077"}', '9e9fe3f15c6c11ec8b95090a384c83852033fb1ee7a3327b5aabfa58126d291b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4000},"table":"household.budgets","valid_from":"2026-11-10"}', '6de8c7b6772863dbbc50ebe46df7d75ea76e1602bc6d40942a71951ee91c85af', NULL, NULL, NULL);
INSERT INTO public.content VALUES (56, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_AHG26DFG3B4X3AVR"}', '590f7a3896dd7347eaacc5cc8662e8d5bb1f7459dbba462e589a8da19ada73ce', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'fields/f2/0', '{"status":"applied","value":"4000"}', '8e23d82c7ddbe448c60657d8ef710ec0874d39aa72be68e930cab31f55ed2c3c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'literal/f2/0', '{"segments":[{"result":"na","source":56}]}', 'b903cb2ddcbb0e12413687f6058f52d2b871ebf7330699e026a4a5a316848009', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'sources/f2/0', '[{"kind":"value","source":56}]', '593e1a291dbc0675ec506bfa03f88dc9ca033e93fa172bb081c78882c74de2c0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'span/f2/0', '{"valid":{"from":"2026-11-10"}}', '3b11f29fa3cdd8a4f4128418a46b42c472731a46787965a030d57bd4bc9016ee', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'target', '{"cause":"request","entity":"e_Z5JBAKJEWDHW3VEKX3DKP21C3X","intent":"update","op_index":0,"sv":1,"table":"t2"}', '69ae3b44fcad882de44edd26eac534ef8c69c4616267cded4c0f3415683afa16', NULL, NULL, NULL);
INSERT INTO public.content VALUES (57, 'valid_sources', '[56]', '0494aeb56d68d0683dcdc2856752cd331cb1a9112b239e9a529519dbe29e3e63', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.782Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '0d4d523de5588885ea998bacf6066ec7848e57521addc0835b0b0a5550909d92', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/noop', '["f1"]', '6dbd1ae38d591a1d8818e127651ac0a0c7f78f1d180b0aa1aefb82008c3b0758', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/set/f2', '"4500"', 'bf1ac8b2c5a894f0bb4ebd1fb15ab12d2c6a92bd0fe856d165f96705ef3bd2f5', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/target', '{"by_entity_key":true,"entity":"e_Z5JBAKJEWDHW3VEKX3DKP21C3X","intent":"update","table":"t2","ver":{"basis":"fallback","current":true,"op":55,"restore_count":0}}', '6c91063c33083d15b55978bffcfde0044b3858c36a1b0d69b8bf4495c7bfe23e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-15"},"to":{"mode":"open"}}', '5d334a626a7551e0201ad822cbaca0e27e317959d36d6fdbcbf24f69dc964360', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (58, 'request_key', '{"key":"36a0993e6a865a0607960f5c9bb8bbcf3bbc864ba236119c64a860d69e4d4735"}', 'd7b5cfd682c2106bbea4967c5b3728da5e3856b9af1d946dec432e2b45293347', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'request', '{"entity_key":{"kind":"food"},"intent":"update","set":{"amount":4500},"table":"household.budgets","valid_from":"2026-10-15","valid_to":"open"}', 'c5d2dd03b95734ba4f02adf9455032dc2b9ed7da85f1b4e9b380424b0cadfa96', NULL, NULL, NULL);
INSERT INTO public.content VALUES (59, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_RG95QT3AAQFT7R71"}', '7fd766d294022026cd698feea62c6fde1092c63b292cdf117d31d9ddd9864055', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'fields/f2/0', '{"status":"awaiting","value":"4500"}', 'f288797fe8e450502df4528235299c293b805ae7d783357cf4b339617a2c52c6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'literal/f2/0', '{"segments":[{"result":"na","source":59}]}', 'ef6f298ec294bf8b4ed2361ce3505c6bd7a185b4f16a066d5e0b80387b7f5db4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'sources/f2/0', '[{"kind":"value","source":59}]', 'ee85e2dc2bc2423f1d88a9ca67df8394e495c9665b1425dce963b25eff9c454d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'span/f2/0', '{"valid":{"from":"2026-10-15"}}', 'e6c0c70a14cb53d847c607a85603c051efee5a3734f0fb019615c85467cf1daf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'target', '{"cause":"request","entity":"e_Z5JBAKJEWDHW3VEKX3DKP21C3X","intent":"update","op_index":0,"sv":1,"table":"t2"}', '69ae3b44fcad882de44edd26eac534ef8c69c4616267cded4c0f3415683afa16', NULL, NULL, NULL);
INSERT INTO public.content VALUES (60, 'valid_sources', '[59]', '8f332db1356cb4786b468baab31bd75565bd751de9d984c92f9defbcc3ef172d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/set/f3', '"12"', 'f9cacf3cb91a12e03bc4546834f95a50a4c5fe02276ac260148ea9296c442d39', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '8073ae020c7890dea4e8000244d5f09095bed94efc3bbb260e09d99fccc843b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'current/1', '{"deps":[{"event":57,"field":"f2","k":0},{"event":60,"field":"f2","k":0}],"field":"f2","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', '12f8ff850df0f03ec83a43948411596d07d4044c5bc8f5519f8b066d63952ed7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/0', '{"deps":[{"event":54,"field":"f2","k":0},{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":52,"valid":{"from":"2026-10-15","to":"2026-11-10"},"value":"5000"}', '521fcc9f665137202a0ee51b79c5fe138d455d5d84ea89ce907809f9818960d3', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'impact/1', '{"deps":[{"event":57,"field":"f2","k":0}],"field":"f2","kind":"overwritten_segment","op":55,"valid":{"from":"2026-11-10"},"value":"4000"}', 'e2fe93e6bad541bd07dd7dc8b01c7c127aa53b6706e4e1e6302bdb61f0cf1afd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'proposed/0', '{"deps":[{"event":60,"field":"f2","k":0}],"field":"f2","valid":{"from":"2026-10-15"},"value":"4500"}', 'f6faa8aff2ad990c5fd52f61ef4b8d9cdf80e7d8aac5f2ffc3f249a0100f640e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'scope_valid', '{"deps":[{"event":60,"field":"f2","k":0}],"spans":[{"from":"2026-10-15"}]}', 'f698a8f359bb795e6eecf79a199215ba88cfb1957109b0749c970a193722b048', NULL, NULL, NULL);
INSERT INTO public.content VALUES (61, 'target', '{"entity":"e_Z5JBAKJEWDHW3VEKX3DKP21C3X","item":"pi_XGWT2SBW6JFTYEBN","origin_event":60,"policy_version":1,"reason":"overwrites_change_point","ruleset_version":1,"table":"t2","type":"awaiting_confirmation","unit":["f2"]}', '10b41a1f92f9de4d549f59e028d7d5a9f4760ddf387f6882bc915313acd45a3e', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.793Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '889f1d6eea36ae350ddea52d66014952f78905181712c3016bebebaae820e5d0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f2', '"k-1"', 'f613e2ddb1ed1aefc2d87a1bc773c3a3e671f40809ffe8875486d58482e5259a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/set/f3', '"10"', '536549599ec6c3b859cd3970025779a13d061783c73e663fea7f963e98379aa8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/0/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_S472AP9F3WPNRZNJ0P3SAFD752","table":"t3"}', '6150eaa4d5981aa2e047f97665835ddd903eefc648213f2580688415f91c8bc7', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f1', '"app"', '4e5ef144c51cd25230c144c3e1d8e842b9860b7a3cec2699d4e24e6517fc4b20', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f2', '"k-2"', '242ae761454b02109f6b54c9077c298d68e7e96cf0087859efa80e54073f77aa', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/set/f3', '"21"', '6f8f349216adc47cfd723001f3dfbfc11179e1b36c31ce51c85056026f3d85b9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'ops/1/target', '{"by_external_key":true,"created":true,"intent":"update","row":"r_J1BHVY37Y38A6K1SJ5AHEQ93J0","table":"t3"}', '57c292b425f083d86c7b8cf1bd7f5418987c7ed24f5d4037fd0ae89385530523', NULL, NULL, NULL);
INSERT INTO public.content VALUES (62, 'request', '{"op_count":2,"sv":1,"sv_basis":"explicit"}', 'e0cec6f32835f484f2a07b4776a1164f5e0b3d4ad918e86e9d189d29fce17780', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":10},"table":"household.rides"}', '602bd852c41aaef9948bac4e79a237bad5b2c4ee7f721a2a8e6d4f5b741c490b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (63, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_WFS6331KH8NQ3CW9"}', 'd8743452b7c742bf42b5cdb58728d81eedc7223332371e0e098268c19e23387d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'request', '{"external_key":{"external_id":"k-2","origin":"app"},"intent":"update","set":{"fare":21},"table":"household.rides"}', '9070f120653e01cb1fdfa2c01ae8d9c0a844e997d9435b4f4ef900dd4ab4476f', NULL, NULL, NULL);
INSERT INTO public.content VALUES (64, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":1,"source_id":"s_0H8HFZHR1BPC0MPQ"}', '48eb4902b064be738c45f18aa5e5c1ba1697132162f7feafec381faac3be2c7c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f2/0', '{"status":"applied","value":"k-1"}', 'f1b5335622ffbf0c57f3cb8d1242f129d57eec003bddfd855a7ed1c5a204a1ca', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'fields/f3/0', '{"status":"applied","value":"10"}', 'c5d6a3109242c147dbe9c262ab4ffa606fdb23aeab545dcd9f6edd4229e4746d', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f1/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f2/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'literal/f3/0', '{"segments":[{"result":"na","source":63}]}', 'e0841b0f39d829865177ccca851114fb9e7a5f13ced5e90f3d3327678303633a', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f1/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f2/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'sources/f3/0', '[{"kind":"value","source":63}]', 'b3dcee24b53b92ebf82de486dc7e1f5721207475796e39f5ccf7c765c022c434', NULL, NULL, NULL);
INSERT INTO public.content VALUES (65, 'target', '{"cause":"request","created":true,"intent":"update","op_index":0,"row":"r_S472AP9F3WPNRZNJ0P3SAFD752","sv":1,"table":"t3"}', '460f5cd42462fd954de7b54c6f5ec02ed18ed27f828cf77278a0f8dd62704272', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f1/0', '{"status":"applied","value":"app"}', 'c0f87af78708bddb29d36c257c2d3a389a9a16d6077ecd1f72132e2c36458a46', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f2/0', '{"status":"applied","value":"k-2"}', 'a00fb3f1544a5603c809d0f2c45478c13646761f47ee0ae70eceacfc5973e616', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'fields/f3/0', '{"status":"applied","value":"21"}', 'db2af3002b6b171e6a8ddf6ac2b6b0d0afbeaa88d898be80c8493e77e97a47fd', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f1/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f2/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'literal/f3/0', '{"segments":[{"result":"na","source":64}]}', '33c84a6f0c71d09e6d7804f71b7e8a38bbd3ff78740063cb982ad2858f322260', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f1/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f2/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'sources/f3/0', '[{"kind":"value","source":64}]', '58b096f741dec54695b0d08a032222f771639c9bcb2dd1fa941aa16fd6baade4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (66, 'target', '{"cause":"request","created":true,"intent":"update","op_index":1,"row":"r_J1BHVY37Y38A6K1SJ5AHEQ93J0","sv":1,"table":"t3"}', 'b3852803d9b69f1a7f9e8fc2b5d4399754831d1b447f44fe565de4729005d798', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.803Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'bdf0b75e4c2c013307c7fb08f267d1b7126e824b0d440622bdb07217b48638a6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/baseline', '{"f3":62}', '850f6f2f9e33426a9e5b1b478f780ef8e999f86ad52151a509a7c4f9f7864a44', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/noop', '["f1","f2"]', '8fd6f2004d3e89f6c04b595c49979ed48da7f355575a31f9ae6a2456b6c9bca4', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'ops/0/target', '{"by_external_key":true,"intent":"update","row":"r_S472AP9F3WPNRZNJ0P3SAFD752","table":"t3","ver":{"basis":"external_key","op":62,"restore_count":0}}', 'd9345a6ee4ac2776dd287ec4b137db2648658c0bdf57a4c446415fd061876ae9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (67, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'request', '{"external_key":{"external_id":"k-1","origin":"app"},"intent":"update","set":{"fare":12},"table":"household.rides"}', '78ff3623de3e1aca1b75daff2eecf8abd849fec8d2acd8cfd01d39fd79dd241c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (68, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_835P0CTYGV8YQFK1"}', '6435ccd97387fc0ff943eb97aeb00a0665a142f6cb65387bc9ec2079c06afef9', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'fields/f3/0', '{"status":"applied","value":"12"}', 'ea590704ad6cb667a1c44e5aee91b061a120ea192f3fb3d6c64f11c2ca83fcf8', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'literal/f3/0', '{"segments":[{"result":"na","source":68}]}', 'a85b1c503221104998ddbd9e272a8efe5e7fe98227785680540222545cd02ac0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'sources/f3/0', '[{"kind":"value","source":68}]', '29d246f835e24bc3a7360376a47f538836990cd62f470717347de67553d26ef6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (69, 'target', '{"cause":"request","intent":"update","op_index":0,"row":"r_S472AP9F3WPNRZNJ0P3SAFD752","sv":1,"table":"t3"}', '533a404c2a552770bd936891fbdf7a141db6ec7dd56dc5719c016eb0e25b836b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.832Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', 'a234c392b3baaf5c14aa51083e970685c353782c8160c30cb19ed7204ea3005b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/set/f1', '"travel"', '25db593a98a3eed671b300e600cbb331a4219cf1624c56b9b4ab4e6cfe493642', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/set/f2', '"800"', '7aab2b02a05b2763b3e055ca7b18c4248899377d2462a624e1c75fe10bf0dbcf', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/target', '{"by_entity_key":true,"created":true,"entity":"e_NP7M8M381QCWB7BT1PXTRHCS4X","intent":"update","table":"t2"}', 'f3b4312daa36739a0cbe37460a7b2bfc822387f26512fc3d90bbede80d08cc58', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'ops/0/valid', '{"from":{"mode":"given","value":"2026-10-01"},"to":{"mode":"next_change"}}', '7273cec08b6fc076559e36a924c20ca07cbb746cfbe55c1528defa8ee63e7692', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (70, 'request_key', '{"key":"4797a50237140666de37ace9376346d06752c09b899902d8ec9d2c9dd4f9e58d"}', '9bdb64c4f744e74d65b96f730101636edc587bc2339123daf4d6bbb2a6ddf86b', NULL, NULL, NULL);
INSERT INTO public.content VALUES (71, 'request', '{"entity_key":{"kind":"travel"},"intent":"update","set":{"amount":800},"table":"household.budgets","valid_from":"2026-10-01"}', 'e1819478ddb67e0fe9476bf1aa8d010dcc8459b9706be052f97ec1cd2d8793ae', NULL, NULL, NULL);
INSERT INTO public.content VALUES (71, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_H37Y3DWX10DHWQD9"}', 'd3bfab14a2f7203bbea8fa1f0c6f80089d23a7c316eab2313b8c2b923b6e8733', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'fields/f1/0', '{"status":"applied","value":"travel"}', '0867b5917ba2a3f7902a0fe42ce617956dcec4d63ed72978d2e1a67993c5dacc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'fields/f2/0', '{"status":"applied","value":"800"}', '3cf99d3f108e3a1ef707e720a585158162af56b545c87cc20cdf99c52ffa88a0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'literal/f1/0', '{"segments":[{"result":"na","source":71}]}', '82f7cef7148b9a7e85e9d3d90c4da456a05080adbaf99acea357288c288b83b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'literal/f2/0', '{"segments":[{"result":"na","source":71}]}', '82f7cef7148b9a7e85e9d3d90c4da456a05080adbaf99acea357288c288b83b0', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'sources/f1/0', '[{"kind":"value","source":71}]', '27f0e50b755457701b89e10f2022a695b618a8455eb81e60fe30e81207188aec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'sources/f2/0', '[{"kind":"value","source":71}]', '27f0e50b755457701b89e10f2022a695b618a8455eb81e60fe30e81207188aec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'span/f1/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'span/f2/0', '{"valid":{"from":"2026-10-01"}}', '80ba5cd58b91a2bf147edd7b90037d2a0c0f3aa70102ecbfa4458a539d352912', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'target', '{"cause":"request","created":true,"entity":"e_NP7M8M381QCWB7BT1PXTRHCS4X","intent":"update","op_index":0,"sv":1,"table":"t2"}', 'fc5d97d84e56923a6c78bbbc776041c9d4a809fe0323179dbcb510625c94cdce', NULL, NULL, NULL);
INSERT INTO public.content VALUES (72, 'valid_sources', '[71]', 'd0b27c6068daa984b157c433af92c3c6967c1e92343a51495c901fabc2b0cf1c', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'ctx', '{"literal_checker":"literal@1","now":"2026-12-05T02:06:16.842Z","policy_version":1,"ruleset_version":1,"today":"2026-12-05"}', '1e6b5987444ffb5416898582cf3cdb6220b78bda855ad14b8012badf252cc543', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'ops/0/target', '{"entity":"e_NP7M8M381QCWB7BT1PXTRHCS4X","intent":"revoke","table":"t2","ver":{"basis":"explicit","current":true,"op":70,"restore_count":0}}', '130557fee8e86eff5f35d52fefbf77f608b57e1b4c691b6a8ba32f306fe9db29', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'request', '{"op_count":1,"sv":1,"sv_basis":"explicit"}', 'd3bf546a68b333f282cdd47bb235a92063ed5be45c1c33806ca35a0bac09bd23', NULL, NULL, NULL);
INSERT INTO public.content VALUES (73, 'request_key', '{"key":"0bf14990d272065565c749407cd6ae62c4347da68dfb1c1bfb89ffc1b8b08381"}', '2b91b1d193bbbcc10ac1c2c04e3f4c15496604400b742a33eb53436b82be80ec', NULL, NULL, NULL);
INSERT INTO public.content VALUES (74, 'request', '{"entity":"e_NP7M8M381QCWB7BT1PXTRHCS4X","intent":"revoke","table":"household.budgets","ver":"v70.0"}', 'cb4016ba3803999b0f0ee1083e298f420d0b378de85485fa81f9dbdc6a499ae6', NULL, NULL, NULL);
INSERT INTO public.content VALUES (74, 'target', '{"kind":"api_call","level":"agent_inferred","op_index":0,"source_id":"s_3Z82NXG4APH1KWN5"}', '70348c363d31fad5e0eaade280f19158ea4995168ad8701c11bea56439ca9afc', NULL, NULL, NULL);
INSERT INTO public.content VALUES (75, 'existence/0', '{"scope":"whole","status":"applied"}', '2f44b7beb399a814e1e20abc7d4ccfb73d0038177fbe9f78c3a9f6d7c497e5a2', NULL, NULL, NULL);
INSERT INTO public.content VALUES (75, 'op_sources', '[74]', '5fb6526ed57d24d42814dce7d26e69870bf77750eb91ecb11501b8d9a4781e51', NULL, NULL, NULL);
INSERT INTO public.content VALUES (75, 'target', '{"cause":"request","entity":"e_NP7M8M381QCWB7BT1PXTRHCS4X","intent":"revoke","op_index":0,"sv":1,"table":"t2"}', 'a2a226eae4d5f443b2bdd29a9ebfffe2a20ea706a531183ab67358ca348333e0', NULL, NULL, NULL);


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

INSERT INTO public.d_t5_v1 VALUES ('p_6C9HJPMDN5ANKXW4', '2026-11-04', 9, 1, 37);
INSERT INTO public.d_t5_v1 VALUES ('p_BNEQD658MPFMPDQX', '2026-11-02', 86, 2, 41);


--
-- Data for Name: deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: derived_reads; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.derived_reads VALUES (12, 't1', 'p_BNEQD658MPFMPDQX', 1, 11);
INSERT INTO public.derived_reads VALUES (16, 't1', 'p_BNEQD658MPFMPDQX', 1, 15);
INSERT INTO public.derived_reads VALUES (20, 't1', 'p_R7NF3HN9HK92SJ11', 1, 19);
INSERT INTO public.derived_reads VALUES (24, 't1', 'p_BNEQD658MPFMPDQX', 1, 23);
INSERT INTO public.derived_reads VALUES (28, 't1', 'p_R7NF3HN9HK92SJ11', 1, 27);
INSERT INTO public.derived_reads VALUES (32, 't1', 'p_6C9HJPMDN5ANKXW4', 1, 31);
INSERT INTO public.derived_reads VALUES (36, 't1', 'p_6C9HJPMDN5ANKXW4', 1, 35);
INSERT INTO public.derived_reads VALUES (40, 't1', 'p_6C9HJPMDN5ANKXW4', 1, 39);
INSERT INTO public.derived_reads VALUES (44, 't1', 'p_BNEQD658MPFMPDQX', 1, 43);


--
-- Data for Name: events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.events VALUES (1, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.318Z","node_id":"n_G81TK8DF5FTMAH197XNDS50154","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","seq":1,"type":"tenant.genesis","v":1}', 'b3dc1eb453bf1ea422c6065ad5e215de08e60cafcc3238da01b2be32c39e4de0', 'tenant.genesis', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.318Z', 1, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (2, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.549Z","prev_hash":"b3dc1eb453bf1ea422c6065ad5e215de08e60cafcc3238da01b2be32c39e4de0","seq":2,"slot":"sl_14RAJWPQ92CATQTG","type":"schema.draft_submitted","v":1}', 'fa82d1aa796ff61150457666abe028a8b728c0576a5763f6ce83b85f8e635feb', 'schema.draft_submitted', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.549Z', 2, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (3, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.549Z","op":2,"prev_hash":"fa82d1aa796ff61150457666abe028a8b728c0576a5763f6ce83b85f8e635feb","seq":3,"slot":"sl_14RAJWPQ92CATQTG","type":"schema.compiled","v":1}', 'e189593a4f0a34d20403a677dd503dfd333b0a576f716c09ca858467ec9e328c', 'schema.compiled', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.549Z', 2, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (4, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.549Z","op":2,"prev_hash":"e189593a4f0a34d20403a677dd503dfd333b0a576f716c09ca858467ec9e328c","seq":4,"slot":"sl_14RAJWPQ92CATQTG","type":"schema.confirmed","v":1}', '28a62ae10f9a5585f20cd8fc33d9251b7219d3c618b7ba757d583edf23b014e8', 'schema.confirmed', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.549Z', 2, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (5, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.549Z","op":2,"prev_hash":"28a62ae10f9a5585f20cd8fc33d9251b7219d3c618b7ba757d583edf23b014e8","seq":5,"slot":"sl_14RAJWPQ92CATQTG","type":"slot.policy_set","v":1}', 'fdf210f6236a8d68c554c6f0ef79e49d3502d2839d53b5718796ef75e2b76a2e', 'slot.policy_set', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.549Z', 2, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (6, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.549Z","op":2,"prev_hash":"fdf210f6236a8d68c554c6f0ef79e49d3502d2839d53b5718796ef75e2b76a2e","seq":6,"slot":"sl_14RAJWPQ92CATQTG","type":"schema.switched","v":1}', 'fb94fc8998c1d92ed38df01b05734ec81ea50e8b6339bdc819153859d664c777', 'schema.switched', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.549Z', 2, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (7, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.599Z","prev_hash":"fb94fc8998c1d92ed38df01b05734ec81ea50e8b6339bdc819153859d664c777","seq":7,"type":"principal.registered","v":1}', 'e603514e73210d1fea62bcee22bd9e6f3b0dd36a4c6ac8159d6f8a3db59a7fd7', 'principal.registered', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.599Z', 7, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (8, '{"actor":"u_AVNRRH49PN140VYG6ATDFQ0GZ9","at":"2026-12-05T02:06:16.605Z","prev_hash":"e603514e73210d1fea62bcee22bd9e6f3b0dd36a4c6ac8159d6f8a3db59a7fd7","seq":8,"type":"principal.registered","v":1}', 'd717cdab920e2b370fd7eb69bcf5ebd5b0aca11cda98845a22bfdc708363b144', 'principal.registered', 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', '2026-12-05T02:06:16.605Z', 8, NULL, NULL, NULL, NULL);
INSERT INTO public.events VALUES (9, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.610Z","prev_hash":"d717cdab920e2b370fd7eb69bcf5ebd5b0aca11cda98845a22bfdc708363b144","seq":9,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '40faf3b79be59d85a59763fd975aaf800e62e85f1bd05cbd52fb339c37180a8f', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.610Z', 9, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (10, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.610Z","op":9,"prev_hash":"40faf3b79be59d85a59763fd975aaf800e62e85f1bd05cbd52fb339c37180a8f","seq":10,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', 'ab7f5037117e7135427bb5cfbb8914d081c778d33f692b468025d70af1b6110d', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.610Z', 9, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (11, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.610Z","op":9,"prev_hash":"ab7f5037117e7135427bb5cfbb8914d081c778d33f692b468025d70af1b6110d","seq":11,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', 'b3017f8a5c06ca95b829fd0f488f966e963fad9fc412d00db0354757a3ac7c9a', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.610Z', 9, 'sl_14RAJWPQ92CATQTG', 't1', 'r_BVAB521EF7APFGYKGXG2S802VH', NULL);
INSERT INTO public.events VALUES (12, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.610Z","op":9,"prev_hash":"b3017f8a5c06ca95b829fd0f488f966e963fad9fc412d00db0354757a3ac7c9a","seq":12,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', '078ffca192b1993d86220887c64620703b057488233c89a11b538c229e13c73e', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.610Z', 9, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (13, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.640Z","prev_hash":"078ffca192b1993d86220887c64620703b057488233c89a11b538c229e13c73e","seq":13,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'c961e254d319003d92ec8f5d063b0044e57abc64ebe104af01b744808232f1a8', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.640Z', 13, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (14, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.640Z","op":13,"prev_hash":"c961e254d319003d92ec8f5d063b0044e57abc64ebe104af01b744808232f1a8","seq":14,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '15423a28e26f8b99b2861c289ed0f830496a9834bd20a27bd9f4c44879c4a313', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.640Z', 13, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (15, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.640Z","op":13,"prev_hash":"15423a28e26f8b99b2861c289ed0f830496a9834bd20a27bd9f4c44879c4a313","seq":15,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '25b81ea4b8248fbc941b0e2c947805689bccb54ef6e1f6f1b6e6f2dbd1e1f278', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.640Z', 13, 'sl_14RAJWPQ92CATQTG', 't1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', NULL);
INSERT INTO public.events VALUES (16, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.640Z","op":13,"prev_hash":"25b81ea4b8248fbc941b0e2c947805689bccb54ef6e1f6f1b6e6f2dbd1e1f278","seq":16,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', '67825dcab9d46300e42dc31670dc15ac80b66c623219615fa5f5633789d98664', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.640Z', 13, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (17, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.655Z","prev_hash":"67825dcab9d46300e42dc31670dc15ac80b66c623219615fa5f5633789d98664","seq":17,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'd9c3a9e8ef8c5d710cb8ae179b6adfd6166fc96ff0696475d7b2db012489bba1', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.655Z', 17, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (18, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.655Z","op":17,"prev_hash":"d9c3a9e8ef8c5d710cb8ae179b6adfd6166fc96ff0696475d7b2db012489bba1","seq":18,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', 'bad5c97d89da1988089f31899487bf2cc292fcfd2e755bf3417c4fcc4bea4204', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.655Z', 17, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (19, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.655Z","op":17,"prev_hash":"bad5c97d89da1988089f31899487bf2cc292fcfd2e755bf3417c4fcc4bea4204","seq":19,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '795d7d0aca9281f74ab4e568d4554ef50928ee873ff87aec5f01c23ec63f3e5c', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.655Z', 17, 'sl_14RAJWPQ92CATQTG', 't1', 'r_F3WA8ZN5991V88218C2ZGMGRQJ', NULL);
INSERT INTO public.events VALUES (20, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.655Z","op":17,"prev_hash":"795d7d0aca9281f74ab4e568d4554ef50928ee873ff87aec5f01c23ec63f3e5c","seq":20,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', 'f9c49a3e90b957e0030b9785e0fb18a992b7052965a436c02dc1a71b0ee0ff54', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.655Z', 17, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (21, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.670Z","prev_hash":"f9c49a3e90b957e0030b9785e0fb18a992b7052965a436c02dc1a71b0ee0ff54","seq":21,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '0c04d79de89cc0db00fad5a4fa7746ee9425ebea9501e688ff0924c44d6b8f3b', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.670Z', 21, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (22, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.670Z","op":21,"prev_hash":"0c04d79de89cc0db00fad5a4fa7746ee9425ebea9501e688ff0924c44d6b8f3b","seq":22,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', 'ac78a1dc92c3b70e5d5b1b818dea83ba156ee66e3140314ba2eec3344c40e88d', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.670Z', 21, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (23, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.670Z","op":21,"prev_hash":"ac78a1dc92c3b70e5d5b1b818dea83ba156ee66e3140314ba2eec3344c40e88d","seq":23,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '82af62d856c539837af1a3fe306467ff1d715b87d6780cd1ede6e64859b0aae0', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.670Z', 21, 'sl_14RAJWPQ92CATQTG', 't1', 'r_BVAB521EF7APFGYKGXG2S802VH', NULL);
INSERT INTO public.events VALUES (24, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.670Z","op":21,"prev_hash":"82af62d856c539837af1a3fe306467ff1d715b87d6780cd1ede6e64859b0aae0","seq":24,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', '66f31c382ba55b89301e38e28af25f3cb79b68eb92290a12609d9e5d7d39fe07', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.670Z', 21, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (25, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.684Z","prev_hash":"66f31c382ba55b89301e38e28af25f3cb79b68eb92290a12609d9e5d7d39fe07","seq":25,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'f672d035d044234c24d090a5b7a1a5e898a959c3eb9993c22c7b9c813f5724bf', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.684Z', 25, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (26, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.684Z","op":25,"prev_hash":"f672d035d044234c24d090a5b7a1a5e898a959c3eb9993c22c7b9c813f5724bf","seq":26,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '8e3715220ad14af75f187a09c6f05d7ebd279eede47a9d0cf99d8bf0c0557b0e', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.684Z', 25, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (27, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.684Z","op":25,"prev_hash":"8e3715220ad14af75f187a09c6f05d7ebd279eede47a9d0cf99d8bf0c0557b0e","seq":27,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '9cac6b6b777054eaa28720f3fd6e455350e1db000e5f8db6fb8520d776ac1eb1', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.684Z', 25, 'sl_14RAJWPQ92CATQTG', 't1', 'r_F3WA8ZN5991V88218C2ZGMGRQJ', NULL);
INSERT INTO public.events VALUES (28, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.684Z","op":25,"prev_hash":"9cac6b6b777054eaa28720f3fd6e455350e1db000e5f8db6fb8520d776ac1eb1","seq":28,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', '38a0fd4ee609946cd67342a5c2d8087847ee42303bc5c6eb9b8c12ba792b8114', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.684Z', 25, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (29, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.698Z","prev_hash":"38a0fd4ee609946cd67342a5c2d8087847ee42303bc5c6eb9b8c12ba792b8114","seq":29,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '3d38261b1f3abad4c8c8de7723ac59df4648d98b28c6169a2f0e0f2d702bd267', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.698Z', 29, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (30, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.698Z","op":29,"prev_hash":"3d38261b1f3abad4c8c8de7723ac59df4648d98b28c6169a2f0e0f2d702bd267","seq":30,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', 'c75adb054c0eeb3e308bd9da266d22e937f6e4e80d08b226f2dd1e2f77f2c865', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.698Z', 29, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (31, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.698Z","op":29,"prev_hash":"c75adb054c0eeb3e308bd9da266d22e937f6e4e80d08b226f2dd1e2f77f2c865","seq":31,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '3c8b115914db5aa2b6e8a1857ad7c68536730028886001255db2a0c7588195c6', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.698Z', 29, 'sl_14RAJWPQ92CATQTG', 't1', 'r_3ATZC151MS54W42831F6565SKA', NULL);
INSERT INTO public.events VALUES (32, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.698Z","op":29,"prev_hash":"3c8b115914db5aa2b6e8a1857ad7c68536730028886001255db2a0c7588195c6","seq":32,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', 'b520de1950cddb639da2cdba40c534e693d6cb37b733476a89c38734c5d7f789', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.698Z', 29, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (33, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.711Z","prev_hash":"b520de1950cddb639da2cdba40c534e693d6cb37b733476a89c38734c5d7f789","seq":33,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '7d1403f6fdff9a1942c1686bd24fc50c16c7a94ebe7c4d5809aa28cf308bf0e1', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.711Z', 33, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (34, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.711Z","op":33,"prev_hash":"7d1403f6fdff9a1942c1686bd24fc50c16c7a94ebe7c4d5809aa28cf308bf0e1","seq":34,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '6d03fc4491c46b8229c96faacef2aee26db25714db295ed57d125bd72d2e2d06', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.711Z', 33, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (35, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.711Z","op":33,"prev_hash":"6d03fc4491c46b8229c96faacef2aee26db25714db295ed57d125bd72d2e2d06","seq":35,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', 'd0013ac4a878fb72bf240929559ae6c82a3d65c36d6e4e93602dbebf17e2912a', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.711Z', 33, 'sl_14RAJWPQ92CATQTG', 't1', 'r_3ATZC151MS54W42831F6565SKA', NULL);
INSERT INTO public.events VALUES (36, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.711Z","op":33,"prev_hash":"d0013ac4a878fb72bf240929559ae6c82a3d65c36d6e4e93602dbebf17e2912a","seq":36,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', 'a3231c654db043f178eb6549767fe978f10afad0ac51b39de5c2e2c2eab42dd3', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.711Z', 33, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (37, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.723Z","prev_hash":"a3231c654db043f178eb6549767fe978f10afad0ac51b39de5c2e2c2eab42dd3","seq":37,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '81570006bb57e59289a9ab7f690b2f700ff3bd4be7bceb91a4b194e818697106', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.723Z', 37, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (38, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.723Z","op":37,"prev_hash":"81570006bb57e59289a9ab7f690b2f700ff3bd4be7bceb91a4b194e818697106","seq":38,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '3c9c9ba640c8ef14804ba3a0453656d66bb75ff8daf4160c4c484eed38730f8f', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.723Z', 37, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (39, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.723Z","op":37,"prev_hash":"3c9c9ba640c8ef14804ba3a0453656d66bb75ff8daf4160c4c484eed38730f8f","seq":39,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '90303d7b98b0316eb70400f0cea0ed1220e39f3e40ce3e46ad00b32255b354d7', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.723Z', 37, 'sl_14RAJWPQ92CATQTG', 't1', 'r_3ATZC151MS54W42831F6565SKA', NULL);
INSERT INTO public.events VALUES (40, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.723Z","op":37,"prev_hash":"90303d7b98b0316eb70400f0cea0ed1220e39f3e40ce3e46ad00b32255b354d7","seq":40,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', '18334470c2e634354f036f2453a704e81346d6bbc09fcb3421ce743cd7d726df', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.723Z', 37, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (41, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.735Z","prev_hash":"18334470c2e634354f036f2453a704e81346d6bbc09fcb3421ce743cd7d726df","seq":41,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'd33f7bc87d7428b4af4319373cf1eff56b4d742379c66ab264157ca67383d99d', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.735Z', 41, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (42, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.735Z","op":41,"prev_hash":"d33f7bc87d7428b4af4319373cf1eff56b4d742379c66ab264157ca67383d99d","seq":42,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '2e7a077740f23bd31c3b6af2430cf6e464c6617de6fa21ff8b55e3659cd10c12', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.735Z', 41, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (43, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.735Z","op":41,"prev_hash":"2e7a077740f23bd31c3b6af2430cf6e464c6617de6fa21ff8b55e3659cd10c12","seq":43,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '33fec684b7a9bd5825da5edfc928d7230bf9a77f7c27706bfce468196c93ebf8', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.735Z', 41, 'sl_14RAJWPQ92CATQTG', 't1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', NULL);
INSERT INTO public.events VALUES (44, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.735Z","op":41,"prev_hash":"33fec684b7a9bd5825da5edfc928d7230bf9a77f7c27706bfce468196c93ebf8","seq":44,"slot":"sl_14RAJWPQ92CATQTG","type":"write.derived","v":1}', '4166e3ea5ae3ce4960e9f3bca410e3ace29c6270892a941c79fb4febe8f823a0', 'write.derived', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.735Z', 41, 'sl_14RAJWPQ92CATQTG', 't5', NULL, NULL);
INSERT INTO public.events VALUES (45, '{"actor":"ci_FXN84F518ASQVGAVFSED6MHZPS","at":"2026-12-05T02:06:16.744Z","prev_hash":"4166e3ea5ae3ce4960e9f3bca410e3ace29c6270892a941c79fb4febe8f823a0","seq":45,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'ce8d2aa961280c4fd8ec8cbd94fe42c839e951dd0140496bd435a32a42f7522a', 'write.head', 'ci_FXN84F518ASQVGAVFSED6MHZPS', '2026-12-05T02:06:16.744Z', 45, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (46, '{"actor":"ci_FXN84F518ASQVGAVFSED6MHZPS","at":"2026-12-05T02:06:16.744Z","op":45,"prev_hash":"ce8d2aa961280c4fd8ec8cbd94fe42c839e951dd0140496bd435a32a42f7522a","seq":46,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '28041b8a2a4645fdfbbd7467ef5d005d4f3d9d189cd061fcae347646257535a0', 'source.recorded', 'ci_FXN84F518ASQVGAVFSED6MHZPS', '2026-12-05T02:06:16.744Z', 45, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (47, '{"actor":"ci_FXN84F518ASQVGAVFSED6MHZPS","at":"2026-12-05T02:06:16.744Z","op":45,"prev_hash":"28041b8a2a4645fdfbbd7467ef5d005d4f3d9d189cd061fcae347646257535a0","seq":47,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '28bbb77446144d771b9db8cb8e0169d239cd2a73fc0f0f6653fec2e05db18926', 'write.base', 'ci_FXN84F518ASQVGAVFSED6MHZPS', '2026-12-05T02:06:16.744Z', 45, 'sl_14RAJWPQ92CATQTG', 't1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', NULL);
INSERT INTO public.events VALUES (48, '{"actor":"ci_FXN84F518ASQVGAVFSED6MHZPS","at":"2026-12-05T02:06:16.744Z","op":45,"prev_hash":"28bbb77446144d771b9db8cb8e0169d239cd2a73fc0f0f6653fec2e05db18926","seq":48,"slot":"sl_14RAJWPQ92CATQTG","type":"item.created","v":1}', 'b9d0da94a8a8fe4b4956d90570889dcb82779e459743b052dbcd67b47af8046b', 'item.created', 'ci_FXN84F518ASQVGAVFSED6MHZPS', '2026-12-05T02:06:16.744Z', 45, 'sl_14RAJWPQ92CATQTG', 't1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', 47);
INSERT INTO public.events VALUES (49, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.754Z","prev_hash":"b9d0da94a8a8fe4b4956d90570889dcb82779e459743b052dbcd67b47af8046b","seq":49,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '3f218e69899a7c2fac6187548f54c4ca5b0d1bceb0d72f2199c46b7803e254d4', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.754Z', 49, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (50, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.754Z","op":49,"prev_hash":"3f218e69899a7c2fac6187548f54c4ca5b0d1bceb0d72f2199c46b7803e254d4","seq":50,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '12f7f207fb61f4ab7394a6131c5bd67080cdfece7039e7fd84333f6f8667c4ea', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.754Z', 49, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (51, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.754Z","op":49,"prev_hash":"12f7f207fb61f4ab7394a6131c5bd67080cdfece7039e7fd84333f6f8667c4ea","seq":51,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', 'b5a6565aca6dcac94d1ac696bcfb2e4de91c862562e9e278fd86a0b423965c2e', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.754Z', 49, 'sl_14RAJWPQ92CATQTG', 't4', 'r_N6104Z5A3JB5NX2BFKNCBWTDNC', NULL);
INSERT INTO public.events VALUES (52, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.763Z","prev_hash":"b5a6565aca6dcac94d1ac696bcfb2e4de91c862562e9e278fd86a0b423965c2e","seq":52,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'a537ab043adfc85be09b7c291ab6745968a13a5971d8231ce61753c5f3ea6147', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.763Z', 52, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (53, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.763Z","op":52,"prev_hash":"a537ab043adfc85be09b7c291ab6745968a13a5971d8231ce61753c5f3ea6147","seq":53,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '10f53787fef465e145fdc9cd7a6d926c6de248ec0101e797ace2626710377c9d', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.763Z', 52, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (54, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.763Z","op":52,"prev_hash":"10f53787fef465e145fdc9cd7a6d926c6de248ec0101e797ace2626710377c9d","seq":54,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '8858adecdcd15cb3ea3755d868fa1129e559c9330f78963e94062fea05f83c83', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.763Z', 52, 'sl_14RAJWPQ92CATQTG', 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', NULL);
INSERT INTO public.events VALUES (55, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.773Z","prev_hash":"8858adecdcd15cb3ea3755d868fa1129e559c9330f78963e94062fea05f83c83","seq":55,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'b611930e5d5b4a63026a9baf7c4569ad550c4ff126abfe701579919d255dfa62', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.773Z', 55, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (56, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.773Z","op":55,"prev_hash":"b611930e5d5b4a63026a9baf7c4569ad550c4ff126abfe701579919d255dfa62","seq":56,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', 'a2642b58b102bd03f9e53454d0cf682bdb82872f51065398e2f5e0dc2305e935', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.773Z', 55, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (57, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.773Z","op":55,"prev_hash":"a2642b58b102bd03f9e53454d0cf682bdb82872f51065398e2f5e0dc2305e935","seq":57,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '2a0a966b187fe8ed1f859aeec60aef4bba52ee4691fbccd870396bc258ae057b', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.773Z', 55, 'sl_14RAJWPQ92CATQTG', 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', NULL);
INSERT INTO public.events VALUES (58, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.782Z","prev_hash":"2a0a966b187fe8ed1f859aeec60aef4bba52ee4691fbccd870396bc258ae057b","seq":58,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '15e7cf8568c6a6131f5ea020c153d5fb2f3a29816850d3d9d732c80b034aeaef', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.782Z', 58, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (59, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.782Z","op":58,"prev_hash":"15e7cf8568c6a6131f5ea020c153d5fb2f3a29816850d3d9d732c80b034aeaef","seq":59,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', 'aabf02c2ff801fea5db3eb5d934eb69083294124dda0f64a42258c8e011ef748', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.782Z', 58, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (60, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.782Z","op":58,"prev_hash":"aabf02c2ff801fea5db3eb5d934eb69083294124dda0f64a42258c8e011ef748","seq":60,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '27d5ac19a54266a6ce9a214e152ce24dc96dab6228282c696b3978c6f1fd4187', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.782Z', 58, 'sl_14RAJWPQ92CATQTG', 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', NULL);
INSERT INTO public.events VALUES (61, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.782Z","op":58,"prev_hash":"27d5ac19a54266a6ce9a214e152ce24dc96dab6228282c696b3978c6f1fd4187","seq":61,"slot":"sl_14RAJWPQ92CATQTG","type":"item.created","v":1}', 'a69166910ec206390ca21735c0dcb36df03b0abec74c900b67c58f91c15f024c', 'item.created', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.782Z', 58, 'sl_14RAJWPQ92CATQTG', 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 60);
INSERT INTO public.events VALUES (62, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.793Z","prev_hash":"a69166910ec206390ca21735c0dcb36df03b0abec74c900b67c58f91c15f024c","seq":62,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '92ad03a8b258e66d6ca4dbd3cf7385372c8ad60ec76d972056ac7b02f2373778', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.793Z', 62, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (63, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.793Z","op":62,"prev_hash":"92ad03a8b258e66d6ca4dbd3cf7385372c8ad60ec76d972056ac7b02f2373778","seq":63,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '413a87c28cb5017d170cd7cf9dce7581b9deefe7d7b16efc4e8a4cac0b83e926', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.793Z', 62, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (64, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.793Z","op":62,"prev_hash":"413a87c28cb5017d170cd7cf9dce7581b9deefe7d7b16efc4e8a4cac0b83e926","seq":64,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '66e8ca2e7ea38c36292207f8cd95baca5669bfd7129f8dc577a00f278444c2a4', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.793Z', 62, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (65, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.793Z","op":62,"prev_hash":"66e8ca2e7ea38c36292207f8cd95baca5669bfd7129f8dc577a00f278444c2a4","seq":65,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', 'c65f406c60a444916c827d2ad5f4f602f70ed41afb5aff1dcae06b3d78012182', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.793Z', 62, 'sl_14RAJWPQ92CATQTG', 't3', 'r_S472AP9F3WPNRZNJ0P3SAFD752', NULL);
INSERT INTO public.events VALUES (66, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.793Z","op":62,"prev_hash":"c65f406c60a444916c827d2ad5f4f602f70ed41afb5aff1dcae06b3d78012182","seq":66,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '3fe395ca062cd12b38d71e497a354239b2ea8390b1410a7b8cec8f432ce6647a', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.793Z', 62, 'sl_14RAJWPQ92CATQTG', 't3', 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', NULL);
INSERT INTO public.events VALUES (67, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.803Z","prev_hash":"3fe395ca062cd12b38d71e497a354239b2ea8390b1410a7b8cec8f432ce6647a","seq":67,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', 'eff58901b392536db2cddc6b044856c7f724e35fa94fe31d5201b8d602afda86', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.803Z', 67, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (68, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.803Z","op":67,"prev_hash":"eff58901b392536db2cddc6b044856c7f724e35fa94fe31d5201b8d602afda86","seq":68,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '75f9c7a94f445d66c69f04a8c9363e1985340e4b33f69e13e1d20813183d8300', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.803Z', 67, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (69, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.803Z","op":67,"prev_hash":"75f9c7a94f445d66c69f04a8c9363e1985340e4b33f69e13e1d20813183d8300","seq":69,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '0e86df6bf35e1f3601f944bfbd0f9b7b128281bf962b89b5c29e3eb5d7a46810', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.803Z', 67, 'sl_14RAJWPQ92CATQTG', 't3', 'r_S472AP9F3WPNRZNJ0P3SAFD752', NULL);
INSERT INTO public.events VALUES (70, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.832Z","prev_hash":"0e86df6bf35e1f3601f944bfbd0f9b7b128281bf962b89b5c29e3eb5d7a46810","seq":70,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '56cb7196de8a602a8d17fcac73346b11bdc493be0e9801fd44d683f88d1d2ed2', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.832Z', 70, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (71, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.832Z","op":70,"prev_hash":"56cb7196de8a602a8d17fcac73346b11bdc493be0e9801fd44d683f88d1d2ed2","seq":71,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', 'fdcaa13ed07cddb07768e40b4e8070ccf995268f9c71e2f8054a73c91c2a690f', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.832Z', 70, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (72, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.832Z","op":70,"prev_hash":"fdcaa13ed07cddb07768e40b4e8070ccf995268f9c71e2f8054a73c91c2a690f","seq":72,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', 'a95882d3b82d993f05f8906d8bb64c12506b99db41331f44a25e28bc6d3ed6cb', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.832Z', 70, 'sl_14RAJWPQ92CATQTG', 't2', 'e_NP7M8M381QCWB7BT1PXTRHCS4X', NULL);
INSERT INTO public.events VALUES (73, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.842Z","prev_hash":"a95882d3b82d993f05f8906d8bb64c12506b99db41331f44a25e28bc6d3ed6cb","seq":73,"slot":"sl_14RAJWPQ92CATQTG","type":"write.head","v":1}', '2a796209805af3e61f2dffb1236e9adddcc3c9fed7525865740c11bc60ff8e63', 'write.head', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.842Z', 73, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (74, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.842Z","op":73,"prev_hash":"2a796209805af3e61f2dffb1236e9adddcc3c9fed7525865740c11bc60ff8e63","seq":74,"slot":"sl_14RAJWPQ92CATQTG","type":"source.recorded","v":1}', '97f97e7e0b4b171d17a9a30c4ce91bf49ccc7b35fba8c33601fc1d749b0b5798', 'source.recorded', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.842Z', 73, 'sl_14RAJWPQ92CATQTG', NULL, NULL, NULL);
INSERT INTO public.events VALUES (75, '{"actor":"ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK","at":"2026-12-05T02:06:16.842Z","op":73,"prev_hash":"97f97e7e0b4b171d17a9a30c4ce91bf49ccc7b35fba8c33601fc1d749b0b5798","seq":75,"slot":"sl_14RAJWPQ92CATQTG","type":"write.base","v":1}', '84f69bea7a091fbc254383249973c4a8fef0b7b0b2fc5cc4233be5990967d78e', 'write.base', 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '2026-12-05T02:06:16.842Z', 73, 'sl_14RAJWPQ92CATQTG', 't2', 'e_NP7M8M381QCWB7BT1PXTRHCS4X', NULL);


--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.external_keys VALUES ('t3', '["app","k-1"]', 'r_S472AP9F3WPNRZNJ0P3SAFD752', NULL, 'present', NULL);
INSERT INTO public.external_keys VALUES ('t3', '["app","k-2"]', 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', NULL, 'present', NULL);


--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.flags VALUES ('t1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'disputed', 'pi_X4N4262M3P5GR0ZS', '["f2"]', NULL);
INSERT INTO public.flags VALUES ('t2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'awaiting', 'pi_XGWT2SBW6JFTYEBN', '["f2"]', '[{"from":"2026-10-15"}]');


--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'r_3ATZC151MS54W42831F6565SKA', 'ver', 37, 0, 'rd_9Z73C5QT4FY3CV53');
INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'r_BVAB521EF7APFGYKGXG2S802VH', 'ver', 21, 0, 'rd_9Z73C5QT4FY3CV53');
INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'ver', 41, 0, 'rd_9Z73C5QT4FY3CV53');
INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'r_S472AP9F3WPNRZNJ0P3SAFD752', 'ver', 67, 0, 'rd_X6S09E16VJB8FNRM');
INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'ver', 62, 0, 'rd_X6S09E16VJB8FNRM');
INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'r_N6104Z5A3JB5NX2BFKNCBWTDNC', 'ver', 49, 0, 'rd_D1KYTNY20SW8A9M1');
INSERT INTO public.last_read VALUES ('ci_FXN84F518ASQVGAVFSED6MHZPS', '', 'r_BVAB521EF7APFGYKGXG2S802VH', 'ver', 21, 0, 'rd_84VM558T26JC1FM6');
INSERT INTO public.last_read VALUES ('ci_FXN84F518ASQVGAVFSED6MHZPS', '', 'sl_14RAJWPQ92CATQTG', 'sv', 1, 0, 'rd_84VM558T26JC1FM6');
INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'ver', 55, 0, 'rd_6FE2NGDJACTFBJEF');
INSERT INTO public.last_read VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', '', 'sl_14RAJWPQ92CATQTG', 'sv', 1, 0, 'rd_6FE2NGDJACTFBJEF');
INSERT INTO public.last_read VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', '', 'r_3ATZC151MS54W42831F6565SKA', 'ver', 37, 0, 'rd_S2EM7GKX6BYYHGMM');
INSERT INTO public.last_read VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', '', 'r_BVAB521EF7APFGYKGXG2S802VH', 'ver', 21, 0, 'rd_S2EM7GKX6BYYHGMM');
INSERT INTO public.last_read VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', '', 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'ver', 41, 0, 'rd_S2EM7GKX6BYYHGMM');
INSERT INTO public.last_read VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', '', 'r_S472AP9F3WPNRZNJ0P3SAFD752', 'ver', 67, 0, 'rd_8PAA3XHGSPHQ088T');
INSERT INTO public.last_read VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', '', 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'ver', 62, 0, 'rd_8PAA3XHGSPHQ088T');
INSERT INTO public.last_read VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', '', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'ver', 55, 0, 'rd_ST98WYV945EDE1Y6');
INSERT INTO public.last_read VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', '', 'sl_14RAJWPQ92CATQTG', 'sv', 1, 0, 'rd_ST98WYV945EDE1Y6');


--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '5');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');
INSERT INTO public.meta VALUES ('tenant_id', 'tn_0WRT9K9E9QRP2XNSGSCRDR25M6');
INSERT INTO public.meta VALUES ('ownership_epoch', '2');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.partitions VALUES ('t5', 'p_BNEQD658MPFMPDQX', '["2026-11-02"]');
INSERT INTO public.partitions VALUES ('t5', 'p_R7NF3HN9HK92SJ11', '["2026-11-03"]');
INSERT INTO public.partitions VALUES ('t5', 'p_6C9HJPMDN5ANKXW4', '["2026-11-04"]');


--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_entries VALUES ('pi_X4N4262M3P5GR0ZS', 0, 48, 'candidates/0');
INSERT INTO public.pending_entries VALUES ('pi_X4N4262M3P5GR0ZS', 1, 48, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_X4N4262M3P5GR0ZS', 2, 48, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_X4N4262M3P5GR0ZS', 3, 48, 'previous/0');
INSERT INTO public.pending_entries VALUES ('pi_XGWT2SBW6JFTYEBN', 0, 61, 'current/0');
INSERT INTO public.pending_entries VALUES ('pi_XGWT2SBW6JFTYEBN', 1, 61, 'current/1');
INSERT INTO public.pending_entries VALUES ('pi_XGWT2SBW6JFTYEBN', 2, 61, 'impact/0');
INSERT INTO public.pending_entries VALUES ('pi_XGWT2SBW6JFTYEBN', 3, 61, 'impact/1');
INSERT INTO public.pending_entries VALUES ('pi_XGWT2SBW6JFTYEBN', 4, 61, 'proposed/0');
INSERT INTO public.pending_entries VALUES ('pi_XGWT2SBW6JFTYEBN', 5, 61, 'scope_valid');


--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.pending_items VALUES ('pi_X4N4262M3P5GR0ZS', 'conflict', 'sl_14RAJWPQ92CATQTG', 't1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', 'open', NULL, 45);
INSERT INTO public.pending_items VALUES ('pi_XGWT2SBW6JFTYEBN', 'awaiting_confirmation', 'sl_14RAJWPQ92CATQTG', 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'open', NULL, 58);


--
-- Data for Name: possibly_affected; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_decls VALUES (49, 0, 0, 't4', 'r_N6104Z5A3JB5NX2BFKNCBWTDNC', 't1', 'r_BVAB521EF7APFGYKGXG2S802VH', '["f2"]', 'whole', NULL, 21, 0, 'current', NULL, NULL, 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK');


--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.premise_edges VALUES (51, 'f1', 0, 'r_BVAB521EF7APFGYKGXG2S802VH', 49, 0, 0);
INSERT INTO public.premise_edges VALUES (51, 'f2', 0, 'r_BVAB521EF7APFGYKGXG2S802VH', 49, 0, 0);


--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.principals VALUES ('u_AVNRRH49PN140VYG6ATDFQ0GZ9', 'user', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('system', 'system', NULL, NULL, NULL, NULL, NULL, 'active', 1);
INSERT INTO public.principals VALUES ('ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', 'connection', 'sample agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 7);
INSERT INTO public.principals VALUES ('ci_FXN84F518ASQVGAVFSED6MHZPS', 'connection', 'another agent', '["saveslot.read","saveslot.write","saveslot.schema"]', NULL, 'token', NULL, 'active', 8);


--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_9Z73C5QT4FY3CV53', 1, 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', NULL, '2026-12-05T02:06:16.810Z', 67, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_C0X8E1GS0AKS08SE', 2, 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', NULL, '2026-12-05T02:06:16.815Z', 67, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_X6S09E16VJB8FNRM', 3, 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', NULL, '2026-12-05T02:06:16.818Z', 67, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_D1KYTNY20SW8A9M1', 4, 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', NULL, '2026-12-05T02:06:16.821Z', 67, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't4', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t4","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_HKXYX1RD27J1X8TZ', 5, 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', NULL, '2026-12-05T02:06:16.824Z', 67, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't5', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t5","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_84VM558T26JC1FM6', 6, 'ci_FXN84F518ASQVGAVFSED6MHZPS', NULL, '2026-12-05T02:06:16.827Z', 67, 'history', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't1', '{"mode":"timeline","table":"t1","target":"r_BVAB521EF7APFGYKGXG2S802VH"}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_6FE2NGDJACTFBJEF', 7, 'ci_W1FP6PQBK0CQ5DW0TZEGR1H3GK', NULL, '2026-12-05T02:06:16.848Z', 73, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"none","where":[]}', '{"at":"2026-12-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_S2EM7GKX6BYYHGMM', 8, 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', NULL, '2026-12-05T02:06:16.851Z', 73, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't1', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t1","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_8PAA3XHGSPHQ088T', 9, 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', NULL, '2026-12-05T02:06:16.854Z', 73, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't3', '{"fields":["f1","f2","f3"],"order":[],"page":false,"table":"t3","time":"none","where":[]}', NULL, NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_SCCQ0RMKXFZWQHME', 10, 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', NULL, '2026-12-05T02:06:16.857Z', 73, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-10-05"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_ST98WYV945EDE1Y6', 11, 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', NULL, '2026-12-05T02:06:16.860Z', 73, 'query', false, false, 'sl_14RAJWPQ92CATQTG', 1, 't2', '{"fields":["f1","f2"],"order":[],"page":false,"table":"t2","time":"at","where":[]}', '{"at":"2026-11-15"}', NULL, NULL, NULL);
INSERT INTO public.read_log OVERRIDING SYSTEM VALUE VALUES ('rd_HH7TKRG0AT8H7RXY', 12, 'u_AVNRRH49PN140VYG6ATDFQ0GZ9', NULL, '2026-12-05T02:06:16.864Z', 73, 'pending', false, false, NULL, NULL, NULL, '{"list":true,"slot":null,"status":"open","type":null}', NULL, NULL, NULL, NULL);


--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.read_log_rows VALUES ('rd_9Z73C5QT4FY3CV53', 0, 't1', 'r_3ATZC151MS54W42831F6565SKA', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9Z73C5QT4FY3CV53', 1, 't1', 'r_BVAB521EF7APFGYKGXG2S802VH', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_9Z73C5QT4FY3CV53', 2, 't1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_C0X8E1GS0AKS08SE', 0, 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_X6S09E16VJB8FNRM', 0, 't3', 'r_S472AP9F3WPNRZNJ0P3SAFD752', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_X6S09E16VJB8FNRM', 1, 't3', 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_D1KYTNY20SW8A9M1', 0, 't4', 'r_N6104Z5A3JB5NX2BFKNCBWTDNC', 49, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HKXYX1RD27J1X8TZ', 0, 't5', 'p_BNEQD658MPFMPDQX', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_HKXYX1RD27J1X8TZ', 1, 't5', 'p_6C9HJPMDN5ANKXW4', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_84VM558T26JC1FM6', 0, 't1', 'r_BVAB521EF7APFGYKGXG2S802VH', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_6FE2NGDJACTFBJEF', 0, 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_S2EM7GKX6BYYHGMM', 0, 't1', 'r_3ATZC151MS54W42831F6565SKA', 37, 0);
INSERT INTO public.read_log_rows VALUES ('rd_S2EM7GKX6BYYHGMM', 1, 't1', 'r_BVAB521EF7APFGYKGXG2S802VH', 21, 0);
INSERT INTO public.read_log_rows VALUES ('rd_S2EM7GKX6BYYHGMM', 2, 't1', 'r_PYS61TYM2PEPJN5YMY1960HY6T', 41, 0);
INSERT INTO public.read_log_rows VALUES ('rd_8PAA3XHGSPHQ088T', 0, 't3', 'r_S472AP9F3WPNRZNJ0P3SAFD752', 67, 0);
INSERT INTO public.read_log_rows VALUES ('rd_8PAA3XHGSPHQ088T', 1, 't3', 'r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 62, 0);
INSERT INTO public.read_log_rows VALUES ('rd_SCCQ0RMKXFZWQHME', 0, 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 55, 0);
INSERT INTO public.read_log_rows VALUES ('rd_ST98WYV945EDE1Y6', 0, 't2', 'e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 55, 0);


--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.request_keys VALUES ('d455751c2e7b7e89c4af2e1f6ca235536cb158a90cfa310fea6735d8f5f54a11', 2, '2026-12-05T02:06:16.549Z', NULL);
INSERT INTO public.request_keys VALUES ('b18539cc16d6d21ac44718e1b1c32b12be16fecebde4af540ec6ea691d70e41e', 9, '2026-12-05T02:06:16.610Z', NULL);
INSERT INTO public.request_keys VALUES ('0814f3bfb564a413e60b9f1f6faa5afa13cba4bd9506c190bfebc5777708b0b9', 13, '2026-12-05T02:06:16.640Z', NULL);
INSERT INTO public.request_keys VALUES ('8bbe4d21e7212eac589270ca617df12b83877d8a7ca46a4d87418ac181c3852a', 17, '2026-12-05T02:06:16.655Z', NULL);
INSERT INTO public.request_keys VALUES ('2aa2753f88b8f4834c6314822070cb029cfd0eef48e8aabaa7962d4f894fc418', 21, '2026-12-05T02:06:16.670Z', NULL);
INSERT INTO public.request_keys VALUES ('2398c24d3dfa70dc6a91238072f245ac777bf9d329cba1b382ff9908ab4e92e4', 25, '2026-12-05T02:06:16.684Z', NULL);
INSERT INTO public.request_keys VALUES ('7ce8c66a3ef0e71ceb0e590e026dddcd8a126974f8e49d7607b3890463095435', 29, '2026-12-05T02:06:16.698Z', NULL);
INSERT INTO public.request_keys VALUES ('1edb523dd70ac3e418435489738eb574ebeb33ca6585f301c65c23b733f7749f', 33, '2026-12-05T02:06:16.711Z', NULL);
INSERT INTO public.request_keys VALUES ('146d54be49d3a6f65ff3d8d479a1a356e44f04cc1898609b268eeb7fe8e63370', 37, '2026-12-05T02:06:16.723Z', NULL);
INSERT INTO public.request_keys VALUES ('a0f7589fd59488d9a458ef1f2041692a659f62a444f66da45b913175e1a683c4', 41, '2026-12-05T02:06:16.735Z', NULL);
INSERT INTO public.request_keys VALUES ('a0799c888b8bba8cb3d843f1587be6092347f003f9094b4f5b03353af1ce2903', 45, '2026-12-05T02:06:16.744Z', NULL);
INSERT INTO public.request_keys VALUES ('7a9155373c178d966117ff0066cf2ba416eb0a444c34809728b754b34625236b', 49, '2026-12-05T02:06:16.754Z', NULL);
INSERT INTO public.request_keys VALUES ('db414fc9e22fa7c01fcfeeaf14c64d423faa3ef6b28cf6a86eaccf19b4787574', 52, '2026-12-05T02:06:16.763Z', NULL);
INSERT INTO public.request_keys VALUES ('a877f3f1a0ceb6dbfc39ea8c506b0d672b0a8cadc208a8ed9c30cae643e08077', 55, '2026-12-05T02:06:16.773Z', NULL);
INSERT INTO public.request_keys VALUES ('36a0993e6a865a0607960f5c9bb8bbcf3bbc864ba236119c64a860d69e4d4735', 58, '2026-12-05T02:06:16.782Z', NULL);
INSERT INTO public.request_keys VALUES ('4797a50237140666de37ace9376346d06752c09b899902d8ec9d2c9dd4f9e58d', 70, '2026-12-05T02:06:16.832Z', NULL);
INSERT INTO public.request_keys VALUES ('0bf14990d272065565c749407cd6ae62c4347da68dfb1c1bfb89ffc1b8b08381', 73, '2026-12-05T02:06:16.842Z', NULL);


--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.row_origins VALUES ('r_BVAB521EF7APFGYKGXG2S802VH', 't1', 11);
INSERT INTO public.row_origins VALUES ('r_PYS61TYM2PEPJN5YMY1960HY6T', 't1', 15);
INSERT INTO public.row_origins VALUES ('r_F3WA8ZN5991V88218C2ZGMGRQJ', 't1', 19);
INSERT INTO public.row_origins VALUES ('r_3ATZC151MS54W42831F6565SKA', 't1', 31);
INSERT INTO public.row_origins VALUES ('r_N6104Z5A3JB5NX2BFKNCBWTDNC', 't4', 51);
INSERT INTO public.row_origins VALUES ('e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 't2', 54);
INSERT INTO public.row_origins VALUES ('r_S472AP9F3WPNRZNJ0P3SAFD752', 't3', 65);
INSERT INTO public.row_origins VALUES ('r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 't3', 66);
INSERT INTO public.row_origins VALUES ('e_NP7M8M381QCWB7BT1PXTRHCS4X', 't2', 72);


--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.schema_versions VALUES ('sl_14RAJWPQ92CATQTG', 1, 3, 'd_EHMXMPK39XKHS9BW', 6, 'current');


--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.slots VALUES ('sl_14RAJWPQ92CATQTG', 'household', 'Asia/Shanghai', 1, 5, 1);


--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sources VALUES (10, 's_QWRTCCSZHGAZ1V44', 'user_message', 'user_stated', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (14, 's_AR2YBDJJ8JNDNPTS', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (18, 's_Q1ZHFFW6NA5CVAJM', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (22, 's_DZJRDPPYFADER948', 'user_message', 'user_stated', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (26, 's_0CVSW64SZ174KF4T', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (30, 's_MJHZ9W0NQR6KHR46', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (34, 's_AK7E6Z3WGN76GNHE', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (38, 's_M5HQSA96RBZFHVXZ', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (42, 's_TRXB2ANHYY6B83Z4', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (46, 's_4E458VVR7G8X5PFW', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (50, 's_BVZ0X629M95CZDMR', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (53, 's_ES1SND7QV2K49XM7', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (56, 's_AHG26DFG3B4X3AVR', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (59, 's_RG95QT3AAQFT7R71', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (63, 's_WFS6331KH8NQ3CW9', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (64, 's_0H8HFZHR1BPC0MPQ', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (68, 's_835P0CTYGV8YQFK1', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (71, 's_H37Y3DWX10DHWQD9', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');
INSERT INTO public.sources VALUES (74, 's_3Z82NXG4APH1KWN5', 'api_call', 'agent_inferred', 'sl_14RAJWPQ92CATQTG', 'present');


--
-- Data for Name: t_t1_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1 VALUES ('r_BVAB521EF7APFGYKGXG2S802VH', false, '2026-11-02', 54, 'lunch');
INSERT INTO public.t_t1_v1 VALUES ('r_F3WA8ZN5991V88218C2ZGMGRQJ', true, '2026-11-03', 18, 'coffee');
INSERT INTO public.t_t1_v1 VALUES ('r_3ATZC151MS54W42831F6565SKA', false, '2026-11-04', 9, 'snack');
INSERT INTO public.t_t1_v1 VALUES ('r_PYS61TYM2PEPJN5YMY1960HY6T', false, '2026-11-02', 32, 'taxi');


--
-- Data for Name: t_t1_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t1_v1__ver VALUES ('r_BVAB521EF7APFGYKGXG2S802VH', 'f1', 9, NULL, 'insert', 11, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_BVAB521EF7APFGYKGXG2S802VH', 'f3', 9, NULL, 'insert', 11, 'f3', 0, NULL, NULL, NULL, NULL, 'lunch');
INSERT INTO public.t_t1_v1__ver VALUES ('r_PYS61TYM2PEPJN5YMY1960HY6T', 'f1', 13, NULL, 'insert', 15, 'f1', 0, NULL, NULL, '2026-11-02', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_PYS61TYM2PEPJN5YMY1960HY6T', 'f3', 13, NULL, 'insert', 15, 'f3', 0, NULL, NULL, NULL, NULL, 'taxi');
INSERT INTO public.t_t1_v1__ver VALUES ('r_F3WA8ZN5991V88218C2ZGMGRQJ', 'f1', 17, NULL, 'insert', 19, 'f1', 0, NULL, NULL, '2026-11-03', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_F3WA8ZN5991V88218C2ZGMGRQJ', 'f2', 17, NULL, 'insert', 19, 'f2', 0, NULL, NULL, NULL, 18, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_F3WA8ZN5991V88218C2ZGMGRQJ', 'f3', 17, NULL, 'insert', 19, 'f3', 0, NULL, NULL, NULL, NULL, 'coffee');
INSERT INTO public.t_t1_v1__ver VALUES ('r_BVAB521EF7APFGYKGXG2S802VH', 'f2', 9, 21, 'insert', 11, 'f2', 0, NULL, NULL, NULL, 45, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_BVAB521EF7APFGYKGXG2S802VH', 'f2', 21, NULL, 'correct', 23, 'f2', 0, NULL, NULL, NULL, 54, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_F3WA8ZN5991V88218C2ZGMGRQJ', 'existence', 25, NULL, 'revoke', 27, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3ATZC151MS54W42831F6565SKA', 'f1', 29, NULL, 'insert', 31, 'f1', 0, NULL, NULL, '2026-11-04', NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3ATZC151MS54W42831F6565SKA', 'f2', 29, NULL, 'insert', 31, 'f2', 0, NULL, NULL, NULL, 9, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3ATZC151MS54W42831F6565SKA', 'f3', 29, NULL, 'insert', 31, 'f3', 0, NULL, NULL, NULL, NULL, 'snack');
INSERT INTO public.t_t1_v1__ver VALUES ('r_3ATZC151MS54W42831F6565SKA', 'existence', 33, 37, 'revoke', 35, 'existence', 0, true, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_3ATZC151MS54W42831F6565SKA', 'existence', 37, NULL, 'revoke', 39, 'existence', 0, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_PYS61TYM2PEPJN5YMY1960HY6T', 'f2', 13, 41, 'insert', 15, 'f2', 0, NULL, NULL, NULL, 30, NULL);
INSERT INTO public.t_t1_v1__ver VALUES ('r_PYS61TYM2PEPJN5YMY1960HY6T', 'f2', 41, NULL, 'update', 43, 'f2', 0, NULL, NULL, NULL, 32, NULL);


--
-- Data for Name: t_t2_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1 VALUES ('e_Z5JBAKJEWDHW3VEKX3DKP21C3X', '2026-10-01', '2026-11-10', 'food', 5000);
INSERT INTO public.t_t2_v1 VALUES ('e_Z5JBAKJEWDHW3VEKX3DKP21C3X', '2026-11-10', NULL, 'food', 4000);


--
-- Data for Name: t_t2_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t2_v1__ver VALUES ('e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f1', '2026-10-01', NULL, 52, NULL, 'update', 54, 'f1', 0, NULL, NULL, 'food', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f2', '2026-10-01', NULL, 52, 55, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f2', '2026-10-01', '2026-11-10', 55, NULL, 'update', 54, 'f2', 0, NULL, NULL, NULL, 5000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_Z5JBAKJEWDHW3VEKX3DKP21C3X', 'f2', '2026-11-10', NULL, 55, NULL, 'update', 57, 'f2', 0, NULL, NULL, NULL, 4000);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NP7M8M381QCWB7BT1PXTRHCS4X', 'f1', '2026-10-01', NULL, 70, 73, 'update', 72, 'f1', 0, NULL, NULL, 'travel', NULL);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NP7M8M381QCWB7BT1PXTRHCS4X', 'f2', '2026-10-01', NULL, 70, 73, 'update', 72, 'f2', 0, NULL, NULL, NULL, 800);
INSERT INTO public.t_t2_v1__ver VALUES ('e_NP7M8M381QCWB7BT1PXTRHCS4X', 'existence', '2026-10-01', NULL, 73, NULL, 'revoke', 75, 'existence', 0, true, NULL, NULL, NULL);


--
-- Data for Name: t_t3_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1 VALUES ('r_J1BHVY37Y38A6K1SJ5AHEQ93J0', false, 'app', 'k-2', 21);
INSERT INTO public.t_t3_v1 VALUES ('r_S472AP9F3WPNRZNJ0P3SAFD752', false, 'app', 'k-1', 12);


--
-- Data for Name: t_t3_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t3_v1__ver VALUES ('r_S472AP9F3WPNRZNJ0P3SAFD752', 'f1', 62, NULL, 'update', 65, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_S472AP9F3WPNRZNJ0P3SAFD752', 'f2', 62, NULL, 'update', 65, 'f2', 0, NULL, NULL, NULL, 'k-1', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'f1', 62, NULL, 'update', 66, 'f1', 0, NULL, NULL, 'app', NULL, NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'f2', 62, NULL, 'update', 66, 'f2', 0, NULL, NULL, NULL, 'k-2', NULL);
INSERT INTO public.t_t3_v1__ver VALUES ('r_J1BHVY37Y38A6K1SJ5AHEQ93J0', 'f3', 62, NULL, 'update', 66, 'f3', 0, NULL, NULL, NULL, NULL, 21);
INSERT INTO public.t_t3_v1__ver VALUES ('r_S472AP9F3WPNRZNJ0P3SAFD752', 'f3', 62, 67, 'update', 65, 'f3', 0, NULL, NULL, NULL, NULL, 10);
INSERT INTO public.t_t3_v1__ver VALUES ('r_S472AP9F3WPNRZNJ0P3SAFD752', 'f3', 67, NULL, 'update', 69, 'f3', 0, NULL, NULL, NULL, NULL, 12);


--
-- Data for Name: t_t4_v1; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1 VALUES ('r_N6104Z5A3JB5NX2BFKNCBWTDNC', false, 'half of lunch', 'r_BVAB521EF7APFGYKGXG2S802VH');


--
-- Data for Name: t_t4_v1__ver; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.t_t4_v1__ver VALUES ('r_N6104Z5A3JB5NX2BFKNCBWTDNC', 'f1', 49, NULL, 'insert', 51, 'f1', 0, NULL, NULL, 'half of lunch', NULL);
INSERT INTO public.t_t4_v1__ver VALUES ('r_N6104Z5A3JB5NX2BFKNCBWTDNC', 'f2', 49, NULL, 'insert', 51, 'f2', 0, NULL, NULL, NULL, 'r_BVAB521EF7APFGYKGXG2S802VH');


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

\unrestrict XdYmbKb5cxfMl5ppodz8lsrA6owNGuGZVMcXvGQZSx03rjhKnz3dbumMPWZeZwB

