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

/**
 * Which layers of isolation a tenant has, and when one, why: `local` (local mode); `no_role` (no
 * role it may set, and no `CREATEROLE` to make one); `role_attributes` (the role is not a `NOLOGIN`
 * role with no other attributes); `inherits` (the service's role has the role's privileges through
 * some membership that inherits); `superuser`; `reaches` (the service's role can use the schema on
 * its own all the same, by a predefined role such as `pg_read_all_data` or otherwise).
 */
export type AppLayers =
  | { readonly layers: 2 }
  | {
      readonly layers: 1;
      readonly why: "local" | "no_role" | "role_attributes" | "inherits" | "superuser" | "reaches";
    };

/**
 * The application-layer storage cannot be used: its format is not this version's (`outdated`), its
 * format row is missing (`no_format`), or it could not be opened (`unopened`: the role it is owned
 * by cannot be set, the schema cannot be read, and the like). Only the operations that use it are
 * refused (`unavailable`); the kernel serves as usual (02-architecture §8).
 */
export class AppStorageUnavailable extends Error {
  override readonly name = "AppStorageUnavailable";
  readonly code = "unavailable";
  readonly reason: "outdated" | "no_format" | "unopened";
  readonly format: number | undefined;
  readonly sqlState: string | undefined;
  constructor(
    reason: "outdated" | "no_format" | "unopened",
    message: string,
    o: { readonly format?: number; readonly sqlState?: string } = {},
  ) {
    super(message);
    this.reason = reason;
    this.format = o.format;
    this.sqlState = o.sqlState;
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
    "SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = $1",
    [S],
  );
  return r.rows[0]?.owner;
}

/** What the database says of the service's role and the application-layer role. */
interface RoleState {
  readonly me: string;
  readonly superuser: boolean;
  readonly createrole: boolean;
  /** Undefined when there is no such role. */
  readonly role?: {
    /** `NOLOGIN` and no other attribute (02-architecture §8). */
    readonly plain: boolean;
    /** The service's role may set it (a grant with `SET`). */
    readonly settable: boolean;
    /** The service's role has its privileges without setting it, through any chain that inherits. */
    readonly inherited: boolean;
  };
}

async function roleStateOf(tx: AppTx, role: string): Promise<RoleState> {
  const me = await tx.query<{ me: string; superuser: boolean; createrole: boolean }>(
    `SELECT current_user AS me, rolsuper AS superuser, rolcreaterole AS createrole
       FROM pg_roles WHERE rolname = current_user`,
  );
  const self = me.rows[0] as { me: string; superuser: boolean; createrole: boolean };
  const r = await tx.query<{ plain: boolean; settable: boolean; inherited: boolean }>(
    `SELECT NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS plain,
            pg_has_role(current_user, oid, 'SET') AS settable,
            pg_has_role(current_user, oid, 'USAGE') AS inherited
       FROM pg_roles WHERE rolname = $1`,
    [role],
  );
  const row = r.rows[0];
  return {
    me: self.me,
    superuser: self.superuser,
    createrole: self.createrole,
    ...(row !== undefined
      ? { role: { plain: row.plain, settable: row.settable, inherited: row.inherited } }
      : {}),
  };
}

/** The layers the role would give a schema made now, before the schema says more. */
function layersOf(s: RoleState): AppLayers {
  // A superuser passes every privilege check: a role would isolate nothing.
  if (s.superuser) return { layers: 1, why: "superuser" };
  if (s.role === undefined || !s.role.settable) return { layers: 1, why: "no_role" };
  if (!s.role.plain) return { layers: 1, why: "role_attributes" };
  if (s.role.inherited) return { layers: 1, why: "inherits" };
  return { layers: 2 };
}

/**
 * Whether the service's role can use the schema without setting a role: what the second layer
 * must deny (by a predefined role such as `pg_read_all_data`, or any other way). Asked as the
 * service's role, so outside any role set.
 */
async function reaches(tx: AppTx): Promise<boolean> {
  const r = await tx.query<{ usage: boolean }>(
    "SELECT has_schema_privilege(current_user, $1, 'USAGE') AS usage",
    [S],
  );
  return r.rows[0]?.usage === true;
}

/** Runs `statement` in a savepoint, a failure with one of `states` taken as done by another. */
async function tolerating(tx: AppTx, statement: string, states: readonly string[]): Promise<void> {
  await tx.query("SAVEPOINT app_role");
  try {
    await tx.query(statement);
    await tx.query("RELEASE SAVEPOINT app_role");
  } catch (e) {
    await tx.query("ROLLBACK TO SAVEPOINT app_role");
    if (!states.includes(sqlStateOf(e) ?? "")) throw e;
  }
}

