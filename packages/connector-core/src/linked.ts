// Serving linked tables: what connector-core answers as the provider a slot's linked tables are
// read from (docs/zh-CN/process/decisions/linked-tables.md, sections 1–4 and 10). A linked table's
// definition is in the slot; its rows stay here and are read when the slot is read.
//
// These are library functions, called by the host. The calls between the kernel and a provider
// (their HTTP shapes, the credential between the two services, the exchange of versions and
// capabilities) are the kernel's to specify; the host puts these functions behind them.
//
// A table is pointed at by a target: an opaque string connector-core makes and reads back
// (`parseTarget`). It names one table of one source account, never another account's, and may
// choose some of its fields.

import { createHash } from "node:crypto";
import { foldAscii, usableAliases } from "./aliases.ts";
import { contractValue } from "./contract-values.ts";
import { epochMs, parseInstant, timeRange, toTimestamp } from "./event-time.ts";
import {
  type Context,
  CoreError,
  canonical,
  type FieldDocument,
  isObject,
  ownValue,
  type TableDocument,
} from "./model.ts";
import { defaultScale, unitOf } from "./shared/units.ts";

// ── Targets ──────────────────────────────────────────────────────────────────────────────────────

/** The target format this build makes and reads, written at the start of every target. */
export const TARGET_FORMAT = "cc1";

const ID = "[A-Za-z0-9_-]{1,64}";
const NAME = "[A-Za-z][A-Za-z0-9_]{0,62}";
const TARGET = new RegExp(
  `^${TARGET_FORMAT}:(${ID})/(${NAME})/(${NAME})(?:\\?fields=(${NAME}(?:,${NAME})*))?$`,
);

/** What a target names: a table of a source account's layout, and the fields chosen, if any. */
export interface TargetParts {
  readonly sourceAccount: string;
  readonly slot: string;
  readonly table: string;
  readonly fields?: readonly string[];
}

/**
 * A target's parts, or undefined when it is not a target of this format. The format is
 * `cc1:<source account>/<layout slot>/<table>`, with `?fields=<a>,<b>` to choose fields; a field
 * named twice is not a target.
 */
export function parseTarget(target: unknown): TargetParts | undefined {
  if (typeof target !== "string") return undefined;
  const m = TARGET.exec(target);
  if (!m) return undefined;
  const [, sourceAccount = "", slot = "", table = "", fields] = m;
  if (fields === undefined) return { sourceAccount, slot, table };
  const names = fields.split(",");
  if (new Set(names).size !== names.length) return undefined;
  return { sourceAccount, slot, table, fields: names };
}

/** The target of a table, all its fields or the ones chosen. */
export function formatTarget(parts: TargetParts): string {
  const base = `${TARGET_FORMAT}:${parts.sourceAccount}/${parts.slot}/${parts.table}`;
  return parts.fields === undefined ? base : `${base}?fields=${parts.fields.join(",")}`;
}

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────────

/** Who submits a draft or reads: as the kernel says, for the provider to decide what to give. */
export interface LinkedCaller {
  /** The principal's ID, as the kernel gives it. */
  readonly principal: string;
  /** The user's own session, or a connection (an agent, a key). */
  readonly kind: "user" | "connection";
  /** A connection's slot scope: every slot, or these. Left out, every slot. */
  readonly slots?: "all" | readonly string[];
}

/**
 * A field of a linked table, as the provider gives it: as a schema document writes a field, and as
 * the provider interface asks (a description always; a decimal's or a quantity's scale always, 6
 * when the connector declared none; an enum's values).
 */
export interface LinkedField {
  readonly name: string;
  readonly type: string;
  /** The connector's description; the field's name when it gave none. */
  readonly description: string;
  /** The connector's aliases of the field, as its draft gave them; none: absent. */
  readonly aliases?: readonly string[];
  readonly unit?: string;
  readonly scale?: number;
  readonly values?: readonly string[];
}

export type LinkedTime =
  | { readonly type: "event"; readonly field: string }
  | { readonly type: "none" };

/** A table a target points at, as resolving it gives it. */
export interface ResolvedTable {
  /** The target, as given. */
  readonly target: string;
  /** Where it is: the source account (the channel), its source, the layout slot and the table. */
  readonly channel: {
    readonly sourceAccount: string;
    readonly source: string;
    readonly slot: string;
    readonly table: string;
  };
  readonly description: string;
  /** The fields, in the order the connector declared them; the time field always among them. */
  readonly fields: readonly LinkedField[];
  readonly time: LinkedTime;
  /** Changes when a field's name, type, unit, scale or values, or the time type, change. */
  readonly structureVersion: string;
  /**
   * Hours of event time a read with no range of its own should take, from how dense the table has
   * been recently (`defaultWindowHours`); null for a table with no time, or with no recent records.
   */
  readonly defaultWindowHours: number | null;
}

export type Refusal = {
  readonly ok: false;
  /** `link_target_not_found`: no such table, or not this account's. `link_refused`: a rule of the provider's. */
  readonly code: "link_target_not_found" | "link_refused";
  /** Why, in English: text from outside the kernel. */
  readonly reason: string;
};

export type ResolveResult = { readonly ok: true; readonly table: ResolvedTable } | Refusal;

export interface ResolveRequest {
  /** The kernel's tenant, as the host's account. */
  readonly account: string;
  readonly target: string;
  readonly submitter: LinkedCaller;
  /**
   * The slot the table is to be added to, for the hold after a revocation (`revoked`). Left out,
   * a revocation of the same table in any slot holds.
   */
  readonly slot?: string;
}

export interface ReadRequest {
  readonly account: string;
  readonly target: string;
  readonly caller: LinkedCaller;
  /** The structure version the table was added with. */
  readonly structureVersion: string;
  /**
   * A range of event time, `from` included, `to` not. Left out, all of it. A table with no time has
   * no event time to range over: a range is ignored there.
   */
  readonly time?: { readonly from?: string | Date; readonly to?: string | Date };
  /** The fields wanted; the target's when left out. A field it does not have comes back null. */
  readonly fields?: readonly string[];
  /** The most rows to give, 1 to `MAX_READ_ROWS`. */
  readonly limit: number;
  /** The most bytes the rows may come to, as JSON (UTF-8). Left out, no bound but `limit`. */
  readonly maxBytes?: number;
}

/** A part of a read held back from the caller: what (fields, or whole rows), when, and why. */
export interface Withheld {
  /** The fields held back, null for whole rows. */
  readonly fields: readonly string[] | null;
  /** The range of event time, within the read's; null for an end left open. */
  readonly from: string | null;
  readonly to: string | null;
  readonly reason: string;
}

