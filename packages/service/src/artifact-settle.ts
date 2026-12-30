// The Artifact deletion register settled with application-layer storage when a tenant is opened,
// after the kernel opened it (the restore flow included) and before it serves
// (12-artifacts/04-lifecycle §2 «When a tenant is opened»). The anchor's restore count against the
// count up to which re-deletion has been done:
// - the same: reconciliation, the register corrected by what storage holds;
// - larger (a restore, or an import, in between): re-deletion by the register, the `insight`
//   baselines cleared and the shares deleted, the count raised last, so that a stop half way does it all again.

import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { APP_SCHEMA, type AppTx, withAppStorage } from "./app-storage.ts";
import type { ArtifactRegister, ArtifactRegisterState } from "./artifact-register.ts";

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

/** What a re-deletion noted in `app_meta`: the restore count it was for, how many it deleted. */
function parseNoted(value: string): { restoreCount: number; count: number } | undefined {
  try {
    const v = JSON.parse(value) as { restore_count?: unknown; count?: unknown };
    return typeof v.restore_count === "number" && typeof v.count === "number"
      ? { restoreCount: v.restore_count, count: v.count }
      : undefined;
  } catch {
    return undefined;
  }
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
        // A run stopped after this transaction committed and before the count was raised is done
        // again: what it deleted then is counted from what it noted, with the restore count it
        // was for, in the same transaction as its deletions.
        const noted = await a.query<{ value: string }>(
          `SELECT value FROM ${S}.app_meta WHERE key = 'redeletion'`,
        );
        const before = noted.rows[0] === undefined ? undefined : parseNoted(noted.rows[0].value);
        let redeleted = before?.restoreCount === o.restoreCount ? before.count : 0;
        for (const id of ids) if (await deleteArtifact(a, id)) redeleted++;
        await a.query(
          `INSERT INTO ${S}.app_meta (key, value) VALUES ('redeletion', $1)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [JSON.stringify({ restore_count: o.restoreCount, count: redeleted })],
        );
        // The backup's baselines were computed before these deletions (03-evaluation §5).
        await a.query(
          `UPDATE ${S}.artifact_revisions SET baselines = NULL WHERE baselines IS NOT NULL`,
        );
        // Every share made before is void: one withdrawn after the backup would come back with it
        // (06-sharing «7. Other changes»).
        await a.query(`DELETE FROM ${S}.artifact_shares`);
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
    // The entries are `deleted` now, each only while it is still the one read; the count raised
    // last: a stop before it does it all again.
    for (const e of state.entries)
      if (e.state === "intent") await register.correct(tenant, e, "deleted");
    await register.setRedeletedUpTo(tenant, o.restoreCount);
    return { kind: "redeleted", cameBack, redeleted };
  }
  return { kind: "reconciled", deletedAgain: await reconcileArtifacts(o, state) };
}

/**
 * Settles the `intent` entries of a tenant already open (12-artifacts/07-public-links §4), as
 * opening it does; false when a restore's re-deletion is still to be done. That, and an Artifact
 * there although its entry is `deleted`, are the opening's alone, which logs them.
 */
export async function reconcileArtifactRegister(o: {
  readonly store: TenantStore;
  readonly register: ArtifactRegister;
  readonly tenant: string;
  readonly restoreCount: number;
  readonly role: string;
}): Promise<boolean> {
  const state = await o.register.read(o.tenant);
  if (o.restoreCount > state.redeletedUpTo) return false;
  const entries = state.entries.filter((e) => e.state === "intent");
  if (entries.length > 0) await reconcileArtifacts(o, { ...state, entries });
  return true;
}

/** The Artifacts deleted again. */
async function reconcileArtifacts(
  o: {
    readonly store: TenantStore;
    readonly register: ArtifactRegister;
    readonly tenant: string;
    readonly role: string;
  },
  state: ArtifactRegisterState,
): Promise<string[]> {
  const { store, register, tenant, role } = o;
  // Reconciliation: each entry judged, and the register corrected, while the lock on its
  // Artifact's row is held, which a deletion in progress holds too. A correction applies only to
  // the entry read: a deletion retried since (another process's) wrote an entry of its own.
  return store.write((tx) =>
    withAppStorage(tx, role, async (a) => {
      const again: string[] = [];
      for (const entry of state.entries) {
        const r = await a.query(`SELECT 1 FROM ${S}.artifacts WHERE id = $1 FOR UPDATE`, [
          entry.artifact,
        ]);
        const present = r.rows.length > 0;
        if (entry.state === "intent")
          // Absent: its transaction committed. Present: it did not, and this deletion does not exist.
          await register.correct(tenant, entry, present ? undefined : "deleted");
        else if (present) {
          // `deleted` and present: the database was replaced by an earlier one unnoticed.
          await deleteArtifact(a, entry.artifact);
          again.push(entry.artifact);
        }
      }
      return again;
    }),
  );
}