/**
 * Makes the role and grants the service's role its membership, when the service's role may
 * (`CREATEROLE`) and the role is not there or not granted. Two processes making it at once: the
 * one that loses finds it made (`42710`, or `23505` from the catalog's unique index). A grant this
 * role may not make (`42501`, a role another made): left ungranted, the first layer then.
 */
async function makeRole(tx: AppTx, role: string, s: RoleState): Promise<void> {
  if (s.superuser || !s.createrole) return;
  if (s.role === undefined)
    await tolerating(tx, `CREATE ROLE ${ident(role)} NOLOGIN`, ["42710", "23505"]);
  const again = await roleStateOf(tx, role);
  if (again.role !== undefined && !again.role.settable)
    await tolerating(tx, `GRANT ${ident(role)} TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`, [
      "42501",
      "23505",
    ]);
}

/** What opening the storage found or did. */
export interface AppStorageOpened {
  /** The schema was made now. */
  readonly made: boolean;
  /** Its layers, as they hold now (the schema's owner, then what the service's role can do). */
  readonly layers: AppLayers;
  /** For a schema of the first layer in server mode: the role could give it two now. */
  readonly could?: 2;
  /** The schema's format (this version's: another is refused with `AppStorageUnavailable`). */
  readonly format: number;
}

/**
 * Opens the tenant's application-layer storage in `tx`, a write transaction holding the tenant's
 * lock (02-architecture §8: made and upgraded under the same lock as the tenant storage's
 * upgrade). Makes the schema when there is none, deciding its layers; upgrades an older format
 * step by step. Throws `AppStorageUnavailable` for a newer format, a missing format row, or a
 * schema it cannot use; a caller serves the kernel all the same.
 */
export async function openAppStorage(
  tx: AppTx,
  o: { readonly mode: "local" | "server"; readonly role: string },
): Promise<AppStorageOpened> {
  const owner = await ownerOf(tx);
  if (owner === undefined) {
    let layers: AppLayers = { layers: 1, why: "local" };
    if (o.mode === "server") {
      let s = await roleStateOf(tx, o.role);
      const before = layersOf(s);
      if (before.layers === 1 && before.why === "no_role") {
        await makeRole(tx, o.role, s);
        s = await roleStateOf(tx, o.role);
      }
      layers = layersOf(s);
    }
    if (layers.layers === 2) {
      await tx.query(`CREATE SCHEMA ${S} AUTHORIZATION ${ident(o.role)}`);
      await tx.query(`SET LOCAL ROLE ${ident(o.role)}`);
      for (const st of FORMAT_1) await tx.query(st);
      await tx.query("RESET ROLE");
      // Made with the role: the service's role must not reach it on its own all the same.
      if (await reaches(tx)) layers = { layers: 1, why: "reaches" };
    } else {
      await tx.query(`CREATE SCHEMA ${S}`);
      for (const st of FORMAT_1) await tx.query(st);
    }
    return { made: true, layers, format: APP_FORMAT };
  }
  const format = await withAppRole(tx, o.role, owner, async () => {
    const f = await formatOf(tx);
    if (f > APP_FORMAT)
      throw new AppStorageUnavailable("outdated", `format ${f}, newer than this version's`, {
        format: f,
      });
    for (let x = f; x < APP_FORMAT; x++) {
      for (const st of STEPS[x] ?? []) await tx.query(st);
      await tx.query(`UPDATE ${S}.app_meta SET value = $1 WHERE key = 'format'`, [String(x + 1)]);
    }
    return APP_FORMAT;
  });
  if (o.mode === "local") return { made: false, layers: { layers: 1, why: "local" }, format };
  const s = await roleStateOf(tx, o.role);
  if (owner === o.role) {
    // Owned by the role: two layers, unless the service's role reaches it on its own, or no
    // longer may not (the role become a superuser's, inherited, or the like) — checked each time.
    const now = layersOf(s);
    const layers: AppLayers =
      now.layers === 2 && (await reaches(tx)) ? { layers: 1, why: "reaches" } : now;
    return { made: false, layers, format };
  }
  const now = layersOf(s);
  return {
    made: false,
    layers: now.layers === 1 ? now : { layers: 1, why: "no_role" },
    format,
    ...(now.layers === 2 ? { could: 2 as const } : {}),
  };
}

