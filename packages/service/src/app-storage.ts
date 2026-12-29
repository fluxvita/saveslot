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
// schema's owner from then on; a schema of the first layer is moved to the role at an opening once
// the role can be used (`moveToRole`).

import type { Tx } from "@fluxvita/saveslot-kernel";

/** The schema's name: fixed (06-cli §4.1 `SAVESLOT_APP_ROLE` names the role, not this). */
export const APP_SCHEMA = "saveslot_app";
/** The application-layer role by default (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
export const DEFAULT_APP_ROLE = "saveslot_app";
/** The format of the application-layer schema this version writes. */
export const APP_FORMAT = 2;

/** What a statement runs on: a transaction of the tenant's store. */
export type AppTx = Pick<Tx, "query">;

/**
 * Which layers of isolation a tenant has, and when one, why: `local` (local mode); `no_role` (no
 * role it may set, and no `CREATEROLE` to make one); `role_attributes` (the role is not a `NOLOGIN`
 * role with no other attributes); `inherits` (the service's role has the role's privileges through
 * some membership that inherits); `superuser`; `reaches` (the service's role can use the schema on
 * its own all the same, by a predefined role such as `pg_read_all_data` or otherwise); `partial`
 * (the schema is the role's, but an object in it is not, moved in part by hand and not finished).
 */
