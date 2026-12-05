// A write while a migration of its slot builds (08-schema-migration «迁移中的写入»): it is written
// into the version switched from as ever, and converted into the new one later by the build and its
// catch-up. Three kinds are refused in the write's own transaction, so that no write lets a confirmed
// migration fail at its switch: a value that does not convert into the new version, one that breaks
// a constraint the new version tightens without a `backfill`, and any write to a table the draft
// changed as never written. Values a write gives back without writing them (an undo or a revert
// carrying an earlier value, a schema constant) are not refused here: the build counts those.

import type {
  CompiledBaseTable,
  CompiledSchema,
  FieldId,
  FieldValue,
} from "@fluxvita/saveslot-contract-core";
import { convertFieldValue, type TableMap, tableMapOf, tightenedOf } from "../apply/convert.ts";
import type { NewEvent } from "../log/index.ts";
import type { WriteValidationDetail } from "../request/types.ts";
import { breaksField, tightenedWithout } from "../schema/index.ts";
import { migrationItem, versionOf } from "../schema/migration-failure.ts";
import type { ReadTx } from "../store/ports.ts";

/** What a write on a slot is checked against while one of its migrations builds. */
export interface BuildWriteChecks {
  readonly targetSv: number;
  /** The `schema_change` item it was confirmed by; none for a build started by the policy. */
  readonly item?: string;
  /** Per base table in both versions: its map into the new version, and the new fields tightened without a backfill. */
  readonly tables: ReadonlyMap<
    string,
    {
      readonly map: TableMap;
      readonly tightened: ReadonlyMap<FieldId, CompiledBaseTable["fields"][number]>;
    }
  >;
  /** The tables the draft changed as never written (07 «从未被写入的表上改结构»). */
  readonly neverWritten: ReadonlySet<string>;
}

/**
 * The checks of the migration of `slot` started and not over (one at a time per slot), none when none
 * is: from its confirmation on, whether or not its build has begun. Read off the two versions'
 * definitions, every base table in both: a table whose values keep their shape converts nothing.
 */
export async function buildWriteChecks(
  tx: ReadTx,
  slot: string,
): Promise<BuildWriteChecks | undefined> {
  const r = await tx.query<{ draft_id: string; from_sv: unknown; target_sv: unknown }>(
    "SELECT draft_id, from_sv, target_sv FROM migrations WHERE slot_id = $1 AND state = 'started'",
    [slot],
  );
  const m = r.rows[0];
  if (m === undefined) return undefined;
  const from = await versionOf(tx, slot, Number(m.from_sv));
  const to = await versionOf(tx, slot, Number(m.target_sv));
  const checks = tightenedWithout(from.compiled, to.compiled);
  const tables = new Map<
    string,
    { map: TableMap; tightened: Map<FieldId, CompiledBaseTable["fields"][number]> }
  >();
  for (const { id } of to.compiled.tables) {
    const was = baseOf(from.compiled, id);
    const next = baseOf(to.compiled, id);
    if (was === undefined || next === undefined) continue;
    tables.set(id, {
      map: tableMapOf(was, next, tightenedOf(to.changes, id)),
      tightened: new Map(checks.filter((k) => k.table === id).map((k) => [k.field.id, k.field])),
    });
  }
  const neverWritten = new Set(
    to.changes.flatMap((c) =>
      c.as_never_written === true && typeof c.target["table"] === "string"
        ? [c.target["table"] as string]
        : [],
    ),
  );
  const item = await migrationItem(tx, m.draft_id);
  return {
    targetSv: Number(m.target_sv),
    ...(item !== undefined ? { item } : {}),
    tables,
    neverWritten,
  };
}

const baseOf = (s: CompiledSchema, id: string): CompiledBaseTable | undefined => {
  const t = s.tables.find((x) => x.id === id);
  return t?.kind === "base" ? t : undefined;
};

/** How a refusal names a table and a field: as the request's version does. */
export interface BuildWriteNames {
  readonly table: (table: string) => string;
  readonly field: (table: string, field: FieldId) => string;
}

/**
 * The details a write's events are refused by under `checks` (`migrate_failed`), in the order of its
 * ops; none when it passes. Each op on a table changed as never written is refused whole; each value
 * the op itself writes on a rebuilt table is converted into the new version, and refused when it
 * does not convert or, converted, breaks a constraint tightened without a backfill.
 */
export function refusedDuringBuild(
  checks: BuildWriteChecks,
  events: readonly NewEvent[],
  names: BuildWriteNames,
): WriteValidationDetail[] {
  const out: WriteValidationDetail[] = [];
  const refusedOps = new Set<number>();
  for (const e of events) {
    if (e.type !== "write.base") continue;
    const blocks = e.blocks as Readonly<Record<string, unknown>>;
    const target = blocks["target"] as { table: string; op_index?: number } | undefined;
    if (target === undefined || target.op_index === undefined) continue;
    const op = target.op_index;
    const table = names.table(target.table);
    if (checks.neverWritten.has(target.table)) {
      if (!refusedOps.has(op))
        out.push({ op, table, path: `ops/${op}`, code: "migrate_failed", reason: "table_written" });
      refusedOps.add(op);
      continue;
    }
    const t = checks.tables.get(target.table);
    if (t === undefined) continue;
    const seen = new Set<string>();
    for (const [path, body] of Object.entries(blocks)) {
      const at = /^fields\/([^/]+)\/[^/]+$/.exec(path);
      if (at === null) continue;
      const item = body as { value?: FieldValue };
      if (!("value" in item) || item.value === undefined) continue;
      // A value given back rather than written: a schema constant, or carried from an earlier item.
      const sources = (blocks[`sources/${path.slice("fields/".length)}`] ?? []) as {
        kind?: string;
        carried?: unknown;
      }[];
      if (sources.some((s) => s.kind === "schema_const" || s.carried !== undefined)) continue;
      const field = at[1] as FieldId;
      if (seen.has(field)) continue;
      const map = t.map.fields.get(field);
      if (map === undefined || map.op === "drop") continue;
      const converted = convertFieldValue(map, item.value);
      const reason = !converted.ok
        ? converted.why
        : t.tightened.has(field) &&
            breaksField(
              t.tightened.get(field) as CompiledBaseTable["fields"][number],
              converted.value,
            )
          ? ("constraint" as const)
          : undefined;
      if (reason === undefined) continue;
      seen.add(field);
      refusedOps.add(op);
      const name = names.field(target.table, field);
      out.push({
        op,
        table,
        field: name,
        path: `ops/${op}/set/${name}`,
        code: "migrate_failed",
        reason,
      });
    }
  }
  return out;
}
