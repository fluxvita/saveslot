// The control database's groups of tables, each with a format of its own in `control_meta`,
// checked and upgraded the one way (02-architecture §8 «The control database's upgrade»): the control plane's, the
// authorization server's, the local accounts', the external login's and the web viewer's. A group
// a deployment has not made (no format recorded) is left out; one of a format this version does not
// know refuses everything before anything is changed, and so does a group this version does not
// know at all (a `<group>_format` row of a later version's group): its rows would be left as they
// are by what this version voids. A group added from 0.5.0 on records the version that added it
// (`<group>_since`), for the refusal to say which version to use.
//
// An upgrade runs only in a process that holds the server lock alone (the caller's to see to): a
// group's steps in order, each one transaction under the group's own init lock, its format read
// again first (a step another process did is skipped), the format set by its last statement. A
// step that fails leaves the group at the format of its last step done, and the groups after it as
// they were; the next run goes on from there.

import type { ReadTx, Tx } from "@fluxvita/saveslot-kernel";

/** An SQL instant written as `toISOString` writes one. */
export function sqlInstant(at: string): string {
  return `to_char((${at}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/**
 * The control database's own clock, the transaction's `now()`, in SQL, written as `toISOString`
 * writes an instant: for instants of different rows that are compared with each other, whichever
 * process wrote them. A transaction that waited for a lock dates what it writes from before the
 * wait: right for a login, which then counts as older than it is; wrong for what a login has to be
 * newer than, which takes the time of its own statement.
 */
export const DATABASE_NOW = sqlInstant("now()");

/** The control database as this needs it: the service's `ControlDb`, which imports this module. */
interface ControlDb {
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** A group of the control database's tables, in the order they are upgraded. */
export type TableGroup = "control" | "oauth" | "accounts" | "external" | "web";
export const TABLE_GROUPS: readonly TableGroup[] = [
  "control",
  "oauth",
  "accounts",
  "external",
  "web",
];

/** A group's format key in `control_meta`: the control plane's is `format`, the others' `<group>_format`. */
const formatKey = (g: TableGroup): string => (g === "control" ? "format" : `${g}_format`);
const KNOWN_FORMAT_KEYS: ReadonlySet<string> = new Set(TABLE_GROUPS.map(formatKey));

/**
 * A step of a group's upgrade, from format `from` to `from + 1`: SQL, or a function run in the
 * step's transaction, given the upgrade's instant (`toISOString`), whose named counts (rows voided,
 * deleted) go into the step's log entry as they are. The step's transaction sets the format after.
 */
export interface UpgradeStep {
  readonly from: number;
  readonly run:
    | string
    // biome-ignore lint/suspicious/noConfusingVoidType: a step that counts nothing returns nothing, as an async function with no return does.
    | ((tx: Tx, o: { readonly now: string }) => Promise<Readonly<Record<string, number>> | void>);
}

/** A group's format: where it is recorded, the lock its writers take turns on, and its upgrade. */
export interface TableFormat {
  readonly tables: TableGroup;
  /** Its key in `control_meta`. */
  readonly key: string;
  /** The advisory lock (a bigint) its init and its upgrade's steps take, as text. */
  readonly lock: string;
  /** This version's format. */
  readonly current: number;
  /** The oldest format this version upgrades; `current` when it upgrades none. */
  readonly oldest: number;
  /** The steps, in order: the `n`th takes format `oldest + n` to the next. */
  readonly steps: readonly UpgradeStep[];
  /**
   * The saveslot version that added the group, recorded as `<group>_since` when the group is made,
   * for a version that does not know the group to say which to use. Groups added from 0.5.0 on.
   */
  readonly since?: string;
}

/**
 * A group's format refused, or a step of its upgrade failed:
 *
 * - `<group>_format_old`: older than this version's, and upgraded by it, which only a process
 *   holding the server lock alone does (`server start`, `server init`);
 * - `<group>_format_mismatch`: one this version does not take: newer than its, older than it
 *   upgrades, or not a format;
 * - `control_upgrade_failed`: a step failed (the group, the step as `3->4`, the database's
 *   SQLSTATE when it gave one; never its message);
 * - `unknown_table_group`: the control database has a group this version does not know (`group`,
 *   and `since`, the version that added it, when the group recorded one); `tables` is `control`.
 */
export type TableFormatCode =
  | `${TableGroup}_format_old`
  | `${TableGroup}_format_mismatch`
  | "control_upgrade_failed"
  | "unknown_table_group";

export class TableFormatError extends Error {
  override readonly name = "TableFormatError";
  readonly code: TableFormatCode;
  readonly tables: TableGroup;
  /** `control_upgrade_failed`: the step (`1->2`) and the database's SQLSTATE, when it gave one. */
  readonly step?: string;
  readonly sqlState?: string;
  /** `unknown_table_group`: the group's name as its rows give it, and the version that added it. */
  readonly group?: string;
  readonly since?: string;
  constructor(
    code: TableFormatCode,
    tables: TableGroup,
    message: string,
    o: {
      readonly step?: string;
      readonly sqlState?: string;
      readonly group?: string;
      readonly since?: string;
    } = {},
  ) {
    super(message);
    this.code = code;
    this.tables = tables;
    if (o.step !== undefined) this.step = o.step;
    if (o.sqlState !== undefined) this.sqlState = o.sqlState;
    if (o.group !== undefined) this.group = o.group;
    if (o.since !== undefined) this.since = o.since;
  }
}

/** What an upgrade tells as it goes (02-architecture §8): each with the group it is of. */
export type ControlUpgradeEvent =
  | {
      readonly event: "control_upgrading";
      readonly tables: TableGroup;
      readonly from: number;
      readonly to: number;
    }
  | {
      readonly event: "control_upgrade_step";
      readonly tables: TableGroup;
      readonly step: string;
      /** What the step counted (rows voided, deleted), when it counted anything. */
      readonly counts?: Readonly<Record<string, number>>;
    }
  | {
      readonly event: "control_upgraded";
      readonly tables: TableGroup;
      readonly from: number;
      readonly to: number;
    };

/** A group's format as recorded: none (the group not made), this version's, older, or unknown. */
export type FormatState =
  | { readonly state: "absent" }
  | { readonly state: "current" }
  | { readonly state: "old"; readonly format: number }
  | { readonly state: "unknown"; readonly recorded?: string };

const FORMAT = /^[1-9][0-9]{0,8}$/;

/**
 * Whether `control_meta` is there, in a schema of the search path, as an unqualified name finds it.
 * Read from the catalog with this statement's snapshot, not with `to_regclass`: that answers from
 * the connection's catalog cache, which can keep a "no such table" from an earlier lookup after
 * another process made the tables while this one waited for a lock.
 */
export async function hasControlMeta(tx: ReadTx): Promise<boolean> {
  const r = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY (current_schemas(false)) AND c.relname = 'control_meta'
     ) AS ok`,
  );
  return r.rows[0]?.ok === true;
}

