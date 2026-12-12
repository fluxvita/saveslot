// The Artifact deletion register settled with application-layer storage when a tenant is opened,
// after the kernel opened it (the restore flow included) and before it serves
// (12-artifacts/04-lifecycle §2 «When a tenant is opened»). The anchor's restore count against the
// count up to which re-deletion has been done:
// - the same: reconciliation, the register corrected by what storage holds;
// - larger (a restore, or an import, in between): re-deletion by the register, the `insight`
//   baselines cleared, the count raised last, so that a stop half way does it all again.

import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { APP_SCHEMA, type AppTx, withAppStorage } from "./app-storage.ts";
import type { ArtifactRegister, ArtifactRegisterEntry } from "./artifact-register.ts";

const S = APP_SCHEMA;

/** What settling did. */
export type SettledArtifacts =
  | {
      readonly kind: "reconciled";
      /** `deleted` in the register and found in storage: deleted again (the database replaced). */
      readonly deletedAgain: readonly string[];
    }
  | {
      readonly kind: "redeleted";
      /** The Artifacts that came back with the restore, by ID: the revision each is at, its title. */
      readonly cameBack: readonly {
        readonly id: string;
        readonly rev: number;
        readonly title?: string;
      }[];
      /** How many the register deleted again. */
      readonly redeleted: number;
    };

/** Deletes an Artifact, its revisions (by cascade) and its idempotency records; whether it was there. */
async function deleteArtifact(a: AppTx, id: string): Promise<boolean> {
  const r = await a.query<{ id: string }>(`DELETE FROM ${S}.artifacts WHERE id = $1 RETURNING id`, [
    id,
  ]);
  await a.query(`DELETE FROM ${S}.artifact_requests WHERE artifact_id = $1`, [id]);
  return r.rows.length > 0;
}

/** The title of a stored Spec, when it has one as a string. */
function titleOf(spec: string): string | undefined {
  try {
    const t = (JSON.parse(spec) as { title?: unknown }).title;
    return typeof t === "string" ? t : undefined;
  } catch {
    return undefined;
  }
}

export async function settleArtifactRegister(o: {
  readonly store: TenantStore;
  readonly register: ArtifactRegister;
  readonly tenant: string;
  /** The anchor's restore count now. */
  readonly restoreCount: number;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
}): Promise<SettledArtifacts> {
  const { store, register, tenant, role } = o;
  const state = await register.read(tenant);
  if (o.restoreCount > state.redeletedUpTo) {
    // Re-deletion: every entry, `intent` too (whether its transaction committed cannot be told
    // after a restore: the side of deleting more), then the baselines, in one transaction.
    const ids = state.entries.map((e) => e.artifact);
    const { redeleted, cameBack } = await store.write((tx) =>
      withAppStorage(tx, role, async (a) => {
        let redeleted = 0;
        for (const id of ids) if (await deleteArtifact(a, id)) redeleted++;
        // The backup's baselines were computed before these deletions (03-evaluation §5).
        await a.query(
          `UPDATE ${S}.artifact_revisions SET baselines = NULL WHERE baselines IS NOT NULL`,
        );
        const back = await a.query<{ id: string; rev: number; spec: string }>(
          `SELECT a.id, a.rev, r.spec FROM ${S}.artifacts a
             JOIN ${S}.artifact_revisions r ON r.artifact_id = a.id AND r.rev = a.rev
            ORDER BY a.id`,
        );
        return {
          redeleted,
          cameBack: back.rows.map((r) => {
            const title = titleOf(r.spec);
            return { id: r.id, rev: Number(r.rev), ...(title !== undefined ? { title } : {}) };
          }),
        };
      }),
    );
    // The entries are `deleted` now; the count raised last: a stop before it does it all again.
    for (const e of state.entries)
      if (e.state === "intent") await register.put(tenant, { ...e, state: "deleted" });
    await register.setRedeletedUpTo(tenant, o.restoreCount);
    return { kind: "redeleted", cameBack, redeleted };
  }
  // Reconciliation: each entry judged under the lock on its Artifact's row, which a deletion in
  // progress holds; the register corrected after the transaction.
  const plan = await store.write((tx) =>
    withAppStorage(tx, role, async (a) => {
      const out: { entry: ArtifactRegisterEntry; present: boolean }[] = [];
      for (const entry of state.entries) {
        const r = await a.query(`SELECT 1 FROM ${S}.artifacts WHERE id = $1 FOR UPDATE`, [
          entry.artifact,
        ]);
        const present = r.rows.length > 0;
        // `deleted` and present: the database was replaced by an earlier one unnoticed.
        if (entry.state === "deleted" && present) await deleteArtifact(a, entry.artifact);
        out.push({ entry, present });
      }
      return out;
    }),
  );
  const deletedAgain: string[] = [];
  for (const { entry, present } of plan) {
    if (entry.state === "intent" && !present)
      await register.put(tenant, { ...entry, state: "deleted" });
    else if (entry.state === "intent" && present) await register.remove(tenant, entry.artifact);
    else if (entry.state === "deleted" && present) deletedAgain.push(entry.artifact);
  }
  return { kind: "reconciled", deletedAgain };
}