export type ReadResult =
  | {
      readonly ok: true;
      /**
       * By event time, then source key; by source key for a table with no time. Each value in the
       * contract's encoding (contract-values.ts): what a read of any other table gives.
       */
      readonly rows: readonly Readonly<Record<string, unknown>>[];
      /**
       * More rows matched than were given: `rows` holds the first of them, `total` how many there
       * are, and `limitedBy` which bound cut them (`limit`, or `maxBytes`).
       */
      readonly exceeded: boolean;
      readonly limitedBy: "rows" | "bytes" | null;
      readonly total: number;
      readonly withheld: readonly Withheld[];
    }
  | Refusal
  | {
      readonly ok: false;
      /** The table no longer has the structure version asked for; `current` is the one it has. */
      readonly code: "structure_changed";
      readonly current: string;
    };

/** What the host's read policy is asked about. */
export interface ReadPolicyInput {
  readonly account: string;
  readonly caller: LinkedCaller;
  readonly source: string;
  readonly sourceAccount: string;
  readonly slot: string;
  readonly table: string;
  readonly fields: readonly string[];
}

/** A part to hold back: fields (whole rows when left out), in a range of event time (all of it when left out). */
export interface Withholding {
  readonly fields?: readonly string[];
  readonly from?: string | Date;
  readonly to?: string | Date;
  readonly reason: string;
}

/** What the host's read policy answers: nothing to hold back, or these parts. */
export interface ReadPolicy {
  readonly withhold?: readonly Withholding[];
}

/** A channel that can be connected, as the host lists it; passed on as it is. */
export interface ConnectableChannel {
  readonly name: string;
  /** The tables it gives. */
  readonly tables: readonly string[];
  /** Where the person connects it. */
  readonly connect: string;
  readonly [more: string]: unknown;
}

/** A connected channel: a source account of the account's. */
export interface ConnectedChannel {
  readonly sourceAccount: string;
  readonly source: string;
  /** The last time any of its connections reported; null when none has. */
  readonly lastSyncAt: string | null;
  /** `disconnected` when none of its connections is connected; null otherwise. */
  readonly error: "disconnected" | null;
  readonly connections: number;
  /** Its tables that can be linked, by the names `tables` gives them (`table`). */
  readonly tables: readonly string[];
}

export interface ChannelsView {
  readonly connected: readonly ConnectedChannel[];
  readonly connectable: readonly ConnectableChannel[];
}

/** A table of a channel, with what adding it as a linked table takes. */
export type ChannelTable = {
  readonly slot: string;
  readonly name: string;
  /** Its name in the channel: the table's own, or `<slot>.<table>` when another slot of the layout has a table of that name. */
  readonly table: string;
  readonly description: string;
  readonly fields: readonly LinkedField[];
} & (
  | {
      readonly linkable: true;
      readonly time: LinkedTime;
      /** The target of the table, all its fields. */
      readonly target: string;
      readonly structureVersion: string;
      /** As `resolve` gives it for the target. */
      readonly defaultWindowHours: number | null;
    }
  | { readonly linkable: false; readonly time: { readonly type: string }; readonly reason: string }
);

/** A linked table already added, as the kernel has it: its target and the structure version it was added with. */
export interface RegisteredLink {
  readonly target: string;
  readonly structureVersion: string;
}

export interface RegisteredCheck {
  readonly target: string;
  readonly structureVersion: string;
  /** The structure version the target has now; null when it no longer points at a table. */
  readonly current: string | null;
  /** The table's structure is not the one it was added with: re-resolving it would change its fields. */
  readonly newer: boolean;
}

export interface ChannelTablesView {
  readonly channel: { readonly sourceAccount: string; readonly source: string };
  readonly tables: readonly ChannelTable[];
  /** Of the registered links given, those that point into this channel. */
  readonly registered: readonly RegisteredCheck[];
}

export type CatalogEntry =
  | {
      readonly target: string;
      readonly ok: true;
      /** Records a read can give (with an event time, for an event table). */
      readonly rows: number;
      /** The earliest and latest event time; null for a table with no time, or no records. */
      readonly earliest: string | null;
      readonly latest: string | null;
    }
  | { readonly target: string; readonly ok: false; readonly code: "link_target_not_found" };

/** The versions of saveslot's provider interface (02-architecture) this build speaks. */
export const LINKED_INTERFACE_VERSIONS = [1] as const;

/** The calls of the provider interface this build answers. */
export const LINKED_CALLS = ["resolve", "read", "catalog", "channels", "channel_tables"] as const;
export type LinkedCall = (typeof LINKED_CALLS)[number];

/** What this build serves: the interface versions and calls it answers, its target format and read bound. */
export interface LinkedCapabilities {
  readonly interfaceVersions: readonly number[];
  readonly calls: readonly LinkedCall[];
  readonly targetFormat: typeof TARGET_FORMAT;
  readonly limits: { readonly maxReadRows: number };
}

/** What the host gives the provider; all of it optional. */
export interface LinkedOptions {
  /**
   * The key shared with saveslot: every call to `handle` must carry it (`Authorization: Bearer`).
   * Left out, `handle` refuses every call (401).
   */
  readonly key?: string;
  /**
   * Decides what a connection may read of a table (a source's terms, a switch the person set).
   * Not asked for a user's own session, which reads everything. Left out, everyone reads everything.
   */
  readonly readPolicy?: (input: ReadPolicyInput) => ReadPolicy | Promise<ReadPolicy>;
  /** The channels the account can still connect. Left out, none are listed. */
  readonly connectable?: (
    account: string,
  ) => readonly ConnectableChannel[] | Promise<readonly ConnectableChannel[]>;
  /**
   * How long after the person removed a linked table (`revoked`) a connection adding the same
   * table to the same slot is refused, in milliseconds. 24 hours when left out; 0 turns it off.
   */
  readonly holdAfterRevoke?: number;
  /** How long `catalog` may answer from what it read before, in milliseconds. 30 seconds when left out; 0 turns it off. */
  readonly catalogCacheMs?: number;
}

