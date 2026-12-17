// What a schema draft changes that a query written by name can be broken by (02-architecture §4
// «Contract operations and internal operations»; 12-artifacts/04-lifecycle §5): the tables and
// fields it drops or renames, and whether it renames the slot, by ID, with the version it was
// compiled on. Read back from the draft's `schema.compiled` (its `changes` carry IDs, 09 §5.5), so a
// draft read again, applied or pending, gives the same. For the service only: no contract operation.

import type {
  DraftId,
  DraftSubmittedTarget,
  FieldId,
  SchemaChangeRecord,
  SlotId,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import type { TenantStore } from "../store/ports.ts";

export interface DraftNameChanges {
  readonly slot: SlotId;
  /** The version the draft was compiled on. */
  readonly baseVersion: number;
  /** `drop_table`, `rename_table`. */
  readonly tables: readonly TableId[];
  /** `drop_field`, `rename_field`, with their table. */
  readonly fields: readonly { readonly table: TableId; readonly field: FieldId }[];
  /** `rename_slot`. */
  readonly slotRenamed: boolean;
}

/**
 * The name changes of the draft `draft` changing an existing slot; undefined when there is no such
 * draft, or it created its slot (nothing there to break).
 */
export async function draftNameChanges(
  store: TenantStore,
  draft: DraftId,
): Promise<DraftNameChanges | undefined> {
  return store.read(async (tx) => {
    const r = await tx.query<{ slot_id: string; type: string; path: string; body: string | null }>(
      `SELECT v.slot_id, e.type, c.path, c.body FROM schema_versions v
         JOIN log_events s ON s.seq = v.compiled_seq
         JOIN log_events e ON e.op = s.op
         JOIN log_content c ON c.seq = e.seq
        WHERE v.draft_id = $1
          AND ((e.type = 'schema.draft_submitted' AND c.path = 'target')
            OR (e.type = 'schema.compiled' AND c.path = 'changes'))`,
      [draft],
    );
    const block = (type: string, path: string) => {
      const x = r.rows.find((y) => y.type === type && y.path === path);
      return x?.body == null ? undefined : (JSON.parse(x.body) as unknown);
    };
    const slot = r.rows[0]?.slot_id as SlotId | undefined;
    const submitted = block("schema.draft_submitted", "target") as DraftSubmittedTarget | undefined;
    const changes = block("schema.compiled", "changes") as SchemaChangeRecord[] | undefined;
    if (
      slot === undefined ||
      submitted === undefined ||
      changes === undefined ||
      submitted.creates_slot !== false
    )
      return undefined;
    const tables: TableId[] = [];
    const fields: { table: TableId; field: FieldId }[] = [];
    let slotRenamed = false;
    for (const c of changes) {
      const t = c.target as { slot?: true; table?: TableId; field?: FieldId };
      if (c.change === "rename_slot") slotRenamed = true;
      else if ((c.change === "drop_table" || c.change === "rename_table") && t.table !== undefined)
        tables.push(t.table);
      else if (
        (c.change === "drop_field" || c.change === "rename_field") &&
        t.table !== undefined &&
        t.field !== undefined
      )
        fields.push({ table: t.table, field: t.field });
    }
    return { slot, baseVersion: submitted.base_version, tables, fields, slotRenamed };
  });
}