/** The group's format as recorded in `control_meta`; absent when there is no `control_meta`. */
export async function formatState(tx: ReadTx, t: TableFormat): Promise<FormatState> {
  if (!(await hasControlMeta(tx))) return { state: "absent" };
  const r = await tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = $1", [
    t.key,
  ]);
  const v = r.rows[0]?.value;
  if (v === undefined) return { state: "absent" };
  if (!FORMAT.test(v)) return { state: "unknown", recorded: v };
  const n = Number(v);
  if (n === t.current) return { state: "current" };
  if (n >= t.oldest && n < t.current) return { state: "old", format: n };
  return { state: "unknown", recorded: v };
}

/** Group names are words; anything else read as a `<group>_format` key is no group's. */
const GROUP_NAME = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * The refusal of a group this version does not know, the first by name: a `<group>_format` row
 * that is none of `TABLE_GROUPS`' (with its `<group>_since`, when there is one). None otherwise.
 */
export async function unknownGroupRefusal(tx: ReadTx): Promise<TableFormatError | undefined> {
  if (!(await hasControlMeta(tx))) return undefined;
  const r = await tx.query<{ key: string }>(
    "SELECT key FROM control_meta WHERE key LIKE '%\\_format' ESCAPE '\\' ORDER BY key",
  );
  for (const { key } of r.rows) {
    if (KNOWN_FORMAT_KEYS.has(key)) continue;
    const group = key.slice(0, -"_format".length);
    if (!GROUP_NAME.test(group)) continue;
    const s = await tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = $1", [
      `${group}_since`,
    ]);
    const since = s.rows[0]?.value;
    return new TableFormatError(
      "unknown_table_group",
      "control",
      `the control database has the ${group} tables, which this version does not know (made by ${since !== undefined ? `saveslot ${since} or later` : "a later SaveSlot"})`,
      { group, ...(since !== undefined ? { since } : {}) },
    );
  }
  return undefined;
}

