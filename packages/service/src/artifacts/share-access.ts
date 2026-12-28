// The kind `artifact` of access given to another account (02-architecture §9 «Inviting and
// confirming», 12-artifacts/06-sharing §1): its row in the control database is the index's
// (../artifact-share-index.ts), its result is the share in the owner's tenant (./share-owner.ts).
// Both have to be there for the other account to see anything.

import {
  createOpsContext,
  type ReadTx,
  randomCrockford,
  restorePoint,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { AppStorageUnavailable, withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import type { UserId } from "../control-plane.ts";
import { type AccessKind, CLOCK, type Invitation } from "../invitations.ts";
import type { ControlDb } from "../server-control-plane.ts";
import type { OpenTenant } from "../tenant-pool.ts";
import { CheckIntervals } from "./interval.ts";
import type { TenantCall } from "./reads.ts";
import { noShare } from "./share-evaluate.ts";
import { shareableNow, withdrawShare, writeShare } from "./share-owner.ts";
import { inForce, readShare } from "./share-storage.ts";

export interface ArtifactAccessDeps {
  readonly db: Pick<ControlDb, "read">;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
}

/** How many restores the tenant `tenant` has had, as the control database counts them. */
const restoresOf = (tenant: string) =>
  `COALESCE((SELECT restore_count FROM anchors WHERE tenant = ${tenant}), 0)`;

const artifactOf = (i: Invitation): string => i.given["artifact"] as string;

/** What an acceptance covers of an Artifact that can be shared; null of one that cannot. */
interface Covers {
  readonly artifact: string;
  readonly hash: string;
}
const coversOf = (v: unknown): Covers | undefined =>
  v !== null && typeof v === "object" ? (v as Covers) : undefined;

/** The refusals that say the Artifact is not there or cannot be shared as it is now (§2). */
const notShareable = (e: unknown): boolean =>
  e instanceof ContractError &&
  ((e.code === "not_found" && e.detail["reason"] === "artifact") ||
    (e.code === "invalid_argument" &&
      (e.detail["reason"] === "share_unavailable" || e.detail["reason"] === "share_linked_table")));

export function artifactAccess(d: ArtifactAccessDeps): AccessKind {
  /** A call of the tenant's own user, whoever sent the invitation: a share is run as them. */
  const call = (
    t: Pick<OpenTenant, "tenant" | "owner" | "app">,
    store: TenantStore,
    anchor: OpenTenant["anchor"],
  ): TenantCall => ({
    tenant: {
      tenant: t.tenant,
      store,
      anchor,
      artifacts: {
        mode: "server",
        role: d.role,
        intervals: new CheckIntervals(),
        ...(t.app instanceof AppStorageUnavailable ? { unavailable: t.app.reason } : {}),
      },
    },
    ctx: createOpsContext({
      tenant: t.tenant,
      actor: t.owner,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 0,
      idempotency_key_window: 0,
      now: new Date().toISOString(),
      confirmation: null,
    }),
    principal: "user",
  });
  const own = (t: OpenTenant): TenantCall => call(t, t.store, t.anchor);
  /**
   * The same inside a read of the tenant already begun: every read is of that transaction. What is
   * asked this way may not touch the anchor, which is in the control database.
   */
  const within = (tx: ReadTx, i: Invitation): TenantCall =>
    call(
      { tenant: i.tenant, owner: i.sentBy as UserId },
      { read: (fn: (tx: ReadTx) => Promise<unknown>) => fn(tx) } as unknown as TenantStore,
      undefined as unknown as OpenTenant["anchor"],
    );

  const rowOf = async (share: string): Promise<{ viewer: string } | undefined> =>
    (
      await d.db.read((tx) =>
        tx.query<{ viewer: string }>("SELECT viewer FROM artifact_share_index WHERE share = $1", [
          share,
        ]),
      )
    ).rows[0];

  return {
    kind: "artifact",
    newResultId: () => `sh_${randomCrockford(16)}`,
    control: {
      has: async (tx, i) =>
        i.resultId !== undefined &&
        (
          await tx.query("SELECT 1 FROM artifact_share_index WHERE share = $1 AND tenant = $2", [
            i.resultId,
            i.tenant,
          ])
        ).rows.length > 0,
      // One from before a restore of the tenant gives nothing and must not stop the account from
      // accepting again: whoever accepts is told by this row alone.
      other: async (tx, i, user) =>
        (
          await tx.query<{ share: string }>(
            `SELECT share FROM artifact_share_index
               WHERE tenant = $1 AND artifact = $2 AND user_id = $3 AND share IS DISTINCT FROM $4
                 AND restore_count = ${restoresOf("$1")}`,
            [i.tenant, artifactOf(i), user, i.resultId ?? null],
          )
        ).rows[0]?.share,
      put: async (tx, i, user, share) => {
        if (i.accountName === undefined) throw new Error("an accepted invitation has no name");
        // One viewer ID for all this account is shown of the tenant; the (tenant, user) lock is held.
        const had = await tx.query<{ viewer: string }>(
          "SELECT viewer FROM artifact_share_index WHERE tenant = $1 AND user_id = $2 LIMIT 1",
          [i.tenant, user],
        );
        const viewer = had.rows[0]?.viewer ?? `vw_${randomCrockford(16)}`;
        await tx.query(
          "DELETE FROM artifact_share_index WHERE tenant = $1 AND artifact = $2 AND user_id = $3",
          [i.tenant, artifactOf(i), user],
        );
        await tx.query(
          `INSERT INTO artifact_share_index
             (share, user_id, account_name, tenant, artifact, viewer, restore_count, created_at)
             VALUES ($1, $2, $3, $4, $5, $6,
               ${restoresOf("$4")}, ${CLOCK})`,
          [share, user, i.accountName, i.tenant, artifactOf(i), viewer],
        );
      },
      remove: async (tx, i) => {
        if (i.resultId === undefined) return;
        await tx.query("DELETE FROM artifact_share_index WHERE share = $1 AND tenant = $2", [
          i.resultId,
          i.tenant,
        ]);
      },
    },
    tenant: {
      covers: async (t, i): Promise<Covers | null> => {
        const artifact = artifactOf(i);
        try {
          return { artifact, hash: (await shareableNow(own(t), artifact)).hash };
        } catch (e) {
          if (notShareable(e)) return null;
          throw e;
        }
      },
      state: async (tx, _, share) => {
        const found = await withAppStorage(tx, d.role, (a) => readShare(a, share));
        if (found === undefined) return "absent";
        return inForce(found, (await restorePoint(tx)).restoreCount) ? "valid" : "ended";
      },
      check: async (tx, i) => {
        await shareableNow(within(tx, i), artifactOf(i), { room: true });
      },
      write: async (t, i, o) => {
        // The row step 1 wrote; gone when the invitation was withdrawn since.
        const row = await rowOf(o.resultId);
        if (row === undefined) throw noShare();
        await writeShare(own(t), {
          artifact: artifactOf(i),
          share: o.resultId,
          viewer: row.viewer,
          hash: coversOf(o.covers)?.hash ?? "",
          indexed: async (share) => (await rowOf(share)) !== undefined,
        });
      },
      end: (t, _, share) => withdrawShare(own(t), share),
    },
  };
}
