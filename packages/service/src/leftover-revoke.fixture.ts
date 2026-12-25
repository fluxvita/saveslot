// A row as a cancellation of 0.5.4 or earlier could leave it (02-architecture §4 `openTenant`): three
// deletions of one entity, the first cancelled, and the revoke another of them took away still in
// `base_sources`. The row the release left is put back by hand, this version not leaving it.
// packages/store-pglite/src/repair-sources.test.ts has stores the releases wrote.

import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  type OpsContext,
  previewDeletion,
  type SqlValue,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";

const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "x", type: "text", required: true, description: "one line" },
    { name: "y", type: "text", description: "another line" },
  ],
};

/** The rows of the source table that are a revoke's. */
export const revokesLeft = (store: TenantStore): Promise<number> =>
  store.read(
    async (tx) =>
      (await tx.query("SELECT 1 FROM base_sources WHERE field_id = 'existence'")).rows.length,
  );

/** Makes it in the slot `home`, new; gives the entity and the deletions still pending. */
export async function leaveRevoke(
  t: { readonly store: TenantStore; readonly anchor: AnchorStore },
  ctx: () => OpsContext,
): Promise<{ readonly entity: string; readonly pending: readonly string[] }> {
  await schemaDraft(t.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLANS] },
  });
  const ops = [
    { intent: "insert", valid_from: "2025-04-22", set: { x: "a", y: "a" } },
    { intent: "update", valid_from: "2025-09-04", set: { x: "b" } },
    { intent: "update", valid_from: "2025-01-04", set: { x: "c" } },
    { intent: "revoke", valid_from: "2025-01-13" },
  ];
  let at: { entity: string; ver: string } | undefined;
  for (const [i, op] of ops.entries()) {
    const r = await write(t.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `WORDS-${i}` }],
      idempotency_key: `leftover-${i}`,
      ops: [{ table: "plans", ...at, ...op }],
    } as never);
    const o = r.ops[0] as unknown as { target: { entity: string }; ver: string };
    at = { entity: at?.entity ?? o.target.entity, ver: o.ver };
  }
  const rows = await t.store.read(
    async (tx) => (await tx.query("SELECT * FROM base_sources WHERE field_id = 'existence'")).rows,
  );
  const ids: string[] = [];
  for (const i of [1, 2, 3]) {
    const source = await t.store.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%WORDS-${i}%`],
          )
        ).rows[0]?.source_id as string,
    );
    const { binding } = await previewDeletion(t.store, { sources: [source] });
    const r = await confirmDeletion(t.store, t.anchor, ctx(), { binding, handle: `dc_${i}` });
    ids.push(r.deletion.id);
  }
  const [id, ...pending] = ids as [string, ...string[]];
  await cancelDeletion(t.store, t.anchor, ctx() as never, {
    id,
    request: { content: JSON.stringify({ id, decision: "cancel" }) },
  });
  await t.store.write(async (tx) => {
    for (const r of rows) {
      const cols = Object.keys(r);
      await tx.query(
        `INSERT INTO base_sources (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(r) as SqlValue[],
      );
    }
  });
  return { entity: at?.entity as string, pending };
}