export interface LinkedProvider {
  /** What this build serves. */
  capabilities(): LinkedCapabilities;
  /** Resolves a target for a draft that adds a linked table or changes its target. */
  resolve(request: ResolveRequest): Promise<ResolveResult>;
  /** Reads a linked table's rows. */
  read(request: ReadRequest): Promise<ReadResult>;
  /** The account's connected channels, and those it can connect. */
  channels(account: string, caller: LinkedCaller): Promise<ChannelsView>;
  /** A channel's tables, with their targets; and whether registered links point at a newer structure. */
  tables(
    account: string,
    sourceAccount: string,
    caller: LinkedCaller,
    registered?: readonly RegisteredLink[],
  ): Promise<ChannelTablesView>;
  /**
   * Row counts and earliest and latest event times of several linked tables at once, in the order
   * given, as `caller` may read them: rows the read policy holds back from a connection are left
   * out of its counts and times.
   */
  catalog(
    account: string,
    targets: readonly string[],
    caller: LinkedCaller,
  ): Promise<CatalogEntry[]>;
  /**
   * The person removed the linked table `target` points at from `slot`: for a while
   * (`holdAfterRevoke`), a connection adding it to that slot again is refused. A target that points
   * at no table of the account's is not recorded (`recorded: false`): there is nothing to add again.
   */
  revoked(input: {
    readonly account: string;
    readonly slot: string;
    readonly target: string;
  }): Promise<{ readonly recorded: boolean }>;
}

// ── Rules ────────────────────────────────────────────────────────────────────────────────────────

/** The most rows one read gives: above the most a whole query of saveslot takes (20,000), with room. */
export const MAX_READ_ROWS = 50_000;

/**
 * The rows a read with the default window should come to. Half of the most a single reference of a
 * linked table may take (5,000), so that a table a little denser than it was still fits.
 */
export const WINDOW_ROW_BUDGET = 3_000;

/** How far back the density of a table is measured. */
const DENSITY_DAYS = 7;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * The default window of an event table, in hours, from its density: its records whose event time is
 * in the last 7 days, over the days they cover (from the earliest of them to now, a day at least),
 * give a rate a day. The window is the whole hours that take `WINDOW_ROW_BUDGET` rows at that rate,
 * kept from 1 hour to 30 days (720 hours). Null when there is no such record: the kernel's own
 * default (30 days) applies.
 *
 * A record a minute (heart rate) is 1,440 a day: 3,000 rows are 50 hours. One a night is 30 days;
 * one a second, 1 hour (3,600 rows, within the 5,000 a reference may take).
 */
export function defaultWindowHours(
  recent: number,
  earliest: Date | null,
  now: Date,
): number | null {
  if (recent <= 0 || earliest === null) return null;
  const days = Math.max(1, (now.getTime() - earliest.getTime()) / DAY_MS);
  const perDay = recent / days;
  return Math.min(30 * 24, Math.max(1, Math.floor((WINDOW_ROW_BUDGET * 24) / perDay)));
}

/** A table's structure version: a digest of its time type and its fields' names, types, units, scales, values and aliases (when it has any). */
export function structureVersion(time: LinkedTime, fields: readonly LinkedField[]): string {
  const shape = {
    time,
    fields: fields.map((f) => ({
      name: f.name,
      type: f.type,
      unit: f.unit ?? null,
      scale: f.scale ?? null,
      values: f.values ?? null,
      // A field's aliases count (decision linked-field-aliases §4.1): a moved one marks the table
      // newer. Only when it has some, so that a field without keeps the digest it always had.
      ...(f.aliases !== undefined && f.aliases.length > 0 ? { aliases: f.aliases } : {}),
    })),
  };
  return `s1-${createHash("sha256").update(canonical(shape)).digest("hex").slice(0, 16)}`;
}

const DEFAULT_HOLD = 24 * HOUR_MS;
const DEFAULT_CATALOG_CACHE = 30_000;
/** Entries the catalog cache holds before it starts over. */
const CATALOG_CACHE_SIZE = 10_000;

// ── The provider ─────────────────────────────────────────────────────────────────────────────────

/** A table found by a target, with what reading it needs. */
interface Found {
  readonly source: string;
  readonly sourceAccount: string;
  readonly slot: string;
  readonly timezone: string;
  readonly definition: TableDocument;
}

/** A table's view through a target: the fields chosen, the time field among them. */
type View =
  | { readonly ok: true; readonly fields: readonly LinkedField[]; readonly time: LinkedTime }
  | Refusal;

