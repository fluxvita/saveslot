// `reads.list` (docs/zh-CN/spec/04-contract.md §17; 04-contract-types.md §8.3; 05-surfaces «HTTP»:
// user sessions only): the read audit, newest first — who read what and when, the rows and the
// versions read (at most 50 a read, with the count), tables recorded at table level, the business
// time asked. Versions, never values. With `per_connection`, each reader's latest reads in one
// call, not paged. The ops layer writes the buffered reads first.

import type { EntityId, RowId, SourceId, TableId } from "@fluxvita/saveslot-contract-core";
import { isId } from "@fluxvita/saveslot-contract-core";
import type { ReadEntry, ReadOperation, ReadOrigin, ReadValid } from "../audit/index.ts";
import {
  fold,
  get,
  has,
  instantText,
  isJsonNumber,
  isObj,
  keysOf,
  nearest,
  type Obj,
  parseDateTime,
} from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { digest, limitOf, pageAfter, positionOf } from "./page.ts";
import { type KeySpec, rangeOf } from "./rows.ts";
import { reachOf, restoreCount } from "./select.ts";
import { visibleSlots } from "./slots.ts";
import { actors } from "./timeline.ts";
import { type Actor, invalid, ReadError } from "./types.ts";

export interface ReadsListResult {
  readonly total: number;
  /** The next page's position, unsigned (the service layer wraps it as `next_cursor`). */
  readonly next_position?: string;
  /** The read records reach back to this moment: the tenant's creation while none are pruned. */
  readonly covered_since: string;
  readonly reads: readonly {
    readonly read: string;
    readonly at: string;
    readonly actor: Actor;
    readonly task?: string;
    readonly operation: ReadOperation;
    readonly selfcheck?: true;
    readonly slot?: string;
    readonly sv?: number;
    readonly table?: string;
    /** `table` was dropped since, and has the last name it had: its ID, as another may have the name. */
    readonly dropped_table?: TableId;
    readonly rows?: readonly {
      readonly target: { readonly table: string; readonly row?: RowId; readonly entity?: EntityId };
      readonly seq: number;
      readonly dropped_table?: TableId;
    }[];
    readonly rows_total?: number;
    readonly coarse?: readonly {
      readonly table: string;
      readonly pos: number;
      readonly dropped_table?: TableId;
    }[];
    readonly valid?: ReadValid;
    readonly source?: SourceId;
    readonly fetched_rows?: number;
    readonly origin?: ReadOrigin;
  }[];
}

const KEYS = new Set([
  "connection",
  "slot",
  "table",
  "of_task",
  "origin_artifact",
  "since",
  "until",
  "limit",
  "position",
  "per_connection",
]);
const ROWS_SHOWN = 50;
/** The most `per_connection` takes (04-contract-types §8.3 `ReadsListParams`). */
const PER_CONNECTION_MAX = 50;

/** `per_connection` checked: an integer from 1 to 50, given with neither `limit` nor a position. */
function perConnectionOf(params: Obj): number | undefined {
  if (!has(params, "per_connection")) return undefined;
  const v = get(params, "per_connection");
  const n = typeof v === "number" ? v : isJsonNumber(v) ? Number(v.text) : Number.NaN;
  if (!Number.isInteger(n) || n < 1 || n > PER_CONNECTION_MAX)
    throw invalid("malformed", "per_connection");
  // Not paged: a page size or a later page has nothing to mean here.
  for (const k of ["limit", "position"]) if (has(params, k)) throw invalid("mutually_exclusive", k);
  return n;
}

/**
 * The read origin as stored: JSONB, which a driver may give parsed or as text. Its keys in the
 * order 04-contract-types §10.4 writes them.
 */
function originOf(v: unknown): ReadOrigin {
  const o = (typeof v === "string" ? JSON.parse(v) : v) as ReadOrigin;
  return {
    artifact: o.artifact,
    rev: o.rev,
    ...(o.trial === true ? { trial: true as const } : {}),
    ...(o.share !== undefined ? { share: o.share } : {}),
    ...(o.viewer !== undefined ? { viewer: o.viewer } : {}),
  };
}

interface Read {
  readonly n: number;
  readonly entry: ReadEntry;
  /** How many rows with a target the read has: `entry.rows` holds the first ROWS_SHOWN only. */
  readonly rowsTotal: number;
}

