// apply of `values.resettled` (docs/zh-CN/spec/09-event-format.md §5.14): rows an older version left
// with values that are not what their contributions give, settled again from those contributions.
//
// Each row listed is settled from its items in effect up to this event, each in the current
// version's shape, as a write settles a row. An item this event restates (`restated/<k>`) takes the
// content given here, written in the version current at this event; its status, interval, sources
// and registrations stay as the source table has them.
//
// Every version cell of the fields listed is closed and opened again at this operation, whether or
// not its value changes. What the cells held is not looked at: a value an older version got wrong
// is not in the log, and a replay may never have had it, so comparing would leave a replay with
// other cells than the store the log is of (K12).

import type {
  CompiledBaseTable,
  CompiledSchema,
  JsonValue,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { canonical } from "../time/index.ts";
import { ApplyError, type Change } from "./model.ts";
import { constsOf, type RestatedHere, type RowItem, rowItems } from "./row-items.ts";
import { itemsInShape, type SlotVersion, slotVersions } from "./shapes.ts";
import { type OpenCell, settleRowChanges, storedValid } from "./write-base.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** The intent of the version cells it opens. */
export const RESETTLED_INTENT = "values_repair";

/** A row listed, read by the caller: its items as this event leaves them, in the current shape. */
export interface ResettledRow {
  readonly table: CompiledBaseTable;
  readonly rowId: string;
  readonly fields: ReadonlySet<string>;
  readonly items: Parameters<typeof settleRowChanges>[2];
  readonly openCells: readonly OpenCell[];
  readonly count: number;
  /** The items of the row this event gives a content, by their block's path. */
  readonly given: readonly { readonly path: string; readonly item: RowItem }[];
}

const inconsistent = (seq: Seq, message: string) => new ApplyError("inconsistent", seq, message);

/** Reads the rows a `values.resettled` lists. `cells`: a row's open cells and row count. */
export async function readResettled(
  tx: ReadTx,
  seq: Seq,
  slot: string,
  present: Obj,
  cells: (
    tx: ReadTx,
    table: CompiledBaseTable,
    rowId: string,
  ) => Promise<{ openCells: OpenCell[]; count: number }>,
): Promise<ResettledRow[]> {
  const versions = await slotVersions(tx, slot);
  const now = versions.at(-1) as SlotVersion | undefined;
  const compiled: CompiledSchema | undefined = now?.compiled;
  const restated = new Map<string, RestatedHere & { readonly path: string }>();
  for (const [path, v] of Object.entries(present)) {
    if (!/^restated\/\d+$/.test(path)) continue;
    const b = v as Obj;
    restated.set(`${String(b["event"])}/${String(b["field"])}/${String(b["k"])}`, {
      path,
      seq,
      block: b,
    });
  }
  const placed = new Set<string>();
  const rows: ResettledRow[] = [];
  const listed = Object.entries(present).flatMap(([path, v]) => {
    const m = /^rows\/(\d+)$/.exec(path);
    return m === null ? [] : [{ n: Number(m[1]), v: v as Obj }];
  });
  for (const { n, v } of listed.sort((a, b) => a.n - b.n)) {
    const rowId = (v["row"] ?? v["entity"]) as string;
    const table = compiled?.tables.find((t) => t.id === v["table"]);
    if (now === undefined || table?.kind !== "base")
      throw inconsistent(seq, `rows/${n}: no base table ${String(v["table"])} in the slot`);
    if ((table.time.type === "state") !== "entity" in v)
      throw inconsistent(seq, `rows/${n}: ${rowId} is not what a row of ${table.id} is named by`);
    const own = new Set<string>(table.fields.map((f) => f.id));
    const fields = v["fields"] as readonly string[];
    for (const f of fields)
      if (!own.has(f)) throw inconsistent(seq, `rows/${n}: ${table.id} has no field ${f}`);
    const origin = await tx.query<{ table_id: string }>(
      "SELECT table_id FROM row_origins WHERE row_id = $1",
      [rowId],
    );
    if (origin.rows[0] !== undefined && origin.rows[0].table_id !== table.id)
      throw inconsistent(
        seq,
        `rows/${n}: ${rowId} is a row of ${origin.rows[0].table_id}, not of ${table.id}`,
      );
    const items = await rowItems(tx, table.id, rowId, constsOf(tx, slot), seq, restated);
    const given = items.flatMap((item) => {
      const r = restated.get(`${item.event}/${item.target}/${item.k}`);
      if (r === undefined) return [];
      placed.add(r.path);
      const iv = (r.block["valid"] ?? {}) as { from?: string; to?: string };
      const valid = storedValid(iv.from ?? null, iv.to ?? null);
      if (
        item.status !== r.block["status"] ||
        JSON.stringify(canonical(item.valid)) !== JSON.stringify(canonical(valid))
      )
        throw inconsistent(seq, `${r.path}: not the judgement the item has`);
      return [{ path: r.path, item }];
    });
    const shaped = itemsInShape(versions, table.id, now.sv, items);
    if (!shaped.ok)
      throw inconsistent(
        seq,
        `item ${shaped.item.event}/${shaped.item.target}/${shaped.item.k} of ${rowId} does not convert to version ${now.sv} (${shaped.why})`,
      );
    rows.push({
      table,
      rowId,
      fields: new Set(fields),
      items: shaped.items,
      given,
      ...(await cells(tx, table, rowId)),
    });
  }
  for (const r of restated.values())
    if (!placed.has(r.path))
      throw inconsistent(seq, `${r.path}: not an item in effect of a row the event lists`);
  return rows;
}

/** The changes of a `values.resettled`. Pure. */
export function planResettled(seq: Seq, rows: readonly ResettledRow[]): Change[] {
  return rows.flatMap((row) => {
    const { changes } = settleRowChanges(
      row.table,
      row.rowId,
      row.items,
      row.openCells,
      row.count,
      seq,
      RESETTLED_INTENT,
      new Set(),
      row.fields,
    );
    return [
      ...row.given.map(
        ({ path, item }): Change => ({
          kind: "base_sources_given",
          row_id: row.rowId,
          event: item.event,
          field: item.target,
          k: item.k,
          given_seq: seq,
          given_path: path,
        }),
      ),
      ...changes.map((c) => (c.kind === "cells" ? withoutBlanks(c, row.fields) : c)),
    ];
  });
}

/**
 * Without the empty cells of fields not listed that no item gives: a field added to the table after
 * the row was written has none, and this event does not speak of it.
 */
function withoutBlanks(c: Extract<Change, { kind: "cells" }>, listed: ReadonlySet<string>): Change {
  const at = (name: string) => c.columns.indexOf(name);
  const [field, src, revoked, noValue] = [
    at("field_id"),
    at("src_event"),
    at("revoked"),
    at("no_value"),
  ];
  return {
    ...c,
    rows: c.rows.filter(
      (r) =>
        listed.has(r[field] as string) ||
        r[src] !== null ||
        r[revoked] !== null ||
        r[noValue] !== null,
    ),
  };
}
