// Tests only: every row or entity a deletion event lists, read as the log last gave it
// (`recordsAsGiven`), against what is stored. `apply` stores the same judgements, so they agree; the
// control (`written`: the records as written) shows the comparison tells the two readings apart.
//
// Compared, per row: the items in effect (event, target, index, status, and on a state table the
// interval) with the source table as `apply` reads it (`rowItems`); the "reverted" registrations;
// on a state table, the cells by giver with the version table's open cells; and every candidate or
// proposal of an open item (`trackedItems` over `pending_items`) is a candidate or awaiting item of
// the state not closed. A candidate of the state in no open item is no difference: a candidate
// keeps that status once its item closes, and writes read open items from the item events.
// Where pending deletions touch the row and their replay answers, the replay too: its state is the
// one read as given, and its records are the ones the write path judges on.

import { constsOf, rowItems } from "../apply/row-items.ts";
import { type OpRecord, stateFromRecord } from "../judge/index.ts";
import { EVERYTHING, effective, refKey } from "../judge/state.ts";
import { stateCellsByGiver } from "../judge/versions.ts";
import { openItemsOn } from "../pending/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { restoreHistory } from "../store/restore-point.ts";
import { canonical } from "../time/index.ts";
import { compiledVersions, priorDeletions } from "./deletion-row.ts";
import { WriteError } from "./errors.ts";
import { trackedItems } from "./pipeline.ts";
import { tableShape } from "./plan.ts";
import { rowEvents } from "./reads.ts";
import { decodeRecords, type RowContext } from "./record.ts";
import { readRowRecords, recordsAsGiven } from "./row-as-given.ts";
import { rowRecords } from "./row-replay.ts";
import { recordsInShape } from "./switched.ts";

// biome-ignore lint/suspicious/noExplicitAny: rows read as JSON
type Any = any;

/** One row compared: what differs (empty lists where nothing does), or why it was not read. */
export interface AsGivenCheck {
  readonly row: string;
  readonly table: string;
  readonly touchedBy: readonly number[];
  readonly items?: { readonly stored: string[]; readonly read: string[] };
  readonly registrations?: { readonly stored: string[]; readonly read: string[] };
  readonly cells?: { readonly stored: string[]; readonly read: string[] };
  /** Candidates or proposals of open items the state does not hold open. */
  readonly openNotRead?: string[];
  /** Not read: the reader's `unknown`, or an error decoding. */
  readonly notRead?: string;
  /**
   * Refused as the write path refuses it today, with the records as written too: a row the item
   * layer does not decode (a deletion gave an item its candidates again). No difference.
   */
  readonly refused?: string;
  /**
   * Where pending deletions touch the row and their replay answers (`rowRecords`), that replay's
   * state against the one read as given (every item: status, content, and on a state table the
   * interval; on a state table the cells by giver), and its records against those the write path
   * judges on (`readRowRecords`). Absent where the replay does not answer.
   */
  readonly replay?: { readonly stored: string[]; readonly read: string[] } | "same";
}

const iv = (v: readonly { from: unknown; to: unknown }[]) =>
  JSON.stringify((canonical([...v] as never) as Any[]).map((x) => [x.from, x.to]));

const diff = (stored: string[], read: string[]) =>
  JSON.stringify(stored) === JSON.stringify(read)
    ? undefined
    : {
        stored: stored.filter((x) => !read.includes(x)),
        read: read.filter((x) => !stored.includes(x)),
      };

/** Whether a check found a difference (a row not read counts as one). */
export const asGivenDiffers = (c: AsGivenCheck): boolean =>
  c.notRead !== undefined ||
  c.items !== undefined ||
  c.registrations !== undefined ||
  c.cells !== undefined ||
  (c.replay !== undefined && c.replay !== "same") ||
  (c.openNotRead?.length ?? 0) > 0;

/**
 * Every row a deletion event lists, read as given (`mode` `given`) or as written (`written`, the
 * control), compared with storage. Rows no deletion event lists are left out.
 */