export function createLinkedProvider(ctx: Context, options: LinkedOptions = {}): LinkedProvider {
  const s = ctx.s;
  const hold = options.holdAfterRevoke ?? DEFAULT_HOLD;
  const cacheMs = options.catalogCacheMs ?? DEFAULT_CATALOG_CACHE;
  /** The catalog's figures of a whole table, and what the read policy is asked about it. */
  interface Figures {
    readonly at: number;
    readonly entry: CatalogEntry;
    readonly table?: {
      readonly source: string;
      readonly sourceAccount: string;
      readonly slot: string;
      readonly name: string;
      readonly fields: readonly string[];
      readonly byTime: boolean;
    };
  }
  const cache = new Map<string, Figures>();

  /**
   * A whole table's figures as `caller` may read them: the read policy's parts that hold back whole
   * rows (not those holding back fields: those rows are still read) are left out of the count and
   * the times. Not cached: the policy is asked every time.
   */
  const figuresFor = async (
    account: string,
    caller: LinkedCaller,
    f: Figures,
  ): Promise<CatalogEntry> => {
    const { entry, table } = f;
    if (!entry.ok || !table || caller.kind === "user" || !options.readPolicy) return entry;
    const whole = checkPolicy(
      await options.readPolicy({
        account,
        caller,
        source: table.source,
        sourceAccount: table.sourceAccount,
        slot: table.slot,
        table: table.name,
        fields: [...table.fields],
      }),
    ).filter((w) => w.fields === undefined);
    if (whole.length === 0) return entry;
    if (!table.byTime || whole.some((w) => w.from === undefined && w.to === undefined)) {
      return { ...entry, rows: 0, earliest: null, latest: null };
    }
    const params: unknown[] = [table.sourceAccount, table.slot, table.name];
    const param = (v: unknown) => `$${params.push(v)}`;
    const held = whole.map(
      (w) =>
        `not (${[
          ...(w.from === undefined ? [] : [`event_at >= ${toTimestamp(param(w.from))}`]),
          ...(w.to === undefined ? [] : [`event_at < ${toTimestamp(param(w.to))}`]),
        ].join(" and ")})`,
    );
    const { rows } = await ctx.db.query<{
      n: string;
      earliest: string | null;
      latest: string | null;
    }>(
      `select count(*)::text as n, ${epochMs("min(event_at)")} as earliest,
              ${epochMs("max(event_at)")} as latest
       from ${s}.records
       where source_account_id = $1 and slot = $2 and table_name = $3 and event_at is not null
         and ${held.join(" and ")}`,
      params,
    );
    const r = rows[0];
    return {
      ...entry,
      rows: Number(r?.n ?? 0),
      earliest: r?.earliest == null ? null : new Date(Number(r.earliest)).toISOString(),
      latest: r?.latest == null ? null : new Date(Number(r.latest)).toISOString(),
    };
  };

  const find = async (account: string, parts: TargetParts): Promise<Found | undefined> => {
    const { rows } = await ctx.db.query<{
      source: string;
      slot: string;
      timezone: string;
      definition: TableDocument;
    }>(
      `select a.source, t.slot, l.timezone, t.definition
       from ${s}.layout_tables t
       join ${s}.source_accounts a on a.id = t.source_account_id
       join ${s}.layouts l on l.source_account_id = t.source_account_id and l.slot = t.slot
       where a.account = $1 and a.id = $2 and lower(t.slot) = lower($3) and lower(t.name) = lower($4)`,
      [account, parts.sourceAccount, parts.slot, parts.table],
    );
    const r = rows[0];
    return r && { ...r, sourceAccount: parts.sourceAccount };
  };

  /**
   * A table as each version of its layout had it, newest first: the table as it is, then without
   * the optional fields each later draft added (`layout_changes`), back to the version that added
   * the table or the layout's first. A layout only ever gains tables and optional fields, so each
   * earlier structure of a table is there to give, and a link made on it goes on reading it.
   */
  const versionsOf = async (
    found: Pick<Found, "sourceAccount" | "slot" | "definition">,
  ): Promise<TableDocument[]> => {
    const { rows } = await ctx.db.query<{
      changes: { target: { table: string; field?: string }; change: string }[];
    }>(
      `select changes from ${s}.layout_changes
       where source_account_id = $1 and slot = $2 and sv > 1 order by sv desc`,
      [found.sourceAccount, found.slot],
    );
    const name = found.definition.name.toLowerCase();
    const out = [found.definition];
    let fields = found.definition.fields;
    for (const r of rows) {
      const mine = r.changes.filter((c) => c.target.table.toLowerCase() === name);
      if (mine.some((c) => c.change === "add_table")) break;
      const added = new Set(
        mine.filter((c) => c.change === "add_optional_field").map((c) => c.target.field),
      );
      if (added.size === 0) continue;
      fields = fields.filter((f) => !added.has(f.name));
      out.push({ ...found.definition, fields });
    }
    return out;
  };

  /**
   * The view of a target's table at the structure version given: the current one, or an earlier
   * version of its layout whose view has that structure version (`versionsOf`), with its fields'
   * aliases or without them. Without one, why it
   * is refused: the current view's refusal, or `structure_changed`.
   */
  const viewAt = async (
    found: Found,
    parts: TargetParts,
    wanted: string,
  ): Promise<
    { ok: true; view: View & { ok: true } } | Refusal | { ok: false; current: string }
  > => {
    // A layout's structure version as it is, or as it was before its fields' aliases counted
    // (decision linked-field-aliases §4.1): the rows are the same, so a link made on it reads on.
    const matches = (view: View & { ok: true }) =>
      structureVersion(view.time, view.fields) === wanted ||
      structureVersion(
        view.time,
        view.fields.map(({ aliases: _a, ...f }) => f),
      ) === wanted;
    const current = viewOf(found.definition, parts.fields);
    if (current.ok && matches(current)) return { ok: true, view: current };
    for (const definition of (await versionsOf(found)).slice(1)) {
      const view = viewOf(definition, parts.fields);
      if (view.ok && matches(view)) return { ok: true, view };
    }
    if (!current.ok) return current;
    return { ok: false, current: structureVersion(current.time, current.fields) };
  };

  /** A target's table, or why it is refused. */
  const lookUp = async (
    account: string,
    target: string,
  ): Promise<
    { ok: true; found: Found; parts: TargetParts; view: View & { ok: true } } | Refusal
  > => {
    const parts = parseTarget(target);
    if (!parts) return notFound(`${String(target)} is not a target of format ${TARGET_FORMAT}`);
    const found = await find(account, parts);
    if (!found) return notFound("no such table among the account's channels");
    const view = viewOf(found.definition, parts.fields);
    if (!view.ok) return view;
    return { ok: true, found, parts, view };
  };

  /**
   * The default window of each of a source account's tables given (`defaultWindowHours`), by
   * `key(slot, table)`: one statement, by the event-time index.
   */
  const windows = async (
    sourceAccount: string,
    tables: readonly { readonly slot: string; readonly definition: TableDocument }[],
  ): Promise<Map<string, number | null>> => {
    const out = new Map<string, number | null>();
    if (tables.length === 0) return out;
    const now = ctx.now();
    const { rows } = await ctx.db.query<{
      slot: string;
      table_name: string;
      n: string;
      earliest: string | null;
    }>(
      `select q.slot, q.tbl as table_name, c.n, c.earliest
       from unnest($2::text[], $3::text[]) as q(slot, tbl)
       cross join lateral (
         select count(*)::text as n, ${epochMs("min(r.event_at)")} as earliest from ${s}.records r
         where r.source_account_id = $1 and r.slot = q.slot and r.table_name = q.tbl
           and r.event_at is not null and r.event_at >= $4 and r.event_at < $5
       ) c`,
      [
        sourceAccount,
        tables.map((x) => x.slot),
        tables.map((x) => x.definition.name),
        new Date(now.getTime() - DENSITY_DAYS * DAY_MS),
        now,
      ],
    );
    for (const r of rows) {
      out.set(
        key(r.slot, r.table_name),
        defaultWindowHours(
          Number(r.n),
          r.earliest === null ? null : new Date(Number(r.earliest)),
          now,
        ),
      );
    }
    return out;
  };

  return {
    capabilities: () => ({
      interfaceVersions: [...LINKED_INTERFACE_VERSIONS],
      calls: [...LINKED_CALLS],
      targetFormat: TARGET_FORMAT,
      limits: { maxReadRows: MAX_READ_ROWS },
    }),

    async resolve(request) {
      checkAccount(request?.account);
      checkCaller(request.submitter, "submitter");
      if (request.slot !== undefined && typeof request.slot !== "string") {
        throw invalid("slot", "the slot must be text");
      }
      const looked = await lookUp(request.account, request.target);
      if (!looked.ok) return looked;
      const { found, view } = looked;
      if (request.submitter.kind === "connection" && hold > 0) {
        const { rows } = await ctx.db.query(
          `select 1 from ${s}.linked_revocations
           where source_account_id = $1 and layout_slot = $2 and table_name = $3 and revoked_at > $4
             ${request.slot === undefined ? "" : "and slot = $5"}
           limit 1`,
          [
            found.sourceAccount,
            found.slot,
            found.definition.name,
            new Date(ctx.now().getTime() - hold),
            ...(request.slot === undefined ? [] : [request.slot]),
          ],
        );
        if (rows.length > 0) {
          return {
            ok: false,
            code: "link_refused",
            reason:
              "the person removed this table from the slot recently; only they can add it again for now",
          };
        }
      }
      const window =
        view.time.type === "event"
          ? ((await windows(found.sourceAccount, [found])).get(
              key(found.slot, found.definition.name),
            ) ?? null)
          : null;
      return {
        ok: true,
        table: {
          target: request.target,
          channel: {
            sourceAccount: found.sourceAccount,
            source: found.source,
            slot: found.slot,
            table: found.definition.name,
          },
          description: found.definition.description ?? found.definition.name,
          fields: view.fields,
          time: view.time,
          structureVersion: structureVersion(view.time, view.fields),
          defaultWindowHours: window,
        },
      };
    },

    async read(request) {
      checkAccount(request?.account);
      checkCaller(request.caller, "caller");
      if (typeof request.structureVersion !== "string") {
        throw invalid(
          "structure_version",
          "the structure version the table was added with is needed",
        );
      }
      if (
        request.maxBytes !== undefined &&
        (!Number.isInteger(request.maxBytes) || request.maxBytes < 1)
      ) {
        throw invalid("max_bytes", "maxBytes must be a whole number of bytes, 1 or more");
      }
      if (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > MAX_READ_ROWS) {
        throw new CoreError(
          400,
          "invalid_argument",
          `limit must be a whole number from 1 to ${MAX_READ_ROWS}`,
          { reason: "limit" },
        );
      }
      if (
        request.fields !== undefined &&
        (!Array.isArray(request.fields) || !request.fields.every((f) => typeof f === "string"))
      ) {
        throw invalid("fields", "fields must be a list of field names");
      }
      const parts = parseTarget(request.target);
      if (!parts) {
        return notFound(`${String(request.target)} is not a target of format ${TARGET_FORMAT}`);
      }
      const found = await find(request.account, parts);
      if (!found) return notFound("no such table among the account's channels");
      // A table that gained optional fields since the link was made is read as it was then.
      const at = await viewAt(found, parts, request.structureVersion);
      if (!at.ok) {
        return "code" in at ? at : { ok: false, code: "structure_changed", current: at.current };
      }
      const { view } = at;
      const byTime = view.time.type === "event";
      const range =
        request.time === undefined || !byTime
          ? { from: undefined, to: undefined }
          : timeRange(request.time, found.definition);
      const wanted = request.fields ?? view.fields.map((f) => f.name);
      const own = new Map(view.fields.map((f) => [f.name, f]));

      const withholdings =
        request.caller.kind === "user" || !options.readPolicy
          ? []
          : checkPolicy(
              await options.readPolicy({
                account: request.account,
                caller: request.caller,
                source: found.source,
                sourceAccount: found.sourceAccount,
                slot: found.slot,
                table: found.definition.name,
                fields: [...wanted],
              }),
            );
      // What the read's range meets of each part held back; parts outside it are not the read's.
      const met = withholdings.flatMap((w) => {
        const from = later(w.from, range.from);
        const to = earlier(w.to, range.to);
        return from !== undefined && to !== undefined && from >= to ? [] : [{ ...w, from, to }];
      });
      // On a table with no time a part held back for a range is held back whole: its rows have no
      // event time to tell.
      const whole = met.filter((w) => w.fields === undefined);
      const nothing = whole.some((w) => !byTime || (w.from === undefined && w.to === undefined));

      const params: unknown[] = [found.sourceAccount, found.slot, found.definition.name];
      const param = (v: unknown) => `$${params.push(v)}`;
      const where = byTime
        ? [
            "event_at is not null",
            ...(range.from === undefined ? [] : [`event_at >= ${toTimestamp(param(range.from))}`]),
            ...(range.to === undefined ? [] : [`event_at < ${toTimestamp(param(range.to))}`]),
            ...whole.map(
              (w) =>
                `not (${[
                  ...(w.from === undefined ? [] : [`event_at >= ${toTimestamp(param(w.from))}`]),
                  ...(w.to === undefined ? [] : [`event_at < ${toTimestamp(param(w.to))}`]),
                ].join(" and ")})`,
            ),
          ]
        : ["not deleted"];
      const condition = `source_account_id = $1 and slot = $2 and table_name = $3 and ${where.join(" and ")}`;
      let rows: { data: Record<string, unknown> | null; event_ms: string | null }[] = [];
      if (!nothing) {
        // By event time, then the key: the order of `records_by_event_at`, which holds only the
        // records with an event time. A table with no time by its key's bytes, its primary key.
        ({ rows } = await ctx.db.query(
          `select data, ${epochMs("event_at")} as event_ms from ${s}.records where ${condition}
           order by ${byTime ? "event_at, record_key" : 'record_key collate "C"'}
           limit ${param(request.limit + 1)}`,
          params,
        ));
      }
      const byField = met.filter((w) => w.fields !== undefined);
      const out: Record<string, unknown>[] = [];
      let limitedBy: "rows" | "bytes" | null = rows.length > request.limit ? "rows" : null;
      let size = 2;
      for (const r of rows.slice(0, request.limit)) {
        const at = r.event_ms === null ? undefined : Number(r.event_ms);
        const hidden = new Set(
          byField.filter((w) => !byTime || covers(w, at)).flatMap((w) => w.fields ?? []),
        );
        const row = Object.fromEntries(
          wanted.map((name) => {
            const f = own.get(name);
            return [
              name,
              f && !hidden.has(name)
                ? contractValue(f, r.data ? ownValue(r.data, name) : undefined, found.timezone)
                : null,
            ];
          }),
        );
        if (request.maxBytes !== undefined) {
          size += Buffer.byteLength(JSON.stringify(row)) + (out.length > 0 ? 1 : 0);
          if (size > request.maxBytes) {
            limitedBy = "bytes";
            break;
          }
        }
        out.push(row);
      }
      const exceeded = limitedBy !== null;
      let total = out.length;
      if (exceeded) {
        const { rows: counted } = await ctx.db.query<{ n: string }>(
          `select count(*)::text as n from ${s}.records where ${condition}`,
          params.slice(0, -1),
        );
        total = Number(counted[0]?.n ?? 0);
      }
      return {
        ok: true,
        rows: out,
        exceeded,
        limitedBy,
        total,
        withheld: met.map((w) => ({
          fields: w.fields === undefined ? null : [...w.fields],
          from: w.from === undefined ? null : new Date(w.from).toISOString(),
          to: w.to === undefined ? null : new Date(w.to).toISOString(),
          reason: w.reason,
        })),
      };
    },

    async channels(account, caller) {
      checkAccount(account);
      checkCaller(caller, "caller");
      checkSeesChannels(caller);
      const { rows } = await ctx.db.query<{
        id: string;
        source: string;
        last: Date | null;
        connections: string;
        connected: string;
      }>(
        `select a.id, a.source,
                (select max(c.last_report_at) from ${s}.connections c where c.source_account_id = a.id) as last,
                (select count(*) from ${s}.connections c where c.source_account_id = a.id)::text as connections,
                (select count(*) from ${s}.connections c
                   where c.source_account_id = a.id and c.status = 'connected')::text as connected
         from ${s}.source_accounts a where a.account = $1 order by a.created_at, a.id`,
        [account],
      );
      const { rows: declared } = await ctx.db.query<{
        source_account_id: string;
        slot: string;
        definition: TableDocument;
      }>(
        `select t.source_account_id, t.slot, t.definition from ${s}.layout_tables t
         join ${s}.source_accounts a on a.id = t.source_account_id
         where a.account = $1 order by t.slot, t.name`,
        [account],
      );
      const connectable = options.connectable ? await options.connectable(account) : [];
      return {
        connected: rows.map((r) => ({
          sourceAccount: r.id,
          source: r.source,
          lastSyncAt: r.last ? new Date(r.last).toISOString() : null,
          error: Number(r.connected) === 0 ? "disconnected" : null,
          connections: Number(r.connections),
          tables: channelNames(declared.filter((d) => d.source_account_id === r.id))
            .filter((n) => viewOf(n.definition, undefined).ok)
            .map((n) => n.table),
        })),
        connectable: [...connectable],
      };
    },

    async tables(account, sourceAccount, caller, registered = []) {
      checkAccount(account);
      checkCaller(caller, "caller");
      checkSeesChannels(caller);
      const { rows: accounts } = await ctx.db.query<{ source: string }>(
        `select source from ${s}.source_accounts where id = $2 and account = $1`,
        [account, sourceAccount],
      );
      const sa = accounts[0];
      if (!sa) {
        throw new CoreError(404, "not_found", "no such source account", {
          reason: "source_account",
        });
      }
      const { rows } = await ctx.db.query<{ slot: string; definition: TableDocument }>(
        `select slot, definition from ${s}.layout_tables where source_account_id = $1 order by slot, name`,
        [sourceAccount],
      );
      const named = channelNames(rows);
      const dense = await windows(
        sourceAccount,
        rows.filter((r) => r.definition.time.type === "event"),
      );
      const tables = named.map(({ slot, definition, table }): ChannelTable => {
        const base = {
          slot,
          name: definition.name,
          table,
          description: definition.description ?? definition.name,
        };
        const view = viewOf(definition, undefined);
        if (!view.ok) {
          return {
            ...base,
            fields: definition.fields.map((f) => linkedField(f, namesOf(definition))),
            linkable: false,
            time: { type: definition.time.type },
            reason: view.reason,
          };
        }
        return {
          ...base,
          fields: view.fields,
          linkable: true,
          time: view.time,
          target: formatTarget({ sourceAccount, slot, table: definition.name }),
          structureVersion: structureVersion(view.time, view.fields),
          defaultWindowHours:
            view.time.type === "event" ? (dense.get(key(slot, definition.name)) ?? null) : null,
        };
      });
      const checks: RegisteredCheck[] = [];
      for (const link of registered) {
        const parts = parseTarget(link.target);
        if (!parts || parts.sourceAccount !== sourceAccount) continue;
        const row = rows.find(
          (r) =>
            r.slot.toLowerCase() === parts.slot.toLowerCase() &&
            r.definition.name.toLowerCase() === parts.table.toLowerCase(),
        );
        const view = row ? viewOf(row.definition, parts.fields) : undefined;
        const current = view?.ok ? structureVersion(view.time, view.fields) : null;
        checks.push({
          target: link.target,
          structureVersion: link.structureVersion,
          current,
          newer: current !== link.structureVersion,
        });
      }
      return { channel: { sourceAccount, source: sa.source }, tables, registered: checks };
    },

    async catalog(account, targets, caller) {
      checkAccount(account);
      if (!Array.isArray(targets)) throw invalid("targets", "targets must be a list");
      checkCaller(caller, "caller");
      const now = ctx.now().getTime();
      const out = new Map<string, Figures>();
      const asked: { target: string; parts: TargetParts }[] = [];
      for (const target of new Set(targets)) {
        const hit = cacheMs > 0 ? cache.get(`${account}\n${target}`) : undefined;
        if (hit && now - hit.at < cacheMs) {
          out.set(target, hit);
          continue;
        }
        const parts = parseTarget(target);
        if (!parts) {
          out.set(target, { at: now, entry: { target, ok: false, code: "link_target_not_found" } });
        } else asked.push({ target, parts });
      }
      if (asked.length > 0) {
        // One statement for all of them: each table's count as the writes keep it
        // (`record_counts`), and its earliest and latest event time, the ends of the event-time
        // index (only an event table's records have one).
        const timed = `r.source_account_id = t.source_account_id and r.slot = t.slot
          and r.table_name = t.name and r.event_at is not null`;
        const { rows } = await ctx.db.query<{
          i: number;
          source: string | null;
          slot: string | null;
          definition: TableDocument | null;
          sv: number | null;
          n: string | null;
          earliest: string | null;
          latest: string | null;
        }>(
          `select q.i, a.source, t.slot, t.definition, l.sv, c.n, c.earliest, c.latest
           from unnest($2::text[], $3::text[], $4::text[]) with ordinality as q(sa, slot, tbl, i)
           left join ${s}.source_accounts a on a.id = q.sa and a.account = $1
           left join ${s}.layout_tables t on t.source_account_id = a.id
             and lower(t.slot) = lower(q.slot) and lower(t.name) = lower(q.tbl)
           left join ${s}.layouts l on l.source_account_id = t.source_account_id and l.slot = t.slot
           left join ${s}.record_counts k on k.source_account_id = t.source_account_id
             and k.slot = t.slot and k.table_name = t.name
           left join lateral (
             select (case when t.definition->'time'->>'type' = 'event'
                          then coalesce(k.timed, 0) else coalesce(k.live, 0) end)::text as n,
                    ${epochMs(`(select min(r.event_at) from ${s}.records r where ${timed})`)} as earliest,
                    ${epochMs(`(select max(r.event_at) from ${s}.records r where ${timed})`)} as latest
             where t.slot is not null
           ) c on true
           order by q.i`,
          [
            account,
            asked.map((a) => a.parts.sourceAccount),
            asked.map((a) => a.parts.slot),
            asked.map((a) => a.parts.table),
          ],
        );
        if (cache.size > CATALOG_CACHE_SIZE) cache.clear();
        for (const r of rows) {
          const a = asked[Number(r.i) - 1];
          if (!a) continue;
          let view = r.definition ? viewOf(r.definition, a.parts.fields) : undefined;
          if (view && !view.ok && r.definition && r.slot !== null && (r.sv ?? 1) > 1) {
            // A whole table that gained a field a linked table cannot have: the links made before
            // read it as it was (`read`), so its figures are those of the latest version that can
            // be read.
            for (const definition of (
              await versionsOf({
                sourceAccount: a.parts.sourceAccount,
                slot: r.slot,
                definition: r.definition,
              })
            ).slice(1)) {
              const earlier = viewOf(definition, a.parts.fields);
              if (earlier.ok) {
                view = earlier;
                break;
              }
            }
          }
          const entry: CatalogEntry = view?.ok
            ? {
                target: a.target,
                ok: true,
                rows: Number(r.n ?? 0),
                earliest: r.earliest === null ? null : new Date(Number(r.earliest)).toISOString(),
                latest: r.latest === null ? null : new Date(Number(r.latest)).toISOString(),
              }
            : { target: a.target, ok: false, code: "link_target_not_found" };
          const figures: Figures =
            view?.ok && r.definition && r.slot !== null && r.source !== null
              ? {
                  at: now,
                  entry,
                  table: {
                    source: r.source,
                    sourceAccount: a.parts.sourceAccount,
                    slot: r.slot,
                    name: r.definition.name,
                    fields: view.fields.map((f) => f.name),
                    byTime: view.time.type === "event",
                  },
                }
              : { at: now, entry };
          out.set(a.target, figures);
          if (cacheMs > 0) cache.set(`${account}\n${a.target}`, figures);
        }
      }
      const answered = new Map<string, CatalogEntry>();
      for (const [target, f] of out) answered.set(target, await figuresFor(account, caller, f));
      return targets.map(
        (t) => answered.get(t) ?? { target: t, ok: false, code: "link_target_not_found" },
      );
    },

    async revoked(input) {
      checkAccount(input?.account);
      if (typeof input.slot !== "string" || input.slot === "")
        throw invalid("slot", "a slot is needed");
      const parts = parseTarget(input.target);
      if (!parts) throw invalid("target", `the target is not one of format ${TARGET_FORMAT}`);
      const found = await find(input.account, parts);
      if (!found) return { recorded: false };
      await ctx.db.query(
        `insert into ${s}.linked_revocations (source_account_id, layout_slot, table_name, slot, revoked_at)
         values ($1, $2, $3, $4, $5)
         on conflict (source_account_id, layout_slot, table_name, slot)
         do update set revoked_at = greatest(${s}.linked_revocations.revoked_at, excluded.revoked_at)`,
        [found.sourceAccount, found.slot, found.definition.name, input.slot, ctx.now()],
      );
      return { recorded: true };
    },
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────

function notFound(reason: string): Refusal {
  return { ok: false, code: "link_target_not_found", reason };
}

const key = (slot: string, table: string) => `${slot}\n${table}`;

/**
 * A layout's tables with their names in the channel: the table's own, or `<slot>.<table>` when
 * another slot of the layout has a table of that name (a layout slot's names are not the channel's).
 */
function channelNames<T extends { readonly slot: string; readonly definition: TableDocument }>(
  rows: readonly T[],
): (T & { readonly table: string })[] {
  const seen = new Map<string, number>();
  for (const r of rows) {
    const n = r.definition.name.toLowerCase();
    seen.set(n, (seen.get(n) ?? 0) + 1);
  }
  return rows.map((r) => ({
    ...r,
    table:
      (seen.get(r.definition.name.toLowerCase()) ?? 0) > 1
        ? `${r.slot}.${r.definition.name}`
        : r.definition.name,
  }));
}

/** A decimal's scale when the connector declared none, as saveslot's default for what is not a currency. */
const DEFAULT_SCALE = 6;

/**
 * The scale of a field the connector declared none for: a quantity's by its unit (a currency's
 * minor unit by ISO 4217, CNY and USD 2, JPY 0; 6 for any other unit, or one the unit vocabulary
 * does not have), a decimal's 6. The shared source's, as the kernel defaults it.
 */
function scaleOf(f: FieldDocument): number {
  const unit = typeof f["unit"] === "string" ? unitOf(f["unit"]) : undefined;
  return f.type === "quantity" && unit !== undefined ? defaultScale(unit) : DEFAULT_SCALE;
}

/**
 * A field as the provider gives it: its name, type and description (its name when it has none), its
 * aliases as the connector's draft gave them, a
 * quantity's unit (the one the connector declared: values are converted to it), a decimal's or a
 * quantity's scale (`scale`, or `precision.scale` as the contract's draft writes it; `scaleOf` when
 * it has neither), an enum's values.
 */
function linkedField(f: FieldDocument, names: ReadonlySet<string>): LinkedField {
  const precision = f["precision"];
  const declared =
    typeof f["scale"] === "number"
      ? f["scale"]
      : isObject(precision) && typeof precision["scale"] === "number"
        ? precision["scale"]
        : undefined;
  return {
    name: f.name,
    type: f.type,
    description: typeof f.description === "string" && f.description !== "" ? f.description : f.name,
    // Only those that keep the rules: a layout declared before they were checked may hold others.
    ...(usableAliases(f["aliases"], names).length > 0
      ? { aliases: usableAliases(f["aliases"], names) }
      : {}),
    ...(typeof f["unit"] === "string" && f["unit"] !== "" ? { unit: f["unit"] } : {}),
    ...(f.type === "decimal" || f.type === "quantity" ? { scale: declared ?? scaleOf(f) } : {}),
    ...(f.type === "enum" && Array.isArray(f["values"]) ? { values: f["values"] as string[] } : {}),
  };
}

/** A table's field names, folded as names are compared: no alias may be one. */
const namesOf = (table: TableDocument): ReadonlySet<string> =>
  new Set(table.fields.map((f) => foldAscii(f.name)));

/** The field types a linked table's field may have: the contract's, a reference excepted. */
const LINKED_FIELD_TYPES = new Set([
  "text",
  "integer",
  "decimal",
  "boolean",
  "enum",
  "date",
  "zoned_datetime",
  "quantity",
]);

/** Time fields a record's event time is worked out from (event-time.ts). */
const TIME_FIELD_TYPES = new Set(["date", "zoned_datetime"]);

/**
 * A table's view through a target's fields, or why it cannot be linked: a field it does not have
 * (not found), or a time it cannot serve (refused). The time field of an event table always comes
 * along, as the source key always comes along in a subscription: a read by a range of event time
 * needs it.
 */
function viewOf(table: TableDocument, chosen: readonly string[] | undefined): View {
  const declared = new Map(table.fields.map((f) => [f.name, f]));
  for (const f of chosen ?? []) {
    if (!declared.has(f)) return notFound(`the table ${table.name} has no field ${f}`);
  }
  let time: LinkedTime;
  if (table.time.type === "none") {
    time = { type: "none" };
  } else if (table.time.type === "event") {
    const field = typeof table.time.field === "string" ? declared.get(table.time.field) : undefined;
    if (!field || !TIME_FIELD_TYPES.has(field.type)) {
      return {
        ok: false,
        code: "link_refused",
        reason: `the table ${table.name}'s time field is not a date or a zoned date-time, so its rows cannot be read by event time`,
      };
    }
    time = { type: "event", field: field.name };
  } else {
    return {
      ok: false,
      code: "link_refused",
      reason: `the table ${table.name} has time type ${table.time.type}: only event tables and tables with no time can be linked`,
    };
  }
  const keep = chosen === undefined ? undefined : new Set(chosen);
  if (keep && time.type === "event") keep.add(time.field);
  const names = namesOf(table);
  const fields = table.fields
    .filter((f) => !keep || keep.has(f.name))
    .map((f) => linkedField(f, names));
  const odd = fields.find((f) => !LINKED_FIELD_TYPES.has(f.type));
  if (odd) {
    return {
      ok: false,
      code: "link_refused",
      reason: `the field ${odd.name} of the table ${table.name} has type ${odd.type}, which a linked table cannot have`,
    };
  }
  // A quantity is given in the unit declared for it, which saveslot compiles only from its unit
  // vocabulary: one without a unit, or with one the vocabulary does not have, cannot be given.
  const unitless = fields.find(
    (f) => f.type === "quantity" && (f.unit === undefined || unitOf(f.unit) === undefined),
  );
  if (unitless) {
    return {
      ok: false,
      code: "link_refused",
      reason:
        unitless.unit === undefined
          ? `the quantity field ${unitless.name} of the table ${table.name} declares no unit`
          : `the quantity field ${unitless.name} of the table ${table.name} is in ${unitless.unit}, which is not in SaveSlot's unit vocabulary`,
    };
  }
  return { ok: true, fields, time };
}

function invalid(param: string, message: string): CoreError {
  return new CoreError(400, "invalid_argument", message, { reason: "malformed", param });
}

function checkAccount(account: unknown): asserts account is string {
  if (typeof account !== "string" || account === "")
    throw invalid("account", "an account is needed");
}

function checkCaller(caller: unknown, param: string): asserts caller is LinkedCaller {
  if (
    !isObject(caller) ||
    typeof caller["principal"] !== "string" ||
    (caller["kind"] !== "user" && caller["kind"] !== "connection") ||
    !(
      caller["slots"] === undefined ||
      caller["slots"] === "all" ||
      (Array.isArray(caller["slots"]) && caller["slots"].every((x) => typeof x === "string"))
    )
  ) {
    throw invalid(param, `${param} must be { principal, kind: "user" | "connection", slots? }`);
  }
}

/** Channels are listed to a user's session and to connections that see every slot. */
function checkSeesChannels(caller: LinkedCaller): void {
  if (caller.kind === "connection" && caller.slots !== undefined && caller.slots !== "all") {
    throw new CoreError(
      403,
      "insufficient_scope",
      "a connection limited to some slots does not see channels",
      {
        required_scope: "all_slots",
      },
    );
  }
}

/** A part held back, its ends in epoch milliseconds. */
interface Part {
  readonly fields?: readonly string[];
  readonly from: number | undefined;
  readonly to: number | undefined;
  readonly reason: string;
}

/** The read policy's answer, checked: a policy that answers something else is the host's bug. */
function checkPolicy(policy: unknown): Part[] {
  if (policy === undefined || policy === null) return [];
  if (!isObject(policy))
    throw new Error("connector-core: the read policy must answer { withhold? }");
  const list = policy["withhold"];
  if (list === undefined) return [];
  if (!Array.isArray(list))
    throw new Error("connector-core: the read policy's withhold must be a list");
  return list.map((w: unknown, i) => {
    const bad = (what: string): never => {
      throw new Error(`connector-core: the read policy's withhold[${i}] ${what}`);
    };
    if (!isObject(w) || typeof w["reason"] !== "string" || w["reason"] === "") {
      return bad("needs a reason");
    }
    const fields = w["fields"];
    if (
      fields !== undefined &&
      (!Array.isArray(fields) || !fields.every((f) => typeof f === "string"))
    ) {
      return bad("has fields that are not a list of names");
    }
    const end = (name: "from" | "to"): number | undefined => {
      const v = w[name];
      if (v === undefined) return undefined;
      const at =
        v instanceof Date ? v.getTime() : typeof v === "string" ? parseInstant(v) : undefined;
      if (at === undefined || Number.isNaN(at)) return bad(`has a ${name} that is not an instant`);
      return at;
    };
    return {
      ...(fields === undefined ? {} : { fields: fields as string[] }),
      from: end("from"),
      to: end("to"),
      reason: w["reason"],
    };
  });
}

function later(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a > b ? a : b;
}

function earlier(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a < b ? a : b;
}

/** Whether a part held back covers an event time. */
function covers(part: Part, at: number | undefined): boolean {
  if (at === undefined) return true;
  return (part.from === undefined || at >= part.from) && (part.to === undefined || at < part.to);
}
