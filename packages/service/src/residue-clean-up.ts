// The residue clean-up as the host runs it (02-architecture §7 «Physical erasure on time», «How residue is cleaned up»):
// the kernel's internal operation `purgeResidue` (`runResidueCleanUp`), and, when it was not done,
// the service log's `residue_cleanup_not_done` (§9 «The service log»), naming why and, for a wait that ran
// out, what held it, for the operator to find. Not done is no failure: the tenant serves, and the
// clean-up is tried again (`nextAt`), and at the next open.
//
// The physical deletion on expiry calls this after it commits, not waiting for it; an open calls it
// for the tombstones left from before. `residueStatus` (kernel) gives the last outcome not done, for
// `saveslot status` and `saveslot doctor`.

import {
  type OpsContext,
  type PurgeHolder,
  type PurgeResidueResult,
  type ResidueNotDone,
  residueStatus,
  runResidueCleanUp,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";

/** In whole megabytes, rounded up. */
const mb = (bytes: number): string => String(Math.ceil(bytes / (1024 * 1024)));

/**
 * The free space rewriting `bytes` of tables, with their indexes and TOAST, may take beside what the
 * instance writes anyway: at most the new files' size, and twice it of write-ahead log
 * (02-architecture §7 «How residue is cleaned up»).
 */
export const rewriteRoom = (bytes: number): number => 3 * bytes;

/** One holder as a log field's part: what it is and where, as far as the server showed it. */
const holderText = (h: PurgeHolder): string =>
  [
    h.kind,
    h.database !== undefined ? `database=${h.database}` : "database=(none)",
    h.pid !== undefined ? `pid=${h.pid}` : undefined,
    h.name !== undefined ? `name=${h.name}` : undefined,
    h.since !== undefined ? `since=${h.since}` : undefined,
  ]
    .filter((x): x is string => x !== undefined)
    .join(" ");

/**
 * Runs the clean-up of `tenant`'s store and logs it when it was not done. A statement that fails
 * throws, as the kernel's does; `signal` aborted (going down): the statement running finishes and
 * nothing is logged.
 */
export async function cleanUpResidue(o: {
  readonly store: TenantStore;
  readonly ctx: OpsContext;
  readonly tenant: string;
  readonly warn: (event: string, fields: Readonly<Record<string, string>>) => void;
  readonly signal?: AbortSignal;
  /** The tenant's last clean-up not done in this process, if it was (`runResidueCleanUp`). */
  readonly before?: ResidueNotDone;
}): Promise<PurgeResidueResult> {
  // An outcome kept, not a run of now, is answered again as it was: logged the first time only, not at
  // every call until its time comes or the store is opened again.
  const known = residueStatus(o.store) ?? o.before;
  const r = await runResidueCleanUp(o.store, o.ctx, {
    ...(o.signal !== undefined ? { signal: o.signal } : {}),
    ...(o.before !== undefined ? { before: o.before } : {}),
  });
  if (r.outcome === "not_done" && r.at !== known?.at) {
    o.warn("residue_cleanup_not_done", {
      tenant: o.tenant,
      why: r.why,
      from: String(r.fromSeq),
      ...(r.nextAt !== null ? { next_at: r.nextAt } : {}),
      ...(r.holders !== undefined ? { holders: r.holders.map(holderText).join("; ") } : {}),
      ...(r.view !== undefined ? { view: r.view } : {}),
      ...(r.sqlState !== undefined ? { sql_state: r.sqlState } : {}),
      ...(r.step !== undefined ? { step: r.step } : {}),
      ...(r.bytes !== undefined ? { rewrite_mb: mb(r.bytes) } : {}),
      ...(r.limitBytes !== undefined ? { limit_mb: mb(r.limitBytes) } : {}),
      ...(r.bytes !== undefined ? { free_mb: mb(rewriteRoom(r.bytes)) } : {}),
      ...(r.missing !== undefined ? { missing: r.missing.join(",") } : {}),
      ...(r.left !== undefined ? { left: r.left.join(",") } : {}),
    });
  }
  return r;
}
