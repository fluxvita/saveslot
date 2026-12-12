// Application-layer storage (02-architecture §8 «Application-layer storage»): a schema of its own
// in the tenant database, beside the kernel's tables and unknown to the kernel, holding
// application-layer data built on slot data (in this version, Artifacts). It is made when a tenant
// is opened and has none, upgraded in place by its own format (`app_meta`), and every transaction
// that uses it checks that format first.
//
// Two layers of isolation. The first is the kernel's: restricted SQL resolves names only through
// its catalog. The second, in server mode when the conditions are met, is a database role: the
// application-layer role owns the schema and its tables, the service's role is its member
// `WITH INHERIT FALSE, SET TRUE`, and only a transaction that uses this storage sets the role, for
// as long as it uses it. Restricted SQL runs as the service's role and never sets one, so it cannot
// reach the schema. Which layer a tenant has is decided when its schema is made and told by the
// schema's owner from then on.

import type { Tx } from "@fluxvita/saveslot-kernel";

/** The schema's name: fixed (06-cli §4.1 `SAVESLOT_APP_ROLE` names the role, not this). */
export const APP_SCHEMA = "saveslot_app";
/** The application-layer role by default (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
export const DEFAULT_APP_ROLE = "saveslot_app";
/** The format of the application-layer schema this version writes. */
export const APP_FORMAT = 1;

/** What a statement runs on: a transaction of the tenant's store. */
export type AppTx = Pick<Tx, "query">;

/** Which layers of isolation a tenant has, and when one, why. */
export type AppLayers =
  | { readonly layers: 2 }
  | { readonly layers: 1; readonly why: "local" | "no_role" | "inherits" | "superuser" };

/** The schema's format is newer than this process knows: its operations are refused. */
export class AppStorageOutdated extends Error {
  override readonly name = "AppStorageOutdated";
  readonly code = "unavailable";
  readonly reason = "outdated";
  readonly format: number;
  constructor(format: number) {
    super(`application-layer storage of format ${format}, not this version's ${APP_FORMAT}`);
    this.format = format;
  }
}

const T = 'TEXT COLLATE "C"';
const S = APP_SCHEMA;

/**
 * Format 1 (02-architecture §8 «Application-layer storage», «Tables»), statement by statement.
 * No user text in `artifact_requests` (only IDs, numbers and a hash); the Spec as text, not JSONB,
 * which would not keep the order of keys.
 */
const FORMAT_1: readonly string[] = [
  `CREATE TABLE ${S}.app_meta (key ${T} PRIMARY KEY, value ${T} NOT NULL)`,
  `CREATE TABLE ${S}.artifacts (
  id ${T} PRIMARY KEY,
  slot_id ${T} NOT NULL,
  rev INTEGER NOT NULL CHECK (rev >= 1),
  created_by ${T} NOT NULL,
  created_at ${T} NOT NULL,
  updated_by ${T} NOT NULL,
  updated_at ${T} NOT NULL,
  health ${T} NOT NULL CHECK (health IN ('ok', 'broken', 'source_removed'))
)`,
  `CREATE INDEX artifacts_slot ON ${S}.artifacts (slot_id)`,
  `CREATE TABLE ${S}.artifact_revisions (
  artifact_id ${T} NOT NULL REFERENCES ${S}.artifacts (id) ON DELETE CASCADE,
  rev INTEGER NOT NULL CHECK (rev >= 1),
  spec ${T} NOT NULL,
  -- The comparison baselines of each insight: keyed hashes with the log position they were
  -- computed at (12-artifacts/03-evaluation §5); none until one is computed.
  baselines JSONB,
  principal ${T} NOT NULL,
  at ${T} NOT NULL,
  note ${T},
  PRIMARY KEY (artifact_id, rev)
)`,
  `CREATE TABLE ${S}.artifact_requests (
  caller ${T} NOT NULL,
  request_key ${T} NOT NULL,
  request_hash ${T} NOT NULL,
  expires_at ${T} NOT NULL,
  artifact_id ${T} NOT NULL,
  rev INTEGER NOT NULL,
  rev_token ${T} NOT NULL,
  revisions_deleted INTEGER,
  PRIMARY KEY (caller, request_key)
)`,
  `CREATE INDEX artifact_requests_artifact ON ${S}.artifact_requests (artifact_id)`,
  `CREATE INDEX artifact_requests_expires ON ${S}.artifact_requests (expires_at)`,
  `INSERT INTO ${S}.app_meta (key, value) VALUES ('format', '${APP_FORMAT}')`,
];

