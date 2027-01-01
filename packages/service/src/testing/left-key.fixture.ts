// What a deletion of an earlier version left (03-deletion «Clearing what earlier versions left»), in
// a tenant written by `writeSlotWithDerived`: the key of a derived group with no row any more, which
// the deletion did not list: the plan of the rows alone, without what this version adds of the derived
// tables.

import {
  appendDeletion,
  appendTombstone,
  createOpsContext,
  planDeletionOf,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** Leaves one block; its address, as `#<seq> key`. */
export async function leaveKey(store: TenantStore, tenant: string, user: string): Promise<string> {
  const now = () => new Date().toISOString();
  const ctx = () =>
    createOpsContext({
      tenant,
      actor: user,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: now(),
      confirmation: null,
    });
  await write(store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "we said bea" }],
    idempotency_key: "k-2",
    ops: [{ table: "budget", intent: "insert", set: { owner: "secretbea" } }],
  } as never);
  const sources = (
    await store.read((tx) =>
      tx.query<Any>(
        "SELECT s.source_id AS id, s.seq, e.slot FROM sources s JOIN log_events e ON e.seq = s.seq ORDER BY s.seq",
      ),
    )
  ).rows as Any[];
  return store.write(async (tx) => {
    const plan = await planDeletionOf(tx, {
      slot: sources[1].slot,
      sources: [Number(sources[1].seq)] as never,
    });
    const id = `pi_${"9".repeat(16)}`;
    await appendDeletion(tx, plan, {
      id,
      dueAt: now(),
      actor: user as never,
      now: now() as never,
      newId: () => id,
    });
    await appendTombstone(tx, {
      id,
      now: now(),
      why: { reason: "expiry", trigger: "deletion_expiry" },
    });
    const left = await tx.query<{ seq: unknown }>(
      "SELECT seq FROM log_content WHERE path = 'key' AND body LIKE '%secretbea%'",
    );
    if (left.rows.length !== 1) throw new Error(`${left.rows.length} keys left`);
    return `#${Number(left.rows[0]?.seq)} key`;
  });
}