/** `reads.list` for a user session. */
export async function readsListInTx(
  tx: ReadTx,
  input: {
    readonly actor: string;
    readonly now: string;
    readonly params: unknown;
  },
): Promise<ReadsListResult> {
  if (!isId("user", input.actor)) {
    throw new ReadError("insufficient_scope", "reads.list is for user sessions", {
      required_scope: "user_session",
    });
  }
  const given = input.params;
  if (!isObj(given)) throw invalid("malformed", "");
  const params: Obj = given;
  for (const k of keysOf(params)) if (!KEYS.has(k)) throw invalid("malformed", k);
  const perConnection = perConnectionOf(params);
  const text = (k: string) => {
    if (!has(params, k)) return undefined;
    const v = get(params, k);
    if (typeof v !== "string" || v === "") throw invalid("malformed", k);
    return v;
  };
  const instant = (k: string) => {
    const v = text(k);
    if (v === undefined) return undefined;
    const p = parseDateTime(v, "UTC", false);
    if (!p.ok || p.assumed) throw invalid("malformed", k);
    return instantText(p.epochMs);
  };
  const since = instant("since");
  const until = instant("until");
  const ofTask = text("of_task");
  const originArtifact = text("origin_artifact");
  // An Artifact ID, or nothing could match: refused, not answered empty.
  if (originArtifact !== undefined && !isId("artifact", originArtifact))
    throw invalid("malformed", "origin_artifact");

  // Names of slots and tables (current definitions).
  const slots = await visibleSlots(tx, { kind: "all" });
  const slotName = new Map<string, string>(slots.map((x) => [x.slot, x.name]));
  const tableName = new Map<string, string>();
  for (const x of slots) for (const t of x.tables) tableName.set(t.id, `${x.name}.${t.name}`);

  let actorFilter: string | undefined;
  const connection = text("connection");
  if (connection !== undefined) {
    const p = await tx.query<{ id: string; name: string | null }>(
      "SELECT id, name FROM principals WHERE kind = 'connection'",
    );
    const hit = p.rows.find((x) => x.id === connection || x.name === connection);
    if (hit === undefined)
      throw new ReadError("not_found", "no such connection", {
        reason: "connection",
        param: "connection",
      });
    actorFilter = hit.id;
  }
  const slotFilter = text("slot");
  const slotId =
    slotFilter === undefined
      ? undefined
      : [...slotName].find(([, n]) => fold(n) === fold(slotFilter))?.[0];
  if (slotFilter !== undefined && slotId === undefined)
    throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
  const tableFilter = text("table");
  // The table filter knows the names that appear in read records (04-contract, on `nearest`): a
  // record has its tables' IDs, so those are the names a table has or had, dropped since or not. A
  // name two tables had is both.
  const named = tableFilter === undefined ? undefined : await everyTable(tx);
  const tables =
    tableFilter === undefined || named === undefined
      ? undefined
      : [...named].filter(([, t]) =>
          [...t.names].some(
            (n) => fold(n) === fold(tableFilter) || fold(bareName(n)) === fold(tableFilter),
          ),
        );
  // A name no table had: `unknown_table`, with the nearest names, as wherever a table is named
  // (04-contract-types §9): qualified names for a qualified one, bare names for a bare one.
  if (tableFilter !== undefined && named !== undefined && tables?.length === 0) {
    const qualified = tableFilter.includes(".");
    const names = [
      ...new Set(
        [...named.values()].flatMap((t) => [...t.names].map((n) => (qualified ? n : bareName(n)))),
      ),
    ];
    throw new ReadError("unknown_table", `unknown table ${JSON.stringify(tableFilter)}`, {
      param: "table",
      name: tableFilter,
      nearest: nearest(
        tableFilter,
        names.map((name) => ({ name })),
      ),
    });
  }
  const tableIds = tables === undefined ? undefined : new Set(tables.map(([id]) => id));

  // Slots frozen by a whole slot's deletion, and their tables (04-contract §17 `reads.list`): during
  // the grace period the slot does not exist for any caller. Left out as the records are read, not
  // removed, so that a cancellation lists them again as they were.
  const frozen = await tx.query<{ id: string }>(
    "SELECT id FROM slots WHERE frozen_by IS NOT NULL ORDER BY id",
  );
  const frozenSlots = frozen.rows.map((x) => x.id);
  const frozenTables = await tablesOf(tx, frozenSlots);
  const frozenSources = new Set<string>();
  if (frozenSlots.length > 0) {
    const r = await tx.query<{ source_id: string }>(
      "SELECT source_id FROM sources WHERE slot_id = ANY($1::text[])",
      [frozenSlots] as never,
    );
    for (const x of r.rows) frozenSources.add(x.source_id);
  }

  // The filters as SQL over `read_log l` (04-contract §17): a record is kept as the whole read kept
  // it. `at` is the entry's "now", an instant in one form (`toISOString`, as `isInstant` checks it)
  // in a `COLLATE "C"` column, so comparing its text is comparing the instants, as `since` and
  // `until` are written in the same form. A slot or a table: the record's own, one any of its rows
  // or table-level records is of, or one its shape names (`shapeNames`): a table a statement read and
  // got no row of is in its shape alone, and so are the slots of a
  // `catalog`, or of a list of items or of sources, of several.
  const p: unknown[] = [];
  const arg = (v: unknown, cast = "") => {
    p.push(v);
    return `$${p.length}${cast}`;
  };
  const kept: string[] = [];
  if (actorFilter !== undefined) kept.push(`l.actor = ${arg(actorFilter)}`);
  if (ofTask !== undefined) kept.push(`l.task = ${arg(ofTask)}`);
  // The Artifact a read was made for (04-contract §17 `origin_artifact`): the stored read origin's.
  if (originArtifact !== undefined) kept.push(`l.origin->>'artifact' = ${arg(originArtifact)}`);
  if (since !== undefined) kept.push(`l.at >= ${arg(since)}`);
  if (until !== undefined) kept.push(`l.at < ${arg(until)}`);
  // The shape (`read_log.shape`, 04-write-and-read «What shape a read record keeps») holds one of
  // these texts. It holds no text of a caller's, and an ID only quoted, so a text found is the ID.
  const shapeNames = (texts: readonly string[]) =>
    `EXISTS (SELECT 1 FROM unnest(${arg(texts, "::text[]")}) q WHERE strpos(l.shape, q) > 0)`;
  if (slotId !== undefined) {
    // A read of one slot has it as its own, and everything it read is of it (no reference crosses
    // slots): only one that has none is looked into.
    const t = arg([...(await tablesOf(tx, [slotId]))], "::text[]");
    kept.push(
      `(l.slot_id = ${arg(slotId)} OR (l.slot_id IS NULL AND (${shapeNames([`"${slotId}"`])}
        OR EXISTS (SELECT 1 FROM read_log_rows r WHERE r.read_id = l.read_id AND r.table_id = ANY(${t})))))`,
    );
  }
  if (tables !== undefined && tableIds !== undefined) {
    const t = arg([...tableIds], "::text[]");
    // A statement's shape has a table as `"slot"."table"`: a table's ID alone may be an alias there.
    const inShape = tables.map(([id, x]) => `"${x.slot}"."${id}"`);
    kept.push(
      `(l.table_id = ANY(${t}) OR (l.operation = 'sql' AND ${shapeNames(inShape)})
        OR EXISTS (SELECT 1 FROM read_log_rows r WHERE r.read_id = l.read_id AND r.table_id = ANY(${t})))`,
    );
  }
  // A read that read only frozen slots: what it records of slots (its slot, its table, its source,
  // the tables of its rows and table-level records, the slots its shape names) is there and all of
  // it is of frozen slots. A read that records none (a list made before its slots were recorded) is
  // not one: it is listed.
  if (frozenSlots.length > 0) {
    const f = arg(frozenSlots, "::text[]");
    const t = arg([...frozenTables], "::text[]");
    const src = arg([...frozenSources], "::text[]");
    kept.push(
      `NOT ((l.slot_id IS NOT NULL OR l.table_id IS NOT NULL OR l.source_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM read_log_rows r WHERE r.read_id = l.read_id)
          OR ${shapeNames(frozenSlots.map((x) => `"${x}"`))})
        AND NOT ${shapeNames(slots.map((x) => `"${x.slot}"`))}
        AND (l.slot_id IS NULL OR l.slot_id = ANY(${f}))
        AND (l.table_id IS NULL OR l.table_id = ANY(${t}))
        AND (l.source_id IS NULL OR l.source_id = ANY(${src}))
        AND NOT EXISTS (SELECT 1 FROM read_log_rows r
          WHERE r.read_id = l.read_id AND NOT (r.table_id = ANY(${t}))))`,
    );
  }

  // Without `per_connection`: a page of the reads, newest first, and its position.
  async function paged() {
    // A later page lists the reads recorded up to the first page's last one (04-contract §15).
    const latestRow = await tx.query<{ n: unknown }>("SELECT max(n) AS n FROM read_log");
    const latestN = latestRow.rows[0]?.n;
    const latest = latestN === null || latestN === undefined ? 0 : Number(latestN);
    const identity = digest({
      connection: actorFilter ?? null,
      slot: slotId ?? null,
      table: tableIds === undefined ? null : [...tableIds].sort(),
      of_task: ofTask ?? null,
      // Only when given: a cursor made before this filter existed stays good.
      ...(originArtifact !== undefined ? { origin_artifact: originArtifact } : {}),
      since: since ?? null,
      until: until ?? null,
    });
    const specs: KeySpec[] = [{ type: "count", dir: "desc" }];
    const restore = await restoreCount(tx);
    const position = await positionOf(tx, params, {
      identity,
      specs,
      restoreCount: restore,
      // For user sessions only: the range is all slots.
      range: rangeOf({ kind: "all" }),
      latest,
      // A whole slot's deletion changes what is listed under a slot filter too: a read of the slot
      // filtered by may have read others.
      reach: reachOf({ kind: "all" }),
      // The state the first page's last read record read: no later than the first page, so a
      // deletion changed since then only ever expires the position once too often, never misses.
      // Looked up by its number, the point the position gives as it is checked (`readPosition`).
      opOf: async (n) => {
        const r = await tx.query<{ pos: unknown }>("SELECT pos FROM read_log WHERE n = $1", [
          n,
        ] as never);
        const pos = r.rows[0]?.pos;
        return pos === null || pos === undefined ? undefined : Number(pos);
      },
    });
    const upTo = position?.seq ?? latest;
    const limit = limitOf(params);
    const listed = [...kept, `l.n <= ${arg(upTo, "::bigint")}`];
    const counted = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM read_log l WHERE ${listed.join(" AND ")}`,
      p as never,
    );
    const total = Number(counted.rows[0]?.n ?? 0);
    // The page and one more (whether more follow), newest first, after the position's number.
    const after = position?.keys[0];
    const pageWhere = [
      ...listed,
      ...(typeof after === "number" ? [`l.n < ${arg(after, "::bigint")}`] : []),
    ];
    const written = await tx.query<Record<string, unknown>>(
      `SELECT l.* FROM read_log l WHERE ${pageWhere.join(" AND ")} ORDER BY l.n DESC LIMIT ${arg(limit + 1, "::bigint")}`,
      p as never,
    );
    return {
      written,
      limit,
      total,
      pageOf: (items: Read[]) =>
        pageAfter(
          items.map((item) => ({ item, keys: [item.n] })),
          {
            specs,
            identity,
            position,
            seq: upTo,
            at: position?.at ?? input.now,
            restoreCount: restore,
            range: rangeOf({ kind: "all" }),
            limit,
          },
        ),
    };
  }
  // Each reader's latest `per_connection`, newest first (04-contract §17 `reads.list`): a reader
  // is a principal (each connection, and the user session's own reads as one more), and its reads
  // are found by the (actor, n) index, at most that many each. Not paged: no position, no next.
  let written: { readonly rows: readonly Record<string, unknown>[] };
  let limit: number;
  let total: number;
  let pageOf: (items: Read[]) => { page: Read[]; next?: string | undefined };
  if (perConnection !== undefined) {
    written = await tx.query<Record<string, unknown>>(
      `SELECT x.* FROM principals p CROSS JOIN LATERAL (
         SELECT l.* FROM read_log l WHERE ${["l.actor = p.id", ...kept].join(" AND ")}
         ORDER BY l.n DESC LIMIT ${arg(perConnection, "::bigint")}) x
       ORDER BY x.n DESC`,
      p as never,
    );
    limit = written.rows.length;
    total = limit;
    pageOf = (items) => ({ page: items });
  } else {
    ({ written, limit, total, pageOf } = await paged());
  }

  // Of the page's reads (not the one more, which only says more follow): the first ROWS_SHOWN rows
  // with a target (in their order), the table-level records, and how many rows with a target each
  // has.
  const readIds = written.rows.slice(0, limit).map((x) => String(x["read_id"]));
  const rows = await tx.query<{
    read_id: string;
    k: number;
    table_id: string;
    target: string | null;
    ver_op: unknown;
  }>(
    `SELECT read_id, k, table_id, target, ver_op FROM (
       SELECT r.read_id, r.k, r.table_id, r.target, r.ver_op,
         row_number() OVER (PARTITION BY r.read_id, r.target IS NULL ORDER BY r.k) AS i
       FROM read_log_rows r WHERE r.read_id = ANY($1::text[]) AND NOT (r.table_id = ANY($3::text[]))) x
     WHERE target IS NULL OR i <= $2 ORDER BY read_id, k`,
    [readIds, ROWS_SHOWN, [...frozenTables]] as never,
  );
  const totals = await tx.query<{ read_id: string; n: string }>(
    `SELECT read_id, count(*)::text AS n FROM read_log_rows
     WHERE read_id = ANY($1::text[]) AND target IS NOT NULL AND NOT (table_id = ANY($2::text[]))
     GROUP BY read_id`,
    [readIds, [...frozenTables]] as never,
  );
  const rowsTotal = new Map(totals.rows.map((x) => [x.read_id, Number(x.n)]));
  const rowsOf = new Map<string, (typeof rows.rows)[number][]>();
  for (const r of rows.rows) {
    const mine = rowsOf.get(r.read_id);
    if (mine === undefined) rowsOf.set(r.read_id, [r]);
    else mine.push(r);
  }
  const items: Read[] = written.rows.map((x) => {
    const id = String(x["read_id"]);
    const mine = rowsOf.get(id) ?? [];
    const entry: ReadEntry = {
      read: id as never,
      actor: String(x["actor"]) as never,
      task: (x["task"] as string | null) ?? null,
      at: String(x["at"]) as never,
      pos: Number(x["pos"]) as never,
      operation: String(x["operation"]) as never,
      ...(x["selfcheck"] === true ? { selfcheck: true as const } : {}),
      // What it read of a frozen slot is left out (its rows and table-level records above too).
      ...(x["slot_id"] !== null && !frozenSlots.includes(String(x["slot_id"]))
        ? { slot: x["slot_id"] as never }
        : {}),
      ...(x["sv"] !== null && !frozenSlots.includes(String(x["slot_id"]))
        ? { sv: Number(x["sv"]) }
        : {}),
      ...(x["table_id"] !== null && !frozenTables.has(String(x["table_id"]))
        ? { table: x["table_id"] as never }
        : {}),
      ...(x["valid"] !== null ? { valid: JSON.parse(String(x["valid"])) as ReadValid } : {}),
      ...(x["source_id"] !== null && !frozenSources.has(String(x["source_id"]))
        ? { source: x["source_id"] as never }
        : {}),
      ...(x["rule_version"] !== null ? { ruleVersion: Number(x["rule_version"]) } : {}),
      ...(x["evaluated_at"] !== null ? { evaluatedAt: String(x["evaluated_at"]) as never } : {}),
      ...(x["fetched_rows"] !== null && x["fetched_rows"] !== undefined
        ? { fetchedRows: Number(x["fetched_rows"]) }
        : {}),
      ...(x["origin"] !== null && x["origin"] !== undefined
        ? { origin: originOf(x["origin"]) }
        : {}),
      rows: mine
        .filter((r) => r.target !== null)
        .map((r) => ({
          table: r.table_id as never,
          target: r.target as string,
          ...(r.ver_op !== null ? { ver: { op: Number(r.ver_op) as never, restoreCount: 0 } } : {}),
        })),
      coarse: mine.filter((r) => r.target === null).map((r) => r.table_id as never),
      lastRead: [],
    };
    return { n: Number(x["n"]), entry, rowsTotal: rowsTotal.get(id) ?? 0 };
  });
  const { page, next } = pageOf(items);
  const who = await actors(
    tx,
    page.map((x) => x.entry.actor),
  );
  // A table no slot has now was dropped: the last name it had, and its ID beside it.
  const idsShown = page.flatMap(({ entry: e }) => [
    ...(e.table === undefined ? [] : [e.table]),
    ...e.rows.map((r) => r.table),
    ...e.coarse,
  ]);
  const past = idsShown.some((id) => !tableName.has(id)) ? await everyTable(tx) : undefined;
  const tn = (id: string) => tableName.get(id) ?? past?.get(id)?.last ?? id;
  const dropped = (id: string) =>
    !tableName.has(id) && past?.has(id) === true ? { dropped_table: id as TableId } : {};
  // Reads are kept from the tenant's creation (no pruning yet).
  const created = await tx.query<{ at: string }>("SELECT at FROM log_events WHERE seq = 1");
  return {
    total,
    ...(next !== undefined ? { next_position: next } : {}),
    covered_since: created.rows[0]?.at ?? input.now,
    reads: page.map(({ entry: e, rowsTotal: rowsCount }) => {
      const shown = e.rows.slice(0, ROWS_SHOWN);
      return {
        read: e.read,
        at: e.at,
        actor: who.get(e.actor) as Actor,
        ...(e.task !== null ? { task: e.task } : {}),
        operation: e.operation,
        ...(e.selfcheck === true ? { selfcheck: true as const } : {}),
        ...(e.slot !== undefined ? { slot: slotName.get(e.slot) ?? e.slot } : {}),
        ...(e.sv !== undefined ? { sv: e.sv } : {}),
        ...(e.table !== undefined ? { table: tn(e.table), ...dropped(e.table) } : {}),
        ...(e.rows.length > 0
          ? {
              rows: shown.map((r) => ({
                target: {
                  table: tn(r.table),
                  ...(r.target.startsWith("e_")
                    ? { entity: r.target as EntityId }
                    : { row: r.target as RowId }),
                },
                seq: Number(r.ver?.op ?? 0),
                ...dropped(r.table),
              })),
              rows_total: rowsCount,
            }
          : {}),
        ...(e.coarse.length > 0
          ? { coarse: e.coarse.map((t) => ({ table: tn(t), pos: Number(e.pos), ...dropped(t) })) }
          : {}),
        ...(e.valid !== undefined ? { valid: e.valid } : {}),
        ...(e.source !== undefined ? { source: e.source } : {}),
        ...(e.fetchedRows !== undefined ? { fetched_rows: e.fetchedRows } : {}),
        ...(e.origin !== undefined ? { origin: e.origin } : {}),
      };
    }),
  };
}

/** The name after the slot's. */
const bareName = (qualified: string) => qualified.slice(qualified.indexOf(".") + 1);

/**
 * Every table a version in effect, now or before, of a slot that is there has or had, by its ID:
 * its qualified names, as each of those versions gave them and under the slot's name now, and the
 * last of the latter. Of a slot frozen by its whole deletion, or deleted whole, none: neither its
 * names nor its IDs are given to anyone.
 */
async function everyTable(
  tx: ReadTx,
): Promise<Map<string, { readonly slot: string; readonly names: Set<string>; last: string }>> {
  const r = await tx.query<{ slot: string; now: string; then: string; id: string; name: string }>(
    `SELECT s.id AS slot, s.name AS now, c.body::jsonb ->> 'name' AS "then", t ->> 'id' AS id, t ->> 'name' AS name
     FROM slots s JOIN schema_versions v ON v.slot_id = s.id AND v.switched_seq IS NOT NULL
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     CROSS JOIN LATERAL jsonb_array_elements(c.body::jsonb -> 'tables') t
     WHERE s.frozen_by IS NULL AND c.body IS NOT NULL ORDER BY s.id, v.switched_seq`,
  );
  const out = new Map<string, { slot: string; names: Set<string>; last: string }>();
  for (const x of r.rows) {
    const last = `${x.now}.${x.name}`;
    const was = out.get(x.id) ?? { slot: x.slot, names: new Set<string>(), last };
    was.names.add(last).add(`${x.then}.${x.name}`);
    was.last = last;
    out.set(x.id, was);
  }
  return out;
}

/**
 * Every table ID the slots `slots` held in any version compiled: from the versions' `compiled`
 * blocks, not from `catalog`, which has no row for a linked table the slot was created with (the
 * creating switch writes rows only for tables with a physical table). Read for frozen slots on
 * purpose, to leave out what was read of them; only the IDs leave the query, never a document.
 */
async function tablesOf(tx: ReadTx, slots: readonly string[]): Promise<Set<string>> {
  if (slots.length === 0) return new Set();
  const r = await tx.query<{ table_id: string }>(
    `SELECT DISTINCT t ->> 'id' AS table_id FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     CROSS JOIN LATERAL jsonb_array_elements(c.body::jsonb -> 'tables') t
     WHERE v.slot_id = ANY($1::text[]) AND c.body IS NOT NULL`,
    [[...slots]] as never,
  );
  return new Set(r.rows.map((x) => x.table_id));
}
