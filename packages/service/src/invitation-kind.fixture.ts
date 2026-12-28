// A kind of access for the tests of invitations: a row in the control database and a result in the
// tenant, both of which it takes to have the access.

import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { ContractError } from "./contract-error.ts";
import type { AccessKind, Invitation } from "./invitations.ts";

/** What a test decides, read each time it is needed. */
export interface TestKindOptions {
  /** In the kind's write, before and after the result is written. */
  readonly before: () => Promise<void>;
  readonly after: () => Promise<void>;
  /** In each read of the tenant that step 1 makes. */
  readonly reading: () => Promise<void>;
  /** What is given is as it was, or has changed. */
  readonly version: number;
  readonly there: boolean;
  /** How often the tenant was restored, which the row of this kind records. */
  readonly restores: number;
}

export async function createTestKindTables(db: TenantStore, store: TenantStore): Promise<void> {
  await db.write((tx) =>
    tx.exec(
      "CREATE TABLE test_access (result text, tenant text, what text, person text, restores int)",
    ),
  );
  await store.write((tx) =>
    tx.exec("CREATE TABLE test_result (id text PRIMARY KEY, person text, ended boolean)"),
  );
}

export async function endResult(store: TenantStore, result: string): Promise<"ended" | "absent"> {
  const r = await store.write((tx) =>
    tx.query("UPDATE test_result SET ended = true WHERE id = $1 RETURNING id", [result]),
  );
  return r.rows.length > 0 ? "ended" : "absent";
}

let made = 0;
const what = (i: Invitation) => i.given["artifact"] as string;
export const testKind = (o: TestKindOptions): AccessKind => ({
  kind: "artifact",
  newResultId: () => `r${++made}`,
  control: {
    has: async (tx, i) =>
      (await tx.query("SELECT 1 FROM test_access WHERE result = $1", [i.resultId ?? null])).rows
        .length > 0,
    other: async (tx, i, user) =>
      (
        await tx.query<{ result: string }>(
          "SELECT result FROM test_access WHERE tenant = $1 AND what = $2 AND person = $3 AND result IS DISTINCT FROM $4",
          [i.tenant, what(i), user, i.resultId ?? null],
        )
      ).rows[0]?.result,
    put: async (tx, i, user, result) => {
      await tx.query("DELETE FROM test_access WHERE tenant = $1 AND what = $2 AND person = $3", [
        i.tenant,
        what(i),
        user,
      ]);
      await tx.query("INSERT INTO test_access VALUES ($1, $2, $3, $4, $5)", [
        result,
        i.tenant,
        what(i),
        user,
        o.restores,
      ]);
    },
    remove: async (tx, i) => {
      await tx.query("DELETE FROM test_access WHERE result = $1", [i.resultId ?? null]);
    },
  },
  tenant: {
    covers: async (_, i) => [what(i), o.version],
    state: async (tx, _, result) => {
      await o.reading();
      const r = await tx.query<{ ended: boolean }>("SELECT ended FROM test_result WHERE id = $1", [
        result,
      ]);
      return r.rows[0] === undefined ? "absent" : r.rows[0].ended ? "ended" : "valid";
    },
    check: async () => {
      await o.reading();
      if (!o.there) throw new ContractError("not_found", "gone", { reason: "artifact" });
    },
    write: async (t, i, w) => {
      await o.before();
      if (JSON.stringify(w.covers) !== JSON.stringify([what(i), o.version])) {
        throw new ContractError("confirmation_mismatch", "changed", { reason: "changed" });
      }
      await t.store.write((tx) =>
        tx.query("INSERT INTO test_result VALUES ($1, $2, false) ON CONFLICT (id) DO NOTHING", [
          w.resultId,
          w.user,
        ]),
      );
      await o.after();
    },
    end: (t, _, result) => endResult(t.store, result),
  },
});
