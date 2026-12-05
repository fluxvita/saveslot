// What callers are told of a slot's migration outside its own item (04-contract-types
// `MigrationStatus`), within the caller's visible range:
// - `migrationFailedNotices`: the notice `migration_failed` (04-contract-types §7) for each slot a
//   call involves whose last migration failed, no draft compiled since, within 7 days of the failure;
// - `unknownNameMigration`: the `migration` an `unknown_table` / `unknown_field` carries when the
//   name resolves only in the target version of the slot's migration, building or failed (§9).
// The `schema_change` item is given only to a caller who sees the whole slot, as items are.

import type { CompiledSchema, MigrationFailureCause } from "@fluxvita/saveslot-contract-core";
import { fold, splitTableName } from "../request/names.ts";
import { type SlotMigration, slotMigration, versionOf } from "../schema/index.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { involvedSlots, type NoticeRefs } from "./notices.ts";
import { type Visibility, type VisibleSlot, visibleSlots, wholeSlot } from "./slots.ts";

/** How long after its failure a failed migration is told in notices (a kernel constant). */
export const MIGRATION_FAILED_NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

/** `MigrationStatus` as callers outside the item get it: no `progress`, no `failure`. */
export interface MigrationStatusOut {
  readonly target_sv: number;
  readonly state: "building" | "failed";
  readonly item?: `pi_${string}`;
  readonly cause?: MigrationFailureCause;
}

/** A slot's migration as `MigrationStatus`, its item only for a caller who sees the whole slot. */
export function migrationOut(m: SlotMigration, s: VisibleSlot): MigrationStatusOut {
  return {
    target_sv: m.target_sv,
    state: m.state,
    ...(m.item !== undefined && wholeSlot(s) ? { item: m.item } : {}),
    ...(m.cause !== undefined ? { cause: m.cause } : {}),
  };
}

export interface MigrationFailedNotice {
  readonly code: "migration_failed";
  readonly slot: string;
  readonly target_sv: number;
  readonly cause?: MigrationFailureCause;
  readonly item?: `pi_${string}`;
}

/**
 * The `migration_failed` notices of a call: one a slot it involves in the failed state of a
 * migration (as `catalog` gives it), failed within `MIGRATION_FAILED_NOTICE_MS` of `now`. By slot
 * name.
 */
export async function migrationFailedNotices(
  store: TenantStore,
  visibility: Visibility,
  refs: NoticeRefs,
  now: string,
): Promise<MigrationFailedNotice[]> {
  return store.read(async (tx) => {
    const slots = await visibleSlots(tx, visibility);
    const ids = await involvedSlots(tx, slots, refs);
    const out: MigrationFailedNotice[] = [];
    for (const s of slots) {
      if (!ids.has(s.slot)) continue;
      const m = await slotMigration(tx, s.slot);
      if (m?.state !== "failed" || m.failedAt === undefined) continue;
      if (Date.parse(now) - Date.parse(m.failedAt) > MIGRATION_FAILED_NOTICE_MS) continue;
      const o = migrationOut(m, s);
      out.push({
        code: "migration_failed",
        slot: s.name,
        target_sv: o.target_sv,
        ...(o.cause !== undefined ? { cause: o.cause } : {}),
        ...(o.item !== undefined ? { item: o.item } : {}),
      });
    }
    return out.sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));
  });
}

/** What an `unknown_table` / `unknown_field` names, as the kernel refused it. */
export interface UnknownName {
  readonly code: "unknown_table" | "unknown_field";
  readonly name: string;
  /** `unknown_field`: the table's ID. */
  readonly table_id?: string;
}

/**
 * The migration of the slot a refused name resolves in only at the migration's target version
 * (building, or failed with no draft compiled since); none when it does not, or when that table is
 * not in the caller's range. A field: of the table `table_id`. A table: by its name, `slot.table`
 * or bare among the visible slots; the first slot by name it resolves in.
 */
export async function unknownNameMigration(
  store: TenantStore,
  visibility: Visibility,
  u: UnknownName,
): Promise<MigrationStatusOut | undefined> {
  return store.read(async (tx) => {
    const slots = await visibleSlots(tx, visibility);
    if (u.code === "unknown_field") {
      if (u.table_id === undefined) return undefined;
      const s = slots.find((x) => x.tables.some((t) => t.id === u.table_id));
      if (s === undefined) return undefined;
      return targetHas(tx, s, (c) => {
        const t = c.tables.find((x) => x.id === u.table_id);
        return t?.kind === "base" && t.fields.some((f) => fold(f.name) === fold(u.name));
      });
    }
    const [prefix, table] = splitTableName(u.name);
    const among = prefix === undefined ? slots : slots.filter((x) => fold(x.name) === fold(prefix));
    for (const s of [...among].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const m = await targetHas(tx, s, (c) =>
        c.tables.some(
          (t) =>
            fold(t.name) === fold(table) &&
            (s.rangeTables === undefined || s.rangeTables.has(t.id)),
        ),
      );
      if (m !== undefined) return m;
    }
    return undefined;
  });
}

/** The slot's migration, when its target version's definition passes `has`. */
async function targetHas(
  tx: ReadTx,
  s: VisibleSlot,
  has: (c: CompiledSchema) => boolean,
): Promise<MigrationStatusOut | undefined> {
  const m = await slotMigration(tx, s.slot);
  if (m === undefined) return undefined;
  const { compiled } = await versionOf(tx, s.slot, m.target_sv);
  return has(compiled) ? migrationOut(m, s) : undefined;
}