export type AppLayers =
  | { readonly layers: 2 }
  | {
      readonly layers: 1;
      readonly why:
        | "local"
        | "no_role"
        | "role_attributes"
        | "inherits"
        | "superuser"
        | "reaches"
        | "partial";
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

/**
 * A transaction that found the schema owned by the service's role in its snapshot, while another
 * process moved it to the role since (02-architecture §8: the move at an opening): it holds no
 * privilege on the schema any longer. Answered `unavailable` (`busy`): the call tried again finds
 * the role. Only a transaction whose snapshot was taken before the move committed meets it.
 */
export class AppStorageMoved extends Error {
  override readonly name = "AppStorageMoved";
  constructor() {
    super("the application-layer storage was moved to its role meanwhile");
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
  `INSERT INTO ${S}.app_meta (key, value) VALUES ('format', '1')`,
];

/** The steps from each earlier format to the next; a schema made now goes through them too. */
const STEPS: Readonly<Record<number, readonly string[]>> = {
  // 1 → 2: Artifacts shared with a named account (12-artifacts/06-sharing
  // «6. Where it is stored»). No user ID and no name of the other account in it. `content` is
  // what the hash covers, cleared at the withdrawal.
  1: [
    `CREATE TABLE ${S}.artifact_shares (
  id ${T} PRIMARY KEY,
  artifact_id ${T} NOT NULL REFERENCES ${S}.artifacts (id) ON DELETE CASCADE,
  kind ${T} NOT NULL,
  viewer ${T} NOT NULL,
  confirmed_by ${T} NOT NULL,
  confirmed_at ${T} NOT NULL,
  hash ${T} NOT NULL,
  content ${T},
  restore_count INTEGER NOT NULL,
  withdrawn_at ${T},
  options JSONB NOT NULL DEFAULT '{"v": 1}'
)`,
    `CREATE UNIQUE INDEX artifact_shares_viewer ON ${S}.artifact_shares (artifact_id, viewer)
  WHERE withdrawn_at IS NULL`,
    `CREATE INDEX artifact_shares_withdrawn ON ${S}.artifact_shares (withdrawn_at)
  WHERE withdrawn_at IS NOT NULL`,
  ],
};

/** Takes the schema from format `from` to this version's, step by step. */
async function upgradeFrom(tx: AppTx, from: number): Promise<void> {
  for (let x = from; x < APP_FORMAT; x++) {
    for (const st of STEPS[x] ?? []) await tx.query(st);
    await tx.query(`UPDATE ${S}.app_meta SET value = $1 WHERE key = 'format'`, [String(x + 1)]);
  }
}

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
export async function tolerating(
  tx: AppTx,
  statement: string,
  states: readonly string[],
): Promise<void> {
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

/** How long the move may wait for locks, in all, before it gives up for this opening. */
export const MOVE_LOCK_TIMEOUT_MS = 2_000;

/**
 * The schema's tables (and any other relation in it) not owned by `role`. A sequence a table's
 * column owns (serial, identity) is not one: it goes with its table's owner.
 */
async function strays(tx: AppTx, role: string): Promise<string[]> {
  const r = await tx.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
        AND pg_get_userbyid(c.relowner) <> $2
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend d
           WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
             AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i'))
      ORDER BY c.relname`,
    [S, role],
  );
  return r.rows.map((x) => x.name);
}

/**
 * How many objects in the schema are not owned by `role`: every object the catalog has depending on
 * the schema (`pg_depend`), of whatever kind (relations, types and domains, functions, operators and
 * their classes and families, collations, and any kind a later PostgreSQL adds), whose owner is not
 * the role (`pg_shdepend`; an object of the bootstrap superuser has no owner row there, and counts).
 * What belongs to an object and goes with its owner (a table's indexes, row type and array type, a
 * column's sequence) depends on that object, not on the schema, and is not counted apart.
 */
async function notTheRoles(tx: AppTx, role: string): Promise<number> {
  const r = await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM pg_depend d
      WHERE d.refclassid = 'pg_namespace'::regclass AND d.deptype = 'n'
        AND d.refobjid = (SELECT oid FROM pg_namespace WHERE nspname = $1)
        AND NOT EXISTS (
          SELECT 1 FROM pg_shdepend o
           WHERE o.dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
             AND o.classid = d.classid AND o.objid = d.objid AND o.deptype = 'o'
             AND o.refclassid = 'pg_authid'::regclass
             AND o.refobjid = (SELECT oid FROM pg_roles WHERE rolname = $2))`,
    [S, role],
  );
  return Number(r.rows[0]?.n ?? "0");
}

/**
 * Moves the schema and every relation in it to `role` (02-architecture §8: a tenant of the first
 * layer, the role usable now), in a savepoint of `tx`, the opening's write transaction under the
 * tenant's lock. The tables first, their indexes with them: their new owner needs `CREATE` on the
 * schema, and the service's role, which changes their owner, needs `USAGE` on it; so the schema's
 * owner grants the one missing for the moves and revokes it after, and the schema is moved last.
 * A schema the role owns already (moved in part by hand) has only its tables moved. DDL is
 * transactional: a process that stops midway leaves the schema as it was. A lock not had within `lockTimeoutMs` (a read of another process holding a
 * table), a privilege missing, or any other failure: rolled back to the savepoint, the schema left
 * with the first layer and usable, and why returned; the next opening tries again.
 */
async function moveToRole(
  tx: AppTx,
  role: string,
  owner: string,
  lockTimeoutMs: number,
  now: () => number = Date.now,
): Promise<{ readonly moved: true } | { readonly moved: false; readonly why: string }> {
  const tables = await strays(tx, role);
  const before = (await tx.query<{ t: string }>("SELECT current_setting('lock_timeout') AS t"))
    .rows[0]?.t;
  // One budget for the whole move: each statement may wait only for what is left of it.
  const deadline = now() + lockTimeoutMs;
  const run = async (statement: string) => {
    const left = deadline - now();
    if (left < 1) throw Object.assign(new Error("the move's wait is spent"), { code: "55P03" });
    await tx.query("SELECT set_config('lock_timeout', $1, true)", [`${left}ms`]);
    await tx.query(statement);
  };
  await tx.query("SAVEPOINT app_move");
  try {
    const me = ident(
      (await tx.query<{ me: string }>("SELECT current_user AS me")).rows[0]?.me ?? "",
    );
    const asRole = async (statement: string) => {
      await tx.query(`SET LOCAL ROLE ${ident(role)}`);
      await run(statement);
      await tx.query("RESET ROLE");
    };
    if (owner === role) await asRole(`GRANT USAGE ON SCHEMA ${S} TO ${me}`);
    else await run(`GRANT CREATE ON SCHEMA ${S} TO ${ident(role)}`);
    for (const t of tables) await run(`ALTER TABLE ${S}.${ident(t)} OWNER TO ${ident(role)}`);
    if (owner === role) await asRole(`REVOKE USAGE ON SCHEMA ${S} FROM ${me}`);
    else {
      await run(`REVOKE CREATE ON SCHEMA ${S} FROM ${ident(role)}`);
      await run(`ALTER SCHEMA ${S} OWNER TO ${ident(role)}`);
    }
    // Anything left not the role's (an object the moves do not take over: a function, a type or
    // domain, an operator class, and the like): the move is not made.
    if ((await notTheRoles(tx, role)) > 0)
      throw Object.assign(new Error("objects not the role's"), { code: "objects" });
    await tx.query("RELEASE SAVEPOINT app_move");
  } catch (e) {
    await tx.query("ROLLBACK TO SAVEPOINT app_move");
    const state = sqlStateOf(e) ?? (e as { code?: unknown }).code;
    return {
      moved: false,
      why:
        state === "55P03"
          ? "lock_timeout"
          : state === "42501"
            ? "denied"
            : state === "objects"
              ? "objects"
              : typeof state === "string"
                ? state
                : "error",
    };
  }
  await tx.query("SELECT set_config('lock_timeout', $1, true)", [before ?? "0"]);
  return { moved: true };
}

/** What opening the storage found or did. */
export interface AppStorageOpened {
  /** The schema was made now. */
  readonly made: boolean;
  /** Its layers, as they hold now (the schema's owner, then what the service's role can do). */
  readonly layers: AppLayers;
  /** The schema and its tables were moved to the role now, from the service's role. */
  readonly moved?: true;
  /**
   * For a schema of the first layer in server mode: the role could give it two now, but the move
   * was not made (`notMoved` says why); it is tried again at the next opening.
   */
  readonly could?: 2;
  /**
   * Why the move was not made: `lock_timeout`, `denied`, `objects` (an object in the schema the
   * move does not take over is not the role's: anything but a relation), or the error's SQLSTATE
   * (or `error`).
   */
  readonly notMoved?: string;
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
  o: {
    readonly mode: "local" | "server";
    readonly role: string;
    readonly moveLockTimeoutMs?: number;
    /** The move's clock, for its wait (tests). */
    readonly now?: () => number;
  },
): Promise<AppStorageOpened> {
  let owner = await ownerOf(tx);
  // A schema of the first layer, or one moved in part by hand, while the role can be used now:
  // moved to it before the format is read, so that it is read as the role.
  // Only from the service's role: a schema a third role owns (`SAVESLOT_APP_ROLE` renamed since)
  // is `unopened`, as before.
  let move: Awaited<ReturnType<typeof moveToRole>> | undefined;
  if (owner !== undefined && o.mode === "server") {
    const s = await roleStateOf(tx, o.role);
    const ours = owner === s.me || owner === o.role;
    if (
      ours &&
      layersOf(s).layers === 2 &&
      (owner !== o.role || (await notTheRoles(tx, o.role)) > 0)
    ) {
      move = await moveToRole(
        tx,
        o.role,
        owner,
        o.moveLockTimeoutMs ?? MOVE_LOCK_TIMEOUT_MS,
        o.now,
      );
      if (move.moved) owner = o.role;
    }
  }
  const moved = move?.moved === true ? ({ moved: true } as const) : {};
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
      await upgradeFrom(tx, 1);
      await tx.query("RESET ROLE");
      // Made with the role: the service's role must not reach it on its own all the same.
      if (await reaches(tx)) layers = { layers: 1, why: "reaches" };
    } else {
      await tx.query(`CREATE SCHEMA ${S}`);
      for (const st of FORMAT_1) await tx.query(st);
      await upgradeFrom(tx, 1);
    }
    return { made: true, layers, format: APP_FORMAT };
  }
  const format = await withAppRole(tx, o.role, owner, async () => {
    const f = await formatOf(tx);
    if (f > APP_FORMAT)
      throw new AppStorageUnavailable("outdated", `format ${f}, newer than this version's`, {
        format: f,
      });
    await upgradeFrom(tx, f);
    return APP_FORMAT;
  });
  if (o.mode === "local") return { made: false, layers: { layers: 1, why: "local" }, format };
  const s = await roleStateOf(tx, o.role);
  if (owner === o.role) {
    // Owned by the role: two layers, unless the service's role reaches it on its own, or no
    // longer may not (the role become a superuser's, inherited, or the like) — checked each time.
    const now = layersOf(s);
    // Something in it still not the role's (moved in part by hand, finished not yet): one layer,
    // and why the move was not made. Counted once more only when no move was tried, or it failed.
    const left = move?.moved === true ? 0 : await notTheRoles(tx, o.role);
    if (left > 0)
      return {
        made: false,
        layers: now.layers === 1 ? now : { layers: 1, why: "partial" },
        format,
        ...(now.layers === 2 ? { could: 2 as const } : {}),
        ...(move !== undefined && !move.moved ? { notMoved: move.why } : {}),
      };
    const layers: AppLayers =
      now.layers === 2 && (await reaches(tx)) ? { layers: 1, why: "reaches" } : now;
    return { made: false, layers, format, ...moved };
  }
  const now = layersOf(s);
  return {
    made: false,
    layers: now.layers === 1 ? now : { layers: 1, why: "no_role" },
    format,
    ...(now.layers === 2 ? { could: 2 as const } : {}),
    ...(move !== undefined && !move.moved ? { notMoved: move.why } : {}),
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
 * The format, read as the service's role from a schema its snapshot has it owning. The read takes
 * a lock on `app_meta` that a move must wait for, so a move can have committed only before it: then
 * the privilege is gone (`42501`), and, the schema's owner the role as the catalog has it now, the
 * transaction is told so (`AppStorageMoved`), the statement rolled back to a savepoint.
 */
async function formatOfOwn(tx: AppTx, role: string): Promise<number> {
  await tx.query("SAVEPOINT app_format");
  try {
    const f = await formatOf(tx);
    await tx.query("RELEASE SAVEPOINT app_format");
    return f;
  } catch (e) {
    await tx.query("ROLLBACK TO SAVEPOINT app_format");
    // Moved: the schema is the role's now, so the service's role has no use of it left. A
    // privilege missing while it still has (a table moved by hand alone) is not that.
    if (sqlStateOf(e) === "42501") {
      // The owner changed to the role, as the catalog has it now (privileges are checked against
      // it, not the snapshot): the owner's grant option has gone from the service's role to the role.
      const r = await tx.query<{ moved: boolean }>(
        `SELECT NOT has_schema_privilege(current_user, $1, 'CREATE WITH GRANT OPTION')
            AND has_schema_privilege($2, $1, 'USAGE WITH GRANT OPTION') AS moved`,
        [S, role],
      );
      if (r.rows[0]?.moved === true) throw new AppStorageMoved();
    }
    throw e;
  }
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
    const format = owner === role ? await formatOf(tx) : await formatOfOwn(tx, role);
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

/**
 * Whether an opening's storage is told in the service log (02-architecture §9 `app_storage_layer`):
 * made, or moved, each time; one that could have two and was not moved, once a process
 * (`couldTold`: it was told already).
 */
export function layerToTell(app: AppStorageOpened, couldTold: boolean): boolean {
  return app.made || app.moved === true || (app.could !== undefined && !couldTold);
}

/**
 * Whether a move tried by `server restore` is told (02-architecture §9 `app_storage_layer`): made,
 * or not made and why. The next opening does not move it again, so the restore tells it.
 */
export function moveToTell(app: AppStorageOpened): boolean {
  return app.moved === true || app.notMoved !== undefined;
}

/** The fields of `app_storage_layer` for a tenant's storage opened (02-architecture §9). */
export function layerFields(tenant: string, app: AppStorageOpened): Record<string, string> {
  return {
    tenant,
    layers: String(app.layers.layers),
    ...(app.layers.layers === 1 ? { why: app.layers.why } : {}),
    ...(app.moved === true ? { moved: "1" } : {}),
    ...(app.could !== undefined
      ? {
          could: String(app.could),
          ...(app.notMoved !== undefined ? { not_moved: app.notMoved } : {}),
        }
      : {}),
  };
}