export async function checkRowsAsGiven(
  tx: ReadTx,
  mode: "given" | "written" = "given",
): Promise<AsGivenCheck[]> {
  const rows = await tx.query<{ row_id: string; table_id: string }>(
    `SELECT DISTINCT target_row AS row_id, target_table AS table_id FROM log_events
     WHERE type = 'write.base' AND target_row IS NOT NULL ORDER BY 1`,
  );
  const out: AsGivenCheck[] = [];
  const priors = new Map<string, Awaited<ReturnType<typeof priorDeletions>>>();
  for (const { row_id: id, table_id: table } of rows.rows) {
    const asWritten = await rowEvents(tx, table, id, { ownOpsOnly: true });
    if (asWritten.length === 0) continue;
    const slot = (
      await tx.query<{ slot: string }>("SELECT slot FROM log_events WHERE seq = $1", [
        asWritten[0]?.header.seq as number,
      ])
    ).rows[0]?.slot as string;
    let prior = priors.get(slot);
    if (prior === undefined) {
      prior = await priorDeletions(tx, slot);
      priors.set(slot, prior);
    }
    const versions = await compiledVersions(tx, slot);
    const compiled = versions
      .flatMap((v: Any) => v.tables as Any[])
      .filter((t: Any) => t.id === table && t.kind === "base")
      .at(-1);
    const shape = tableShape(compiled);
    const isState = shape.kind === "state";
    const ctx: RowContext = {
      table: table as never,
      target: isState ? { entity: id as never } : { row: id as never },
      shape,
      granularity: isState ? compiled.time.granularity : "date",
      restores: await restoreHistory(tx),
    };
    let given: ReturnType<typeof recordsAsGiven>;
    try {
      given = recordsAsGiven(ctx, id, asWritten, prior);
    } catch (e) {
      if (!(e instanceof WriteError && e.detail.reason === "not_implemented")) throw e;
      out.push({ row: id, table, touchedBy: [], refused: e.message });
      continue;
    }
    if (given.touchedBy.length === 0) continue;
    const base = { row: id, table, touchedBy: given.touchedBy };
    let records = given.records;
    if (mode === "written") {
      try {
        records = decodeRecords(ctx, asWritten);
      } catch (e) {
        out.push({ ...base, notRead: String((e as Error).message) });
        continue;
      }
    } else if (given.unknown !== undefined) {
      out.push({ ...base, notRead: given.unknown });
      continue;
    }
    const state = stateFromRecord(shape, await recordsInShape(tx, table as never, id, records));
    const stored = await rowItems(tx, table, id, constsOf(tx, slot));
    const items = diff(
      stored
        .map(
          (x) =>
            `${x.event}/${x.target}/${x.k} ${x.status}${isState ? ` ${iv(x.valid as never)}` : ""}`,
        )
        .sort(),
      state.items
        .filter((x) => effective(x.status))
        .map((x) => `${refKey(x)} ${x.status}${isState ? ` ${iv(x.valid)}` : ""}`)
        .sort(),
    );
    const registrations = diff(
      stored
        .filter((x) => x.reverted.length > 0)
        .map(
          (x) =>
            `${x.event}/${x.target}/${x.k} ${JSON.stringify(x.reverted.map((r: Any) => [r.op, iv(r.valid)]).sort())}`,
        )
        .sort(),
      state.items
        .filter((x) => effective(x.status) && state.registrations(x, EVERYTHING).length > 0)
        .map(
          (x) =>
            `${refKey(x)} ${JSON.stringify(
              state
                .registrations(x, EVERYTHING)
                .map((r) => [r.op, iv(r.valid)])
                .sort(),
            )}`,
        )
        .sort(),
    );
    let cells: ReturnType<typeof diff>;
    if (isState) {
      const instant = compiled.time.granularity === "instant";
      const col = (c: string) =>
        instant
          ? `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
          : `${c}::text`;
      const held = (
        await tx.query<Any>(
          `SELECT *, ${col("valid_from")} AS vf, ${col("valid_to")} AS vt
           FROM "${compiled.physical.table}__ver" WHERE row_id = $1 AND rec_to IS NULL`,
          [id],
        )
      ).rows.map((c: Any) => {
        const giver =
          c.src_event === null ? undefined : `${Number(c.src_event)}/${c.src_field}/${c.src_k}`;
        const what =
          c.field_id === "existence"
            ? `gap ${giver}`
            : giver === undefined
              ? "empty"
              : c.no_value === true || c[`f_${c.field_id}`] === null
                ? `no_value ${giver}`
                : `value ${giver}`;
        return [c.field_id, c.vf ?? "", c.vt ?? "", what];
      });
      const read = stateCellsByGiver(state).map((c) => c.slice(0, 4));
      cells = diff(joined(held), joined(read));
    }
    // The replay, where it answers: the state read as given is the replay's (each item and, on a
    // state table, the cells by giver); and the records the write path judges on (`readRowRecords`)
    // are the replay's, word for word. The records read as given are not: a resolution's decided
    // candidates in blocks a pending deletion lists, a record all of whose contributions the
    // deletions take, an undo's write-backs' `deps` on an event table.
    let replay: AsGivenCheck["replay"];
    if (mode === "given") {
      const r = await rowRecords(tx, ctx, id, asWritten);
      if (r !== undefined) {
        const rs = stateFromRecord(shape, await recordsInShape(tx, table as never, id, r.records));
        const keys = (x: typeof state) => [
          ...x.items
            .map(
              (y) =>
                `${refKey(y)} ${y.status}${isState ? ` ${iv(y.valid)}` : ""} ${JSON.stringify(y.content)}`,
            )
            .sort(),
          ...(isState ? joined(stateCellsByGiver(x).map((c) => c.slice(0, 4))) : []),
        ];
        const recs = (xs: readonly OpRecord[]) =>
          xs.map((x) => `record ${canonicalJson(x)}`).sort();
        const judged = (await readRowRecords(tx, ctx, id, asWritten)).records;
        replay =
          diff([...keys(rs), ...recs(r.records)], [...keys(state), ...recs(judged)]) ?? "same";
      }
    }
    const ev = await rowEvents(tx, table, id, { includePendingDeletionBlocks: true });
    const open = await openItemsOn(tx, table, id);
    const tracked = trackedItems(
      ev,
      new Map(open.map((x) => [x.id, x.versionOp as never])),
      new Set(open.filter((x) => x.otherWriter).map((x) => x.id)),
    );
    const openRefs = new Set(
      tracked
        .filter((t) => open.some((o) => o.id === t.item))
        .flatMap((t) => t.refs.map((x) => `${x.event}/${x.target}/${x.k}`)),
    );
    const stateOpen = new Set(
      state.items
        .filter(
          (x) =>
            (x.status === "candidate" && !state.closedCandidate(x.event, x.target)) ||
            (x.status === "awaiting" && !state.resolvedAwaiting(x.event)),
        )
        .map((x) => refKey(x)),
    );
    out.push({
      ...base,
      ...(items !== undefined ? { items } : {}),
      ...(registrations !== undefined ? { registrations } : {}),
      ...(cells !== undefined ? { cells } : {}),
      ...(replay !== undefined ? { replay } : {}),
      openNotRead: [...openRefs].filter((x) => !stateOpen.has(x)).sort(),
    });
  }
  return out;
}

/** JSON with object keys sorted, so that two equal records give one string. */
function canonicalJson(v: unknown): string {
  const sorted = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sorted)
      : x !== null && typeof x === "object"
        ? Object.fromEntries(
            Object.keys(x as object)
              .sort()
              .map((k) => [k, sorted((x as Record<string, unknown>)[k])]),
          )
        : x;
  return JSON.stringify(sorted(v));
}

/** Cells `[field, from, to, what]` (`""` an open end), empty ones left out, adjacent ones joined. */
function joined(cells: readonly (readonly string[])[]): string[] {
  const by = new Map<string, [string, string][]>();
  for (const [f, a, b, what] of cells as [string, string, string, string][]) {
    if (what === "empty") continue;
    const k = `${f}|${what}`;
    by.set(k, [...(by.get(k) ?? []), [a, b]]);
  }
  const out: string[] = [];
  for (const [k, ys] of [...by].sort()) {
    ys.sort((x, y) =>
      x[0] === y[0] ? 0 : x[0] === "" ? -1 : y[0] === "" ? 1 : x[0] < y[0] ? -1 : 1,
    );
    const j: [string, string][] = [];
    for (const [a, b] of ys) {
      const l = j.at(-1);
      if (l !== undefined && l[1] === a && a !== "") l[1] = b;
      else j.push([a, b]);
    }
    for (const [a, b] of j) out.push(`${k}|${a}|${b}`);
  }
  return out;
}
