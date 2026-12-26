// A slot whose policy leaves another writer's undo to the user in person, for the tests of the
// confirmation page (05-surfaces «Confirmation page for the user in person»): the slot `ledger`
// with one timeless table `rows` (`b` required, `c`), its policy then set to
// `undo_revoke_others: user_confirms` by the head event a user session's `policy.set` writes
// (09 §5.4, v = 3), appended directly. Fictional names.

import {
  appendOperation,
  applyEvents,
  createOpsContext,
  eventsOf,
  flushReads,
  policyGet,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { COMPILED_V1, createSlotEvents, POLICY_V1, SLOT } from "@fluxvita/saveslot-kernel/testing";

/** For the server's tests, which do not import the kernel's testing entry themselves. */
export { registerActors } from "@fluxvita/saveslot-kernel/testing";

const COMPILED = {
  ...COMPILED_V1,
  tables: [
    {
      id: "t1",
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "none" },
      physical: { table: "t_t1_v1" },
      fields: [
        { id: "f2", name: "b", type: "text", required: true, description: "b" },
        { id: "f3", name: "c", type: "text", description: "c" },
      ],
    },
  ],
};
const CHANGES = [
  { target: { slot: true }, change: "create_slot" },
  { target: { table: "t1" }, change: "add_table" },
].map((c) => ({
  ...c,
  class: "create",
  compatible_with_old_writes: true,
  destructive: false,
  auto: true,
}));

/** Makes the slot `ledger`, by `user` at `now`. */
export async function rowsSlot(store: TenantStore, user: string, now: string): Promise<void> {
  await store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: user as never,
      now: now as never,
      events: createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }),
    });
    await applyEvents(tx, eventsOf(op));
  });
}

/** Sets the slot's `undo_revoke_others` to `user_confirms`, once; by `user` at `now`. */
export async function userConfirms(
  store: TenantStore,
  tenant: string,
  user: string,
  now: string,
): Promise<void> {
  const ctx = createOpsContext({
    tenant: tenant as never,
    actor: user as never,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now: now as never,
    confirmation: null,
  });
  const current = await policyGet(store, ctx, { slot: "ledger" });
  if ((current as { undo_revoke_others?: string }).undo_revoke_others === "user_confirms") return;
  await store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: user as never,
      now: now as never,
      events: [
        {
          type: "slot.policy_set",
          v: 3,
          slot: SLOT,
          blocks: {
            ctx: { now, ruleset_version: 1 },
            policy: {
              ...POLICY_V1,
              policy_version: current.policy_version + 1,
              undo_revoke_others: "user_confirms",
            } as never,
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
  });
}

/** How many reads `actor` has recorded in the tenant, its buffered ones written first. */
export async function readsRecorded(
  store: TenantStore,
  tenant: string,
  actor: string,
  now: string,
): Promise<number> {
  await flushReads(
    store,
    createOpsContext({
      tenant: tenant as never,
      actor: "system" as never,
      trigger: "flushReads",
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 0,
      idempotency_key_window: 0,
      now: now as never,
      confirmation: null,
    }),
  );
  const r = await store.read((tx) =>
    tx.query<{ n: number }>("SELECT count(*)::int AS n FROM read_log WHERE actor = $1", [actor]),
  );
  return Number(r.rows[0]?.n);
}