/** The steps from each earlier format to the next: none yet. */
const STEPS: Readonly<Record<number, readonly string[]>> = {};

/** The SQLSTATE of a database error, as the backends give it (`code` or `sqlState`). */
const sqlStateOf = (e: unknown): string | undefined => {
  const x = e as { code?: unknown; sqlState?: unknown } | null;
  return typeof x?.sqlState === "string"
    ? x.sqlState
    : typeof x?.code === "string"
      ? x.code
      : undefined;
};

/** A role's name as an identifier: quoted, inner quotes doubled. */
export const ident = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** The schema's owner, or undefined when there is no schema. */
async function ownerOf(tx: AppTx): Promise<string | undefined> {
  const r = await tx.query<{ owner: string }>(
    `SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = $1`,
    [S],
  );
  return r.rows[0]?.owner;
}

interface Membership {
  readonly me: string;
  readonly superuser: boolean;
  readonly createrole: boolean;
  readonly exists: boolean;
  /** Undefined when the service's role is not a member of the role. */
  readonly member?: { readonly inherit: boolean; readonly set: boolean };
}

async function membershipOf(tx: AppTx, role: string): Promise<Membership> {
  const me = await tx.query<{ me: string; superuser: boolean; createrole: boolean }>(
    `SELECT current_user AS me, rolsuper AS superuser, rolcreaterole AS createrole
       FROM pg_roles WHERE rolname = current_user`,
  );
  const row = me.rows[0] as { me: string; superuser: boolean; createrole: boolean };
  const exists = await tx.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
  const m = await tx.query<{ inherit: boolean; set: boolean }>(
    `SELECT m.inherit_option AS inherit, m.set_option AS set
       FROM pg_auth_members m
       JOIN pg_roles r ON r.oid = m.roleid
       JOIN pg_roles u ON u.oid = m.member
      WHERE r.rolname = $1 AND u.rolname = current_user`,
    [role],
  );
  // A role may be granted more than once (by different grantors): it inherits when any grant
  // does, and can be set when any grant lets it.
  const member =
    m.rows.length === 0
      ? undefined
      : { inherit: m.rows.some((x) => x.inherit), set: m.rows.some((x) => x.set) };
  return {
    me: row.me,
    superuser: row.superuser,
    createrole: row.createrole,
    exists: exists.rows.length > 0,
    ...(member !== undefined ? { member } : {}),
  };
}

/** The layers the role would give a schema made now, the role as the database has it. */
function layersOf(m: Membership): AppLayers {
  // A superuser passes every privilege check: a role would isolate nothing.
  if (m.superuser) return { layers: 1, why: "superuser" };
  if (!m.exists || m.member === undefined || !m.member.set) return { layers: 1, why: "no_role" };
  if (m.member.inherit) return { layers: 1, why: "inherits" };
  return { layers: 2 };
}

/**
 * Makes the role and grants the service's role its membership, when the service's role may
 * (`CREATEROLE`) and the role is not there or not granted. Two processes making it at once: the
 * one that loses finds it made.
 */
async function makeRole(tx: AppTx, role: string, m: Membership): Promise<void> {
  if (m.superuser || !m.createrole) return;
  if (!m.exists) {
    // In a savepoint: a role another process just made is no failure of this transaction.
    await tx.query("SAVEPOINT app_role");
    try {
      await tx.query(`CREATE ROLE ${ident(role)} NOLOGIN`);
      await tx.query("RELEASE SAVEPOINT app_role");
    } catch (e) {
      await tx.query("ROLLBACK TO SAVEPOINT app_role");
      if (sqlStateOf(e) !== "42710") throw e;
    }
  }
  const again = await membershipOf(tx, role);
  if (again.member === undefined || !again.member.set) {
    // A role another made, which this one may not grant (no ADMIN on it): left ungranted, and
    // the schema made with the first layer.
    await tx.query("SAVEPOINT app_grant");
    try {
      await tx.query(`GRANT ${ident(role)} TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`);
      await tx.query("RELEASE SAVEPOINT app_grant");
    } catch (e) {
      await tx.query("ROLLBACK TO SAVEPOINT app_grant");
      if (sqlStateOf(e) !== "42501") throw e;
    }
  }
}

