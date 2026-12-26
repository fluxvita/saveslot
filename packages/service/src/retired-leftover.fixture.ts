// What 0.6.0 left when it carried out a deletion confirmed by a later release (02-architecture §4
// `openTenant`): the deleted value in the tables of the version before a field was added. This
// version leaves nothing there, so the rows are put back by hand after it carried the deletion out.
// packages/store-pglite/src/repair-retired.test.ts has stores the release wrote.

import {
  type AnchorStore,
  confirmDeletion,
  executeDeletion,
  type OpsContext,
  previewDeletion,
  resolve,
  type SqlValue,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";

const notes = (added: readonly object[]) => ({
  name: "notes",
  kind: "base",
  description: "notes",
  time: { type: "none" },
  fields: [{ name: "x", type: "text", required: true, description: "one line" }, ...added],
});
const LATER = { name: "y", type: "text", description: "added later" };
const TABLES = ["t_t1_v1", "t_t1_v1__ver"];

/** How many rows of the retired version's tables hold the deleted value. */
export const valuesLeft = (store: TenantStore): Promise<number> =>
  store.read(async (tx) => {
    let n = 0;
    for (const t of TABLES) {
      const r = await tx.query(`SELECT 1 FROM "${t}" x WHERE to_jsonb(x)::text LIKE '%GONEQ%'`);
      n += r.rows.length;
    }
    return n;
  });

/** Makes it in the slot `home`, new. */
export async function leaveValue(
  t: { readonly store: TenantStore; readonly anchor: AnchorStore; readonly tenant: string },
  ctx: () => OpsContext,
): Promise<void> {
  const draft = (base_version: number | null, added: readonly object[]) =>
    schemaDraft(t.store, ctx(), {
      document: { slot: "home", base_version, timezone: "UTC", tables: [notes(added)] },
    } as never);
  await draft(null, []);
  await write(t.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "to be deleted" }],
    ops: [{ table: "notes", intent: "insert", set: { x: "GONEQ" } }],
  } as never);
  const { item } = (await draft(1, [LATER])) as { item?: { id: string; item_ver: string } };
  if (item !== undefined)
    await resolve(t.store, ctx(), {
      id: item.id,
      decision: "confirm",
      item_ver: item.item_ver,
    } as never);
  const kept = await t.store.read(async (tx) => {
    const out: { name: string; row: Record<string, unknown> }[] = [];
    for (const name of TABLES) {
      const r = await tx.query<Record<string, unknown>>(`SELECT * FROM "${name}"`);
      for (const row of r.rows) out.push({ name, row });
    }
    return out;
  });
  const source = await t.store.read(async (tx) => {
    const r = await tx.query<{ id: string }>(
      `SELECT so.source_id AS id FROM sources so JOIN log_content c ON c.seq = so.seq
       WHERE c.path = 'text' AND c.body LIKE '%to be deleted%'`,
    );
    return r.rows[0]?.id as string;
  });
  const { binding } = await previewDeletion(t.store, { sources: [source] });
  const { deletion } = await confirmDeletion(t.store, t.anchor, ctx(), { binding, handle: "dc_1" });
  await executeDeletion(t.store, t.anchor, {
    tenant: t.tenant,
    id: deletion.id,
    now: ctx().now,
  } as never);
  await t.store.write(async (tx) => {
    for (const { name, row } of kept) {
      const cols = Object.keys(row);
      const names = cols.map((c) => `"${c}"`).join(", ");
      const places = cols.map((_, i) => `$${i + 1}`).join(", ");
      const values = Object.values(row) as SqlValue[];
      await tx.query(`INSERT INTO "${name}" (${names}) VALUES (${places})`, values);
    }
  });
}
