--
-- PostgreSQL database dump
--

\restrict 15IASJ3ahcyu6Kb4Nle7eildO6XK3HiMpjfzy8aWp3rVm6qOLsM3BHdoSnPRulV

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
-- Name: accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.accounts (
    id text NOT NULL,
    name text NOT NULL,
    password_hash text NOT NULL,
    state text NOT NULL,
    sessions_ended_at text,
    CONSTRAINT accounts_state_check CHECK ((state = ANY (ARRAY['active'::text, 'disabled'::text])))
);


--
-- Name: activity_last_seen; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_last_seen (
    actor text NOT NULL COLLATE pg_catalog."C",
    at text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: affected_marks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.affected_marks (
    id bigint NOT NULL,
    read_id text COLLATE pg_catalog."C",
    table_id text NOT NULL COLLATE pg_catalog."C",
    target text COLLATE pg_catalog."C",
    reason text NOT NULL COLLATE pg_catalog."C",
    since_op bigint NOT NULL,
    valid_from text COLLATE pg_catalog."C",
    valid_to text COLLATE pg_catalog."C",
    lifted_by text COLLATE pg_catalog."C",
    actor text COLLATE pg_catalog."C",
    read_at text COLLATE pg_catalog."C",
    CONSTRAINT affected_marks_check CHECK (((read_id IS NULL) = (target IS NULL))),
    CONSTRAINT affected_marks_check1 CHECK (((read_id IS NULL) = ((actor IS NOT NULL) AND (read_at IS NOT NULL)))),
    CONSTRAINT affected_marks_check2 CHECK (((read_id IS NOT NULL) OR (lifted_by IS NULL))),
    CONSTRAINT affected_marks_reason_check CHECK ((reason = ANY (ARRAY['revoke'::text, 'correct'::text, 'retroactive'::text, 'plan_changed'::text])))
);


--
-- Name: affected_marks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.affected_marks ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.affected_marks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: anchor_artifact_deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.anchor_artifact_deletions (
    tenant text NOT NULL,
    artifact text NOT NULL,
    "position" bigint NOT NULL,
    at text NOT NULL,
    attempt text NOT NULL,
    state text NOT NULL,
    CONSTRAINT anchor_artifact_deletions_state_check CHECK ((state = ANY (ARRAY['intent'::text, 'deleted'::text])))
);


--
-- Name: anchor_artifact_deletions_position_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.anchor_artifact_deletions ALTER COLUMN "position" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.anchor_artifact_deletions_position_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: anchor_artifacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.anchor_artifacts (
    tenant text NOT NULL,
    redeleted_up_to bigint NOT NULL,
    CONSTRAINT anchor_artifacts_redeleted_up_to_check CHECK ((redeleted_up_to >= 0))
);


--
-- Name: anchor_deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.anchor_deletions (
    tenant text NOT NULL,
    "position" integer NOT NULL,
    entry text NOT NULL
);


--
-- Name: anchor_principals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.anchor_principals (
    tenant text NOT NULL,
    "position" integer NOT NULL,
    principal text NOT NULL,
    entry text NOT NULL
);


--
-- Name: anchors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.anchors (
    tenant text NOT NULL,
    high_water bigint NOT NULL,
    restore_count bigint NOT NULL,
    restore_id text,
    import_id text
);


--
-- Name: artifact_share_index; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artifact_share_index (
    share text NOT NULL,
    user_id text NOT NULL,
    account_name text NOT NULL,
    tenant text NOT NULL,
    artifact text NOT NULL,
    viewer text NOT NULL,
    restore_count bigint NOT NULL,
    created_at text NOT NULL
);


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
-- Name: confirmations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.confirmations (
    hash text NOT NULL,
    id text NOT NULL,
    key_id text NOT NULL,
    return_hash text NOT NULL,
    account text NOT NULL,
    tenant text NOT NULL,
    kind text NOT NULL,
    object text NOT NULL,
    version text NOT NULL,
    issuer text NOT NULL,
    issued_at text NOT NULL,
    shown_at text,
    used_at text,
    voided_at text,
    expires_at text NOT NULL
);


--
-- Name: control_meta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.control_meta (
    key text NOT NULL,
    value text NOT NULL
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
-- Name: credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credentials (
    hash text NOT NULL,
    kind text NOT NULL,
    principal text NOT NULL,
    tenant text NOT NULL,
    expires_at text,
    grant_id text,
    CONSTRAINT credentials_kind_check CHECK ((kind = ANY (ARRAY['session'::text, 'connection'::text])))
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
-- Name: deleted_tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deleted_tenants (
    deletion text NOT NULL,
    tenant text NOT NULL,
    started_at text NOT NULL,
    completed_at text,
    residue text,
    declared text,
    no_meta boolean,
    prior text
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
-- Name: external_ended; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_ended (
    issuer text NOT NULL,
    kind text NOT NULL,
    value text NOT NULL,
    ended_at text NOT NULL,
    keep_until text NOT NULL,
    CONSTRAINT external_ended_kind_check CHECK ((kind = ANY (ARRAY['sid'::text, 'sub'::text])))
);


--
-- Name: external_jti; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_jti (
    issuer text NOT NULL,
    jti text NOT NULL,
    expires_at text NOT NULL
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
-- Name: external_logins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_logins (
    id text NOT NULL,
    cookie_hash text NOT NULL,
    user_id text NOT NULL,
    sid text NOT NULL,
    name text,
    expires_at text NOT NULL,
    created_at text,
    auth_time text
);


--
-- Name: external_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_states (
    state_hash text NOT NULL,
    secret_hash text NOT NULL,
    return_to text NOT NULL,
    expires_at text NOT NULL,
    client_id text
);


--
-- Name: external_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_users (
    issuer text NOT NULL,
    subject text NOT NULL,
    user_id text NOT NULL,
    state text NOT NULL,
    CONSTRAINT external_users_state_check CHECK ((state = ANY (ARRAY['active'::text, 'disabled'::text])))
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
-- Name: invitations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invitations (
    id text NOT NULL,
    tenant text NOT NULL,
    kind text NOT NULL,
    token_hash text NOT NULL,
    sent_by text NOT NULL,
    status text NOT NULL,
    created_at text NOT NULL,
    expires_at text NOT NULL,
    accepted_by text,
    account_name text,
    result_id text,
    written_at text,
    end_result boolean DEFAULT false NOT NULL,
    member_label text,
    member_scopes text,
    member_slots text,
    artifact text,
    CONSTRAINT invitations_given CHECK ((((kind = 'member'::text) AND (member_label IS NOT NULL) AND (member_scopes IS NOT NULL) AND (member_slots IS NOT NULL) AND (artifact IS NULL)) OR ((kind = 'artifact'::text) AND (member_label IS NULL) AND (member_scopes IS NULL) AND (member_slots IS NULL) AND (artifact IS NOT NULL)))),
    CONSTRAINT invitations_kind CHECK ((kind = ANY (ARRAY['member'::text, 'artifact'::text]))),
    CONSTRAINT invitations_result CHECK (((result_id IS NOT NULL) OR ((status <> 'used'::text) AND (written_at IS NULL) AND (NOT end_result)))),
    CONSTRAINT invitations_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'accepted'::text, 'used'::text, 'withdrawn'::text])))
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
-- Name: oauth_clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_clients (
    client_id text NOT NULL,
    document bytea NOT NULL,
    fetched_at text NOT NULL,
    expires_at text NOT NULL
);


--
-- Name: oauth_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_codes (
    hash text NOT NULL,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    code_challenge text NOT NULL,
    resource text NOT NULL,
    user_id text NOT NULL,
    login text NOT NULL,
    tenant text NOT NULL,
    requested_scopes text,
    scopes text NOT NULL,
    name text,
    expires_at text NOT NULL,
    login_sid text,
    slot_range text
);


--
-- Name: oauth_device_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_device_codes (
    device_hash text NOT NULL,
    user_code text NOT NULL,
    client_id text NOT NULL,
    resource text NOT NULL,
    state text NOT NULL,
    user_id text,
    login text,
    tenant text,
    expires_at text NOT NULL,
    interval_s integer NOT NULL,
    last_poll_at text,
    login_sid text,
    CONSTRAINT oauth_device_codes_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text])))
);