/** What opening the storage found or did. */
export interface AppStorageOpened {
  /** The schema was made now. */
  readonly made: boolean;
  /** Its layers (as made now, or as its owner says). */
  readonly layers: AppLayers;
  /** For a schema of the first layer in server mode: the role could give it two now. */
  readonly could?: 2;
  /** The schema's format; newer than this version's means its operations are refused. */
  readonly format: number;
}

/**
 * Opens the tenant's application-layer storage in `tx`, a write transaction holding the tenant's
 * lock (02-architecture §8: made and upgraded under the same lock as the tenant storage's
 * upgrade). Makes the schema when there is none, deciding its layers; upgrades an older format
 * step by step; leaves a newer one as it is.
 */
export async function openAppStorage(
  tx: AppTx,
  o: { readonly mode: "local" | "server"; readonly role: string },
): Promise<AppStorageOpened> {
  const owner = await ownerOf(tx);
  if (owner === undefined) {
    let layers: AppLayers = { layers: 1, why: "local" };
    if (o.mode === "server") {
      let m = await membershipOf(tx, o.role);
      const before = layersOf(m);
      if (before.layers === 1 && before.why === "no_role") {
        await makeRole(tx, o.role, m);
        m = await membershipOf(tx, o.role);
      }
      layers = layersOf(m);
    }
    if (layers.layers === 2) {
      await tx.query(`CREATE SCHEMA ${S} AUTHORIZATION ${ident(o.role)}`);
      await tx.query(`SET LOCAL ROLE ${ident(o.role)}`);
    } else await tx.query(`CREATE SCHEMA ${S}`);
    try {
      for (const st of FORMAT_1) await tx.query(st);
    } finally {
      if (layers.layers === 2) await tx.query("RESET ROLE");
    }
    return { made: true, layers, format: APP_FORMAT };
  }
  const opened = await withAppRole(tx, o.role, owner, async () => {
    const format = await formatOf(tx);
    for (let f = format; f < APP_FORMAT; f++) {
      for (const st of STEPS[f] ?? []) await tx.query(st);
      await tx.query(`UPDATE ${S}.app_meta SET value = $1 WHERE key = 'format'`, [String(f + 1)]);
    }
    return Math.max(format, APP_FORMAT);
  });
  let layers: AppLayers;
  let could: 2 | undefined;
  if (o.mode === "local") layers = { layers: 1, why: "local" };
  else {
    const m = await membershipOf(tx, o.role);
    const now = layersOf(m);
    if (owner === o.role) layers = { layers: 2 };
    else {
      layers = now.layers === 1 ? now : { layers: 1, why: "no_role" };
      if (now.layers === 2) could = 2;
    }
  }
  return { made: false, layers, format: opened, ...(could !== undefined ? { could } : {}) };
}

async function formatOf(tx: AppTx): Promise<number> {
  const r = await tx.query<{ value: string }>(
    `SELECT value FROM ${S}.app_meta WHERE key = 'format'`,
  );
  return Number(r.rows[0]?.value);
}

/** Runs `fn` with the application-layer role set when it owns the schema, and resets it after. */
async function withAppRole<T>(
  tx: AppTx,
  role: string,
  owner: string,
  fn: () => Promise<T>,
): Promise<T> {
  const me = (await tx.query<{ me: string }>("SELECT current_user AS me")).rows[0]?.me;
  const set = owner === role && owner !== me;
  if (set) await tx.query(`SET LOCAL ROLE ${ident(role)}`);
  try {
    return await fn();
  } finally {
    if (set) await tx.query("RESET ROLE");
  }
}

/**
 * Uses the application-layer storage in `tx` (02-architecture §8): the role set when it owns the
 * schema, the format checked first, the role reset after, so the rest of the transaction runs as
 * the service's role again. A newer format: `AppStorageOutdated`, nothing done.
 */
export async function withAppStorage<T>(
  tx: AppTx,
  role: string,
  fn: (tx: AppTx) => Promise<T>,
): Promise<T> {
  const owner = await ownerOf(tx);
  if (owner === undefined) throw new Error("the tenant has no application-layer storage");
  return withAppRole(tx, role, owner, async () => {
    const format = await formatOf(tx);
    if (format !== APP_FORMAT) throw new AppStorageOutdated(format);
    return fn(tx);
  });
}