/** The refusal of a group whose format is old or unknown; none for absent or current. */
export function refusalOf(t: TableFormat, s: FormatState): TableFormatError | undefined {
  if (s.state === "old") {
    return new TableFormatError(
      `${t.tables}_format_old`,
      t.tables,
      `the ${t.tables} tables' format ${s.format} is to be upgraded to ${t.current} first`,
    );
  }
  if (s.state === "unknown") {
    return new TableFormatError(
      `${t.tables}_format_mismatch`,
      t.tables,
      `the ${t.tables} tables are ${s.recorded !== undefined ? `of format ${JSON.stringify(s.recorded)}` : "of no format"}, not one this version takes (${t.current})`,
    );
  }
  return undefined;
}

/**
 * Checks every group made: one of a format this version does not know is refused first, whatever
 * the order (`<group>_format_mismatch`), then an older one (`<group>_format_old`), each the first
 * in `TABLE_GROUPS`' order. Gives each group's state.
 */
export async function checkTableFormats(
  db: ControlDb,
  formats: readonly TableFormat[],
): Promise<ReadonlyMap<TableGroup, FormatState>> {
  const { states, unknown } = await db.read(async (tx) => {
    const m = new Map<TableGroup, FormatState>();
    for (const t of ordered(formats)) m.set(t.tables, await formatState(tx, t));
    return { states: m, unknown: await unknownGroupRefusal(tx) };
  });
  // A group this version does not know: refused first, nothing changed.
  if (unknown !== undefined) throw unknown;
  for (const want of ["unknown", "old"] as const) {
    for (const t of ordered(formats)) {
      const s = states.get(t.tables);
      if (s?.state === want) throw refusalOf(t, s);
    }
  }
  return states;
}

/**
 * Read only, before anything is written (the server generation included): refuses a group this
 * version does not know (`unknown_table_group`), then one of a format it does not know
 * (`<group>_format_mismatch`), the first in `TABLE_GROUPS`' order. An older format is not refused
 * here: `server start` and `server init` upgrade it with the lock alone (02-architecture §8).
 */
export async function refuseUnknownFormats(
  db: ControlDb,
  formats: readonly TableFormat[],
): Promise<void> {
  const { states, unknown } = await db.read(async (tx) => {
    const m = new Map<TableGroup, FormatState>();
    for (const t of ordered(formats)) m.set(t.tables, await formatState(tx, t));
    return { states: m, unknown: await unknownGroupRefusal(tx) };
  });
  if (unknown !== undefined) throw unknown;
  for (const t of ordered(formats)) {
    const s = states.get(t.tables);
    if (s?.state === "unknown") throw refusalOf(t, s);
  }
}

/**
 * Upgrades every group made whose format is older than this version's, in `TABLE_GROUPS`' order,
 * once every group's format has been read: one this version does not know refuses all, with
 * nothing changed. A group that fails stops it: the groups after it are not upgraded. The caller
 * holds the server lock alone. Nothing to do: nothing told.
 */