--
-- Name: oauth_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_grants (
    id text NOT NULL,
    kind text NOT NULL,
    principal text,
    tenant text NOT NULL,
    client_id text NOT NULL,
    resource text NOT NULL,
    created_at text NOT NULL,
    voided_at text,
    code_hash text,
    login text,
    login_sid text,
    auth_time text,
    CONSTRAINT oauth_grants_kind_check CHECK ((kind = ANY (ARRAY['connection'::text, 'session'::text]))),
    CONSTRAINT oauth_grants_session_source CHECK (((kind <> 'session'::text) OR (voided_at IS NOT NULL) OR (login IS NOT NULL) OR (login_sid IS NOT NULL)))
);


--
-- Name: oauth_refresh_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_refresh_tokens (
    hash text NOT NULL,
    grant_id text NOT NULL,
    issued_at text NOT NULL,
    expires_at text NOT NULL,
    grant_expires_at text,
    replaced_by text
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
-- Name: pending_operations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pending_operations (
    id text NOT NULL,
    user_id text NOT NULL,
    tenant text NOT NULL,
    web_session text,
    console_grant text,
    login_sid text,
    kind text NOT NULL,
    params text NOT NULL,
    params_hash text NOT NULL,
    created_at text NOT NULL,
    expires_at text NOT NULL,
    state text NOT NULL,
    started_at text,
    ended_at text,
    idem_key text,
    idem_fingerprint text,
    login text,
    relogin_failed boolean DEFAULT false NOT NULL,
    CONSTRAINT pending_operations_check CHECK ((((web_session IS NOT NULL) AND (console_grant IS NULL) AND (login_sid IS NULL)) OR ((web_session IS NULL) AND (console_grant IS NOT NULL) AND (login_sid IS NOT NULL)))),
    CONSTRAINT pending_operations_state_check CHECK ((state = ANY (ARRAY['waiting'::text, 'executing'::text, 'executed'::text, 'failed'::text, 'rejected'::text, 'voided'::text])))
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
-- Name: principal_names; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.principal_names (
    tenant text NOT NULL,
    principal text NOT NULL,
    name text NOT NULL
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
    scope_seq bigint,
    issuer text COLLATE pg_catalog."C",
    CONSTRAINT principals_kind_check CHECK ((kind = ANY (ARRAY['user'::text, 'connection'::text, 'member'::text, 'system'::text]))),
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
-- Name: recent_login_issues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recent_login_issues (
    tenant text NOT NULL,
    connection text NOT NULL,
    user_id text NOT NULL,
    auth_time text NOT NULL,
    issued_at text NOT NULL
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
-- Name: table_activity; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.table_activity (
    table_id text NOT NULL COLLATE pg_catalog."C",
    slot_id text NOT NULL COLLATE pg_catalog."C",
    last_op bigint NOT NULL,
    at text NOT NULL COLLATE pg_catalog."C",
    actor text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: task_cursors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_cursors (
    task text NOT NULL COLLATE pg_catalog."C",
    cursor text NOT NULL COLLATE pg_catalog."C"
);


--
-- Name: tenant_deletion_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenant_deletion_keys (
    key_hash text NOT NULL,
    deletion text NOT NULL
);


--
-- Name: tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenants (
    id text NOT NULL,
    owner text NOT NULL,
    cell text NOT NULL,
    database text NOT NULL,
    state text NOT NULL,
    staging_database text,
    import_holder text,
    deletion text,
    deletion_started_at text,
    deletion_due_at text,
    deletion_prior text,
    deletion_no_meta boolean,
    deletion_unconfirmed text,
    deletion_server text,
    deletion_waiting text,
    deletion_declared text,
    withdrawn_deletion text,
    withdrawn_at text,
    name text
);


--
-- Name: web_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.web_codes (
    code_hash text NOT NULL,
    user_id text NOT NULL,
    login text NOT NULL,
    login_sid text,
    code_challenge text NOT NULL,
    expires_at text NOT NULL,
    used boolean DEFAULT false NOT NULL
);


--
-- Name: web_forms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.web_forms (
    hash text NOT NULL,
    bound_to text NOT NULL,
    expires_at text NOT NULL
);


--
-- Name: web_logins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.web_logins (
    id text NOT NULL,
    cookie_hash text NOT NULL,
    user_id text NOT NULL,
    expires_at text NOT NULL,
    created_at text
);


--
-- Name: web_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.web_sessions (
    token_hash text NOT NULL,
    user_id text NOT NULL,
    login text NOT NULL,
    login_sid text,
    name text NOT NULL,
    code_hash text NOT NULL,
    established_at text NOT NULL,
    expires_at text NOT NULL
);


--
-- Data for Name: accounts; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.accounts VALUES ('u_QPHPQ7GVM8VYG74G7SYDM4F1T8', 'sample_one', 'scrypt$32768$8$3$c39fKFX_uBBEZoDX_B5kAg$NgqvhELGHr45fj3RKmyzQuKL4eNBaP1QVvKocpR4Mzc', 'active', NULL);
INSERT INTO public.accounts VALUES ('u_6NHMK0S7NGVASCV5M9KTH5SQMG', 'sample_two', 'scrypt$32768$8$3$kEoDBWzWvcBVWidjPMSLBA$CQxrMi69D9hoF6g1TxjUlbH11AfCoc9VpoizIPQJNhk', 'active', NULL);


--
-- Data for Name: activity_last_seen; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: affected_marks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: anchor_artifact_deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: anchor_artifacts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: anchor_deletions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: anchor_principals; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: anchors; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.anchors VALUES ('tn_6WYAC5JXVDXXQVQ4DT61AVW3BF', 69, 0, NULL, NULL);
INSERT INTO public.anchors VALUES ('tn_PWJDAKTKV5SZSPZNRMCJFNMPHF', 69, 0, NULL, NULL);


--
-- Data for Name: artifact_share_index; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: base_sources; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: block_deps; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: catalog; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: confirmations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: control_meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.control_meta VALUES ('format', '7');
INSERT INTO public.control_meta VALUES ('oauth_format', '6');
INSERT INTO public.control_meta VALUES ('accounts_format', '2');
INSERT INTO public.control_meta VALUES ('external_format', '4');
INSERT INTO public.control_meta VALUES ('web_format', '1');
INSERT INTO public.control_meta VALUES ('web_since', '0.5.0');
INSERT INTO public.control_meta VALUES ('server_generation', '1');
INSERT INTO public.control_meta VALUES ('config_fingerprint', '{"v":1,"items":{"trusted_proxies":"4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945","public_url":"741bc41889eaef6eb0a07f6799842846e6f8850b834efeb39f207cdf2bf92dfe","allowed_origins":"4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945","identity":"ea17e25c6c7aa6ef9407f976a670e87e37bc7e2a86b7bd4a3305bb16f1ba6052","handle_keys":"81b4b131bddf8fef828d36ad2a83eaffa1560358aacc4ee63c1055f3a405ff10","deletion_grace":"70db42172addfe80a41f4fc7526dd45c9daee7b94b87905505f690e5d52d3c1d","cell":"url:87de4c0e1fff65dca91263a46fe4d66938f9c25f9a1ce93c14f8f01895d4145a","app_role":"4b8fe979c94915cd5ae5a86be2486e44bce4421fafecd9020dc9267f50efb767","web":"9f3becba6e4b1583b3e19441dde4d59622537d9bd54a94d22262785e485384d0","api_aliases":"4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945","artifact_url":"74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b","viewer_url":"74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b","web_help_url":"74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b","web_home_url":"74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b","host_return_url":"74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b","recent_login_seconds":"284b7e6d788f363f910f7beb1910473e23ce9d6c871f1ce0f31f22a982d48ad4"}}');


--
-- Data for Name: counts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: credentials; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.credentials VALUES ('d331b67579465ed6c18d53ad3ab6682d28dde99bca5d1633147b931c040edb54', 'session', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', 'tn_6WYAC5JXVDXXQVQ4DT61AVW3BF', '2099-01-01T00:00:00.000Z', NULL);
INSERT INTO public.credentials VALUES ('2311a7036587737484ad2f00d3624d86eb28b9e023bda339183043737c8d963c', 'connection', 'ci_JHQK85Z2F6080T681040KBV7QA', 'tn_6WYAC5JXVDXXQVQ4DT61AVW3BF', NULL, NULL);
INSERT INTO public.credentials VALUES ('fd1aaa426fad9de0a213e5d66efc5da27f46bbde95cf580b7c9da038a19cb919', 'connection', 'ci_EMNWDXWFHV7ATGGDPY7318Q825', 'tn_6WYAC5JXVDXXQVQ4DT61AVW3BF', NULL, NULL);
INSERT INTO public.credentials VALUES ('1512bb289162acadd555d542dc613679bd5682eaad7021336280bc2638ddc8c4', 'session', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', 'tn_PWJDAKTKV5SZSPZNRMCJFNMPHF', '2099-01-01T00:00:00.000Z', NULL);
INSERT INTO public.credentials VALUES ('e37a030a8e69219f20dfc2a85e9dc55ca540d07f6e550faf070f39fd64a92fe3', 'connection', 'ci_3VA2KXWWYZHWYD9PE01E4CFG9H', 'tn_PWJDAKTKV5SZSPZNRMCJFNMPHF', NULL, NULL);
INSERT INTO public.credentials VALUES ('78c6107f632f613ca9cea914b3921b4cb8f5cef6e990c2b6417b2ed548556e05', 'connection', 'ci_61AAYE1DK0NVGZF8DXB49V9PSS', 'tn_PWJDAKTKV5SZSPZNRMCJFNMPHF', NULL, NULL);


--
-- Data for Name: deleted_slot_ids; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: deleted_tenants; Type: TABLE DATA; Schema: public; Owner: -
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



--
-- Data for Name: entity_keys; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: erased_stretches; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_ended; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_jti; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_keys; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_logins; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_states; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: external_users; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: field_name_usage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: flags; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: invitations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: last_read; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: log_content; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: log_events; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: meta; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.meta VALUES ('storage_format', '9');
INSERT INTO public.meta VALUES ('ownership_epoch', '0');
INSERT INTO public.meta VALUES ('session_settings', '["SET client_encoding = ''UTF8''","SET TIME ZONE ''UTC''","SET datestyle = ''ISO, YMD''","SET intervalstyle = ''iso_8601''","SET extra_float_digits = 3","SET standard_conforming_strings = on"]');


--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: oauth_clients; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: oauth_codes; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: oauth_device_codes; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: oauth_grants; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: oauth_refresh_tokens; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: partitions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_blocks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_entries; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_items; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pending_operations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_decls; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: premise_edges; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: principal_names; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: principals; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: read_log; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: read_log_rows; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: recent_login_issues; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: request_keys; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: residue_progress; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: row_origins; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: schema_versions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: slots; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sources; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: table_activity; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: task_cursors; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: tenant_deletion_keys; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: tenants; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.tenants VALUES ('tn_6WYAC5JXVDXXQVQ4DT61AVW3BF', 'u_QPHPQ7GVM8VYG74G7SYDM4F1T8', 'main', 'tn_6wyac5jxvdxxqvq4dt61avw3bf', 'active', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.tenants VALUES ('tn_PWJDAKTKV5SZSPZNRMCJFNMPHF', 'u_6NHMK0S7NGVASCV5M9KTH5SQMG', 'main', 'tn_pwjdaktkv5szspznrmcjfnmphf', 'active', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: web_codes; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: web_forms; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: web_logins; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: web_sessions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Name: affected_marks_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.affected_marks_id_seq', 1, false);


--
-- Name: anchor_artifact_deletions_position_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.anchor_artifact_deletions_position_seq', 1, false);


--
-- Name: read_log_n_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.read_log_n_seq', 1, false);


--
-- Name: accounts accounts_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_name_key UNIQUE (name);


--
-- Name: accounts accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);


--
-- Name: activity_last_seen activity_last_seen_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_last_seen
    ADD CONSTRAINT activity_last_seen_pkey PRIMARY KEY (actor);


--
-- Name: affected_marks affected_marks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.affected_marks
    ADD CONSTRAINT affected_marks_pkey PRIMARY KEY (id);


--
-- Name: anchor_artifact_deletions anchor_artifact_deletions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchor_artifact_deletions
    ADD CONSTRAINT anchor_artifact_deletions_pkey PRIMARY KEY (tenant, artifact);


--
-- Name: anchor_artifacts anchor_artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchor_artifacts
    ADD CONSTRAINT anchor_artifacts_pkey PRIMARY KEY (tenant);


--
-- Name: anchor_deletions anchor_deletions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchor_deletions
    ADD CONSTRAINT anchor_deletions_pkey PRIMARY KEY (tenant, "position");


--
-- Name: anchor_principals anchor_principals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchor_principals
    ADD CONSTRAINT anchor_principals_pkey PRIMARY KEY (tenant, "position");


--
-- Name: anchor_principals anchor_principals_tenant_principal_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchor_principals
    ADD CONSTRAINT anchor_principals_tenant_principal_key UNIQUE (tenant, principal);


--
-- Name: anchors anchors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchors
    ADD CONSTRAINT anchors_pkey PRIMARY KEY (tenant);


--
-- Name: artifact_share_index artifact_share_index_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artifact_share_index
    ADD CONSTRAINT artifact_share_index_pkey PRIMARY KEY (share);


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
-- Name: confirmations confirmations_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.confirmations
    ADD CONSTRAINT confirmations_id_key UNIQUE (id);


--
-- Name: confirmations confirmations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.confirmations
    ADD CONSTRAINT confirmations_pkey PRIMARY KEY (hash);


--
-- Name: confirmations confirmations_return_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.confirmations
    ADD CONSTRAINT confirmations_return_hash_key UNIQUE (return_hash);


--
-- Name: control_meta control_meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.control_meta
    ADD CONSTRAINT control_meta_pkey PRIMARY KEY (key);


--
-- Name: counts counts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.counts
    ADD CONSTRAINT counts_pkey PRIMARY KEY (table_id, partition_key);


--
-- Name: credentials credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credentials
    ADD CONSTRAINT credentials_pkey PRIMARY KEY (hash);


--
-- Name: deleted_slot_ids deleted_slot_ids_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deleted_slot_ids
    ADD CONSTRAINT deleted_slot_ids_pkey PRIMARY KEY (slot_id);


--
-- Name: deleted_tenants deleted_tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deleted_tenants
    ADD CONSTRAINT deleted_tenants_pkey PRIMARY KEY (deletion);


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
-- Name: external_ended external_ended_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_ended
    ADD CONSTRAINT external_ended_pkey PRIMARY KEY (issuer, kind, value);


--
-- Name: external_jti external_jti_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_jti
    ADD CONSTRAINT external_jti_pkey PRIMARY KEY (issuer, jti);


--
-- Name: external_keys external_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_keys
    ADD CONSTRAINT external_keys_pkey PRIMARY KEY (table_id, key_values);


--
-- Name: external_logins external_logins_cookie_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_logins
    ADD CONSTRAINT external_logins_cookie_hash_key UNIQUE (cookie_hash);


--
-- Name: external_logins external_logins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_logins
    ADD CONSTRAINT external_logins_pkey PRIMARY KEY (id);


--
-- Name: external_states external_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_states
    ADD CONSTRAINT external_states_pkey PRIMARY KEY (state_hash);


--
-- Name: external_users external_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_users
    ADD CONSTRAINT external_users_pkey PRIMARY KEY (issuer, subject);


--
-- Name: external_users external_users_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_users
    ADD CONSTRAINT external_users_user_id_key UNIQUE (user_id);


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
-- Name: invitations invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_pkey PRIMARY KEY (id);


--
-- Name: invitations invitations_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_token_hash_key UNIQUE (token_hash);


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
-- Name: oauth_clients oauth_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_clients
    ADD CONSTRAINT oauth_clients_pkey PRIMARY KEY (client_id);


--
-- Name: oauth_codes oauth_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_codes
    ADD CONSTRAINT oauth_codes_pkey PRIMARY KEY (hash);


--
-- Name: oauth_device_codes oauth_device_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_device_codes
    ADD CONSTRAINT oauth_device_codes_pkey PRIMARY KEY (device_hash);


--
-- Name: oauth_device_codes oauth_device_codes_user_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_device_codes
    ADD CONSTRAINT oauth_device_codes_user_code_key UNIQUE (user_code);


--
-- Name: oauth_grants oauth_grants_code_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_grants
    ADD CONSTRAINT oauth_grants_code_hash_key UNIQUE (code_hash);


--
-- Name: oauth_grants oauth_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_grants
    ADD CONSTRAINT oauth_grants_pkey PRIMARY KEY (id);


--
-- Name: oauth_refresh_tokens oauth_refresh_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_refresh_tokens
    ADD CONSTRAINT oauth_refresh_tokens_pkey PRIMARY KEY (hash);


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
-- Name: pending_operations pending_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_operations
    ADD CONSTRAINT pending_operations_pkey PRIMARY KEY (id);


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
-- Name: principal_names principal_names_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.principal_names
    ADD CONSTRAINT principal_names_pkey PRIMARY KEY (tenant, principal);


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
-- Name: recent_login_issues recent_login_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recent_login_issues
    ADD CONSTRAINT recent_login_issues_pkey PRIMARY KEY (tenant, connection);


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
-- Name: table_activity table_activity_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.table_activity
    ADD CONSTRAINT table_activity_pkey PRIMARY KEY (table_id);


--
-- Name: task_cursors task_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_cursors
    ADD CONSTRAINT task_cursors_pkey PRIMARY KEY (task);


--
-- Name: tenant_deletion_keys tenant_deletion_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_deletion_keys
    ADD CONSTRAINT tenant_deletion_keys_pkey PRIMARY KEY (key_hash);


--
-- Name: tenants tenants_cell_database_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_cell_database_key UNIQUE (cell, database);


--
-- Name: tenants tenants_cell_staging_database_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_cell_staging_database_key UNIQUE (cell, staging_database);


--
-- Name: tenants tenants_owner_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_owner_key UNIQUE (owner);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: tenants tenants_state; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.tenants
    ADD CONSTRAINT tenants_state CHECK ((state = ANY (ARRAY['creating'::text, 'active'::text, 'deleting'::text, 'purging'::text, 'unconfirmed'::text]))) NOT VALID;


--
-- Name: web_codes web_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.web_codes
    ADD CONSTRAINT web_codes_pkey PRIMARY KEY (code_hash);


--
-- Name: web_forms web_forms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.web_forms
    ADD CONSTRAINT web_forms_pkey PRIMARY KEY (hash);


--
-- Name: web_logins web_logins_cookie_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.web_logins
    ADD CONSTRAINT web_logins_cookie_hash_key UNIQUE (cookie_hash);


--
-- Name: web_logins web_logins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.web_logins
    ADD CONSTRAINT web_logins_pkey PRIMARY KEY (id);


--
-- Name: web_sessions web_sessions_code_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.web_sessions
    ADD CONSTRAINT web_sessions_code_hash_key UNIQUE (code_hash);


--
-- Name: web_sessions web_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.web_sessions
    ADD CONSTRAINT web_sessions_pkey PRIMARY KEY (token_hash);


--
-- Name: affected_marks_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_actor ON public.affected_marks USING btree (actor, table_id) WHERE (actor IS NOT NULL);


--
-- Name: affected_marks_lifted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_lifted ON public.affected_marks USING btree (lifted_by) WHERE (lifted_by IS NOT NULL);


--
-- Name: affected_marks_read; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_read ON public.affected_marks USING btree (read_id);


--
-- Name: affected_marks_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX affected_marks_target ON public.affected_marks USING btree (table_id, target);


--
-- Name: anchor_deletions_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX anchor_deletions_due ON public.anchor_deletions USING btree ((((entry)::jsonb ->> 'dueAt'::text))) WHERE (((entry)::jsonb ->> 'state'::text) = ANY (ARRAY['pending'::text, 'intent'::text]));


--
-- Name: artifact_share_index_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX artifact_share_index_tenant ON public.artifact_share_index USING btree (tenant, artifact, user_id);


--
-- Name: artifact_share_index_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX artifact_share_index_user ON public.artifact_share_index USING btree (user_id);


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
-- Name: confirmations_object; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX confirmations_object ON public.confirmations USING btree (tenant, kind, object, issuer) WHERE ((used_at IS NULL) AND (voided_at IS NULL));


--
-- Name: credentials_grant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credentials_grant ON public.credentials USING btree (grant_id);


--
-- Name: credentials_principal; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credentials_principal ON public.credentials USING btree (tenant, principal);


--
-- Name: deleted_tenants_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX deleted_tenants_tenant ON public.deleted_tenants USING btree (tenant);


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
-- Name: external_ended_keep_until; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_ended_keep_until ON public.external_ended USING btree (keep_until);


--
-- Name: external_jti_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_jti_expires_at ON public.external_jti USING btree (expires_at);


--
-- Name: external_keys_holder; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_keys_holder ON public.external_keys USING btree (holder_row);


--
-- Name: external_keys_yielded; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_keys_yielded ON public.external_keys USING btree (yielded_row) WHERE (yielded_row IS NOT NULL);


--
-- Name: external_logins_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_logins_expires_at ON public.external_logins USING btree (expires_at);


--
-- Name: external_states_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX external_states_expires_at ON public.external_states USING btree (expires_at);


--
-- Name: invitations_accepted_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitations_accepted_by ON public.invitations USING btree (accepted_by);


--
-- Name: invitations_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitations_expires_at ON public.invitations USING btree (expires_at);


--
-- Name: invitations_result_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX invitations_result_id ON public.invitations USING btree (tenant, kind, result_id) WHERE (result_id IS NOT NULL);


--
-- Name: invitations_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitations_tenant ON public.invitations USING btree (tenant);


--
-- Name: log_events_head_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_actor ON public.log_events USING btree (actor, seq) WHERE (seq = op);


--
-- Name: log_events_head_deletion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_deletion ON public.log_events USING btree (slot, seq) WHERE ((seq = op) AND (type = ANY (ARRAY['deletion.confirmed'::text, 'deletion.cancelled'::text, 'deletion.executed'::text])));


--
-- Name: log_events_head_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_slot ON public.log_events USING btree (slot, seq) WHERE ((seq = op) AND (slot IS NOT NULL));


--
-- Name: log_events_head_unslotted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX log_events_head_unslotted ON public.log_events USING btree (seq) WHERE ((seq = op) AND (slot IS NULL));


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
-- Name: oauth_grants_login; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX oauth_grants_login ON public.oauth_grants USING btree (login) WHERE (voided_at IS NULL);


--
-- Name: oauth_grants_login_sid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX oauth_grants_login_sid ON public.oauth_grants USING btree (login_sid) WHERE (voided_at IS NULL);


--
-- Name: oauth_grants_principal; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX oauth_grants_principal ON public.oauth_grants USING btree (principal);


--
-- Name: oauth_refresh_tokens_grant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX oauth_refresh_tokens_grant ON public.oauth_refresh_tokens USING btree (grant_id);


--
-- Name: pending_blocks_deletion; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_blocks_deletion ON public.pending_blocks USING btree (deletion_seq);


--
-- Name: pending_items_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_items_target ON public.pending_items USING btree (target_table, target_row);


--
-- Name: pending_operations_login; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pending_operations_login ON public.pending_operations USING btree (login) WHERE (login IS NOT NULL);


--
-- Name: pending_operations_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_operations_session ON public.pending_operations USING btree (web_session) WHERE (state = 'waiting'::text);


--
-- Name: pending_operations_sid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_operations_sid ON public.pending_operations USING btree (user_id, login_sid) WHERE (login_sid IS NOT NULL);


--
-- Name: pending_operations_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_operations_tenant ON public.pending_operations USING btree (tenant);


--
-- Name: pending_operations_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pending_operations_user ON public.pending_operations USING btree (user_id) WHERE (state = 'waiting'::text);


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
-- Name: recent_login_issues_login; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recent_login_issues_login ON public.recent_login_issues USING btree (user_id, auth_time);


--
-- Name: request_keys_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX request_keys_at ON public.request_keys USING btree (at);


--
-- Name: table_activity_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX table_activity_slot ON public.table_activity USING btree (slot_id, last_op);


--
-- Name: web_codes_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX web_codes_expires ON public.web_codes USING btree (expires_at);


--
-- Name: web_codes_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX web_codes_user ON public.web_codes USING btree (user_id);


--
-- Name: web_logins_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX web_logins_user ON public.web_logins USING btree (user_id);


--
-- Name: web_sessions_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX web_sessions_expires ON public.web_sessions USING btree (expires_at);


--
-- Name: web_sessions_login; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX web_sessions_login ON public.web_sessions USING btree (login);


--
-- Name: web_sessions_login_sid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX web_sessions_login_sid ON public.web_sessions USING btree (login_sid);


--
-- Name: web_sessions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX web_sessions_user ON public.web_sessions USING btree (user_id);


--
-- Name: anchor_deletions anchor_deletions_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchor_deletions
    ADD CONSTRAINT anchor_deletions_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.anchors(tenant);


--
-- Name: anchor_principals anchor_principals_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anchor_principals
    ADD CONSTRAINT anchor_principals_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.anchors(tenant);


--
-- Name: artifact_share_index artifact_share_index_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artifact_share_index
    ADD CONSTRAINT artifact_share_index_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: confirmations confirmations_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.confirmations
    ADD CONSTRAINT confirmations_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: credentials credentials_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credentials
    ADD CONSTRAINT credentials_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: external_logins external_logins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_logins
    ADD CONSTRAINT external_logins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.external_users(user_id);


--
-- Name: invitations invitations_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: oauth_codes oauth_codes_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_codes
    ADD CONSTRAINT oauth_codes_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: oauth_device_codes oauth_device_codes_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_device_codes
    ADD CONSTRAINT oauth_device_codes_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: oauth_grants oauth_grants_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_grants
    ADD CONSTRAINT oauth_grants_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: oauth_refresh_tokens oauth_refresh_tokens_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_refresh_tokens
    ADD CONSTRAINT oauth_refresh_tokens_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.oauth_grants(id);


--
-- Name: pending_operations pending_operations_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pending_operations
    ADD CONSTRAINT pending_operations_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: principal_names principal_names_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.principal_names
    ADD CONSTRAINT principal_names_tenant_fkey FOREIGN KEY (tenant) REFERENCES public.tenants(id);


--
-- Name: web_logins web_logins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.web_logins
    ADD CONSTRAINT web_logins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.accounts(id);


--
-- PostgreSQL database dump complete
--

\unrestrict 15IASJ3ahcyu6Kb4Nle7eildO6XK3HiMpjfzy8aWp3rVm6qOLsM3BHdoSnPRulV