/** The format the schema records; `no_format` when the row is not there or not a number. */
async function formatOf(tx: AppTx): Promise<number> {
  const r = await tx.query<{ value: string }>(
    `SELECT value FROM ${S}.app_meta WHERE key = 'format'`,
  );
  const f = Number(r.rows[0]?.value);
  if (!Number.isSafeInteger(f) || f < 1)
    throw new AppStorageUnavailable("no_format", "the application-layer storage records no format");
  return f;
}

/**
 * Runs `fn` with the application-layer role set when it owns the schema, and resets it after.
 * A schema owned by neither `role` nor the service's role (`SAVESLOT_APP_ROLE` changed since it
 * was made) or a role that cannot be set: `unopened`. When `fn` fails, the role is reset if the
 * transaction still takes a statement, and the error `fn` threw is the one thrown.
 */
async function withAppRole<T>(
  tx: AppTx,
  role: string,
  owner: string,
  fn: () => Promise<T>,
): Promise<T> {
  const me = (await tx.query<{ me: string }>("SELECT current_user AS me")).rows[0]?.me;
  if (owner === me) return fn();
  if (owner !== role)
    throw new AppStorageUnavailable(
      "unopened",
      `the application-layer storage is owned by ${owner}, not by ${role}`,
    );
  try {
    await tx.query(`SET LOCAL ROLE ${ident(role)}`);
  } catch (e) {
    const sqlState = sqlStateOf(e);
    throw new AppStorageUnavailable("unopened", `the role ${role} cannot be set`, {
      ...(sqlState !== undefined ? { sqlState } : {}),
    });
  }
  let out: T;
  try {
    out = await fn();
  } catch (e) {
    // An aborted transaction takes no statement; its rollback ends the role with it.
    await tx.query("RESET ROLE").catch(() => undefined);
    throw e;
  }
  await tx.query("RESET ROLE");
  return out;
}

/**
 * Uses the application-layer storage in `tx` (02-architecture §8): the role set when it owns the
 * schema, the format checked first, the role reset after, so the rest of the transaction runs as
 * the service's role again. A format not this version's, or none: `AppStorageUnavailable`.
 */
export async function withAppStorage<T>(
  tx: AppTx,
  role: string,
  fn: (tx: AppTx) => Promise<T>,
): Promise<T> {
  const owner = await ownerOf(tx);
  if (owner === undefined)
    throw new AppStorageUnavailable("unopened", "the tenant has no application-layer storage");
  return withAppRole(tx, role, owner, async () => {
    const format = await formatOf(tx);
    if (format !== APP_FORMAT)
      throw new AppStorageUnavailable("outdated", `format ${format}, not this version's`, {
        format,
      });
    return fn(tx);
  });
}

/** An error of opening the storage as `AppStorageUnavailable`: as it is, or `unopened` with its SQLSTATE. */
export function unavailableOf(e: unknown): AppStorageUnavailable {
  if (e instanceof AppStorageUnavailable) return e;
  const sqlState = sqlStateOf(e);
  return new AppStorageUnavailable(
    "unopened",
    "the application-layer storage could not be opened",
    {
      ...(sqlState !== undefined ? { sqlState } : {}),
    },
  );
}

/**
 * A failure that says nothing of the storage: a conflict (40), the connection (08, or the store's
 * `connection_failed`, `connection_lost`, `commit_unknown`), the server shutting down or starting
 * (57P01 to 57P03). Opening again may succeed.
 */
function transient(e: unknown): boolean {
  const s = sqlStateOf(e);
  if (s === undefined) return false;
  return (
    s.startsWith("40") ||
    s.startsWith("08") ||
    s === "57P01" ||
    s === "57P02" ||
    s === "57P03" ||
    s === "connection_failed" ||
    s === "connection_lost" ||
    s === "commit_unknown"
  );
}

/**
 * Opens the application-layer storage of `store` in a write transaction of its own: what was found
 * or made, or why it cannot be used. A transient failure is tried once more (opening is idempotent:
 * a schema made by a commit that seemed lost is found); a second, or any other, is the storage
 * unavailable, and the tenant serves the kernel all the same.
 */
export async function openAppStorageOf(
  store: { write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> },
  o: { readonly mode: "local" | "server"; readonly role: string },
): Promise<AppStorageOpened | AppStorageUnavailable> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await store.write((tx) => openAppStorage(tx, o));
    } catch (e) {
      if (attempt === 1 && transient(e)) continue;
      return unavailableOf(e);
    }
  }
}