export async function upgradeTables(
  db: ControlDb,
  formats: readonly TableFormat[],
  o: { readonly now?: string; readonly onEvent?: (e: ControlUpgradeEvent) => void } = {},
): Promise<void> {
  const { states, unknown } = await db.read(async (tx) => {
    const m = new Map<TableGroup, FormatState>();
    for (const t of ordered(formats)) m.set(t.tables, await formatState(tx, t));
    return { states: m, unknown: await unknownGroupRefusal(tx) };
  });
  // A group this version does not know: refused first, nothing changed.
  if (unknown !== undefined) throw unknown;
  for (const t of ordered(formats)) {
    const s = states.get(t.tables);
    if (s?.state === "unknown") throw refusalOf(t, s);
  }
  for (const t of ordered(formats)) {
    if (states.get(t.tables)?.state === "old") await upgradeTableGroup(db, t, o);
  }
}

/**
 * Upgrades one group from its recorded format to `t.current`, step by step (02-architecture §8):
 * each step one transaction under the group's lock, the format read again under it first (a step
 * another process did is skipped), the step run, the format set by its last statement. A format
 * this version does not take is refused; one made by nobody, or this version's, is left alone.
 */
export async function upgradeTableGroup(
  db: ControlDb,
  t: TableFormat,
  o: { readonly now?: string; readonly onEvent?: (e: ControlUpgradeEvent) => void } = {},
): Promise<void> {
  const tell = o.onEvent ?? (() => {});
  const start = await db.read((tx) => formatState(tx, t));
  if (start.state === "unknown") throw refusalOf(t, start);
  if (start.state !== "old") return;
  const now = o.now ?? new Date().toISOString();
  // Told only for what this process does: a step another process did is not told, and a group
  // whose steps were all done by another tells nothing. The group's upgrade is told begun at the
  // first step this one runs, and done by whoever ran its last.
  let began: number | undefined;
  let didLast = false;
  for (const step of t.steps) {
    if (step.from < start.format || step.from >= t.current) continue;
    const name = `${step.from}->${step.from + 1}`;
    let r: "done" | Readonly<Record<string, number>> | undefined;
    try {
      r = await db.write(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock($1)", [t.lock]);
        const s = await formatState(tx, t);
        if (s.state !== "old" || s.format !== step.from) {
          // Done by another meanwhile; anything else is not this step's to judge.
          if (s.state === "current" || (s.state === "old" && s.format > step.from)) return "done";
          throw refusalOf(t, s) ?? refusalOf(t, { state: "unknown" });
        }
        if (began === undefined) {
          began = step.from;
          tell({ event: "control_upgrading", tables: t.tables, from: step.from, to: t.current });
        }
        const counted =
          typeof step.run === "string" ? await tx.exec(step.run) : await step.run(tx, { now });
        await tx.query("UPDATE control_meta SET value = $1 WHERE key = $2", [
          String(step.from + 1),
          t.key,
        ]);
        return typeof counted === "object" && counted !== null ? counted : undefined;
      });
    } catch (e) {
      if (e instanceof TableFormatError) throw e;
      const sqlState = sqlStateOf(e);
      throw new TableFormatError(
        "control_upgrade_failed",
        t.tables,
        `step ${name} of the ${t.tables} tables' upgrade failed${sqlState !== undefined ? ` (SQLSTATE ${sqlState})` : ""}`,
        { step: name, ...(sqlState !== undefined ? { sqlState } : {}) },
      );
    }
    if (r === "done") continue;
    didLast = step.from + 1 === t.current;
    tell({
      event: "control_upgrade_step",
      tables: t.tables,
      step: name,
      ...(r !== undefined ? { counts: r } : {}),
    });
  }
  if (didLast && began !== undefined)
    tell({ event: "control_upgraded", tables: t.tables, from: began, to: t.current });
}

/** The groups in `TABLE_GROUPS`' order. */
function ordered(formats: readonly TableFormat[]): TableFormat[] {
  return [...formats].sort(
    (a, b) => TABLE_GROUPS.indexOf(a.tables) - TABLE_GROUPS.indexOf(b.tables),
  );
}

function sqlStateOf(e: unknown): string | undefined {
  const x = (e as { sqlState?: unknown } | null)?.sqlState;
  return typeof x === "string" ? x : undefined;
}
