// The evaluation of a shared Artifact for the account it is shared with (12-artifacts/06-sharing
// «3. The share hash», «4. What the other account sees»): run as the user of the owner's tenant,
// compared with what the owner confirmed before any query runs, checked once more before anything
// is given, and given cut down to what was shared.
//
// The caller has found the owner's tenant by the control database's index, and gives the viewer ID
// of the row: a share of another viewer is no share of theirs.

import {
  type ArtifactSpec,
  resolveParams,
  sharedColumns,
  sharedView,
} from "@fluxvita/saveslot-artifact";
import type {
  QueryOutcome,
  SharedEvaluateResult,
  SharedEvaluation,
  SharedOutcome,
} from "@fluxvita/saveslot-contract";
import type { AnchorStore, OpsContext } from "@fluxvita/saveslot-kernel";
import { withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import type { CursorKeys } from "../cursor.ts";
import { ARTIFACT_BUDGET_MS, evaluateQueries } from "./evaluate.ts";
import { keyedHash, parseBaselines } from "./hashes.ts";
import { invalid, liveSlot, narrowed, settingOf, specOf, type TenantCall } from "./reads.ts";
import { sharedNow } from "./share-content.ts";
import { inForce, readShare } from "./share-storage.ts";
import { readArtifact } from "./storage.ts";

export interface SharedCall {
  /** The owner's tenant; of its anchor, in the control database, only a read is asked. */
  readonly tenant: Omit<TenantCall["tenant"], "anchor"> & {
    readonly anchor: Pick<AnchorStore, "read">;
  };
  /** The context of the owner's user principal; its `now` is the evaluation instant. */
  readonly ctx: OpsContext;
  readonly cursors: CursorKeys;
  readonly share: string;
  readonly viewer: string;
  /** The name the sharer gave themselves; none when they gave none. */
  readonly from?: string;
  readonly params?: unknown;
  readonly ifNoneMatch?: unknown;
  readonly clock?: () => number;
  readonly warn?: (event: string, fields: Readonly<Record<string, string>>) => void;
}

export const noShare = () => new ContractError("not_found", "no such share", { reason: "share" });

/** How many seconds later to try again: the schema kept changing, or the index was not read. */
export const BUSY_RETRY_AFTER = 1;

/** Where the evaluation stands: the share in force, its Artifact, the slot; or why there is none. */
async function lookUp(c: Pick<SharedCall, "tenant" | "share" | "viewer">) {
  const s = settingOf(c.tenant);
  const restores = (await c.tenant.anchor.read(c.tenant.tenant)).restoreCount;
  const found = await c.tenant.store.read(async (tx) => {
    const at = await withAppStorage(tx, s.role, async (a) => {
      const share = await readShare(a, c.share);
      const artifact = share === undefined ? undefined : await readArtifact(a, share.artifact);
      return share === undefined || artifact === undefined ? undefined : { share, artifact };
    });
    return at === undefined ? undefined : { ...at, slot: await liveSlot(tx, at.artifact.slot) };
  });
  // The one answer for all of these: which it was is not told.
  if (found === undefined || !inForce(found.share, restores) || found.share.viewer !== c.viewer)
    throw noShare();
  return found;
}

/** A query's outcome without what the other account is not given (§4). */
function given(q: QueryOutcome): SharedOutcome {
  if (q.status === "skipped") return { status: "skipped" };
  if (q.status !== "ok") return { status: "failed" };
  const m = q.marks_summary;
  return {
    status: "ok",
    columns: q.columns.map((c) => ({
      name: c.name,
      type: c.type,
      ...(c.unit !== undefined ? { unit: c.unit } : {}),
      ...(c.label !== undefined ? { label: c.label } : {}),
    })),
    rows: q.rows,
    ...(q.truncated !== undefined ? { truncated: true as const } : {}),
    ...(q.truncated_by !== undefined ? { truncated_by: q.truncated_by } : {}),
    // Only these two: the other marks appear when data is deleted elsewhere, and would tell it.
    ...((m?.disputed ?? 0) > 0 || (m?.awaiting ?? 0) > 0 ? { marked: true as const } : {}),
  };
}

/** When each insight given was written. */
function written(
  view: Pick<ArtifactSpec, "blocks">,
  baselines: unknown,
): SharedEvaluation["blocks_meta"] {
  const stored = parseBaselines(baselines);
  const meta = view.blocks.flatMap((b) => {
    const at = b.type === "insight" ? stored[b.id]?.written_at : undefined;
    return at === undefined ? [] : [[b.id, { written_at: at }] as const];
  });
  return meta.length > 0 ? Object.fromEntries(meta) : undefined;
}

/** One try; undefined when the slot or the share changed under it. */
async function attempt(c: SharedCall): Promise<SharedEvaluateResult | undefined> {
  const s = settingOf(c.tenant);
  // 1. One revision, for the comparison, the queries and the blocks given.
  const { share, artifact, slot } = await lookUp(c);
  const unavailable = { share: share.id, available: false } as const;
  if (slot === undefined) return unavailable;
  const { spec } = specOf(artifact.spec);
  const ctx = { ...c.ctx, visibility: narrowed(c.ctx, slot.slot) };
  /** Whether the slot is no longer as it was read: another version, or frozen since. */
  const moved = async () => {
    const now = await c.tenant.store.read((tx) => liveSlot(tx, slot.slot));
    return now?.sv !== slot.sv || now.lastFreeze !== slot.lastFreeze;
  };
  // 2. The share hash, before any query runs. A mismatch while the schema changed is not one.
  const shared = await sharedNow(c.tenant.store, ctx, spec);
  if (shared === undefined || shared.sv !== slot.sv || shared.hash !== share.hash)
    return (await moved()) ? undefined : unavailable;
  // Only now the parameters: refused while paused, they would tell that the declarations changed.
  const r = resolveParams(spec, c.params, { timezone: slot.timezone, at: c.ctx.now });
  if (!r.ok) throw invalid(r.refusal.param);
  // 3. The queries with a bound column; the others are not run.
  const columns = sharedColumns(spec);
  const evaluated = await evaluateQueries({
    store: c.tenant.store,
    ctx,
    spec: {
      ...spec,
      queries: Object.fromEntries(Object.entries(spec.queries).filter(([q]) => columns.has(q))),
    },
    params: r.params,
    origin: { artifact: artifact.id, rev: artifact.rev, share: share.id, viewer: share.viewer },
    budgetMs: ARTIFACT_BUDGET_MS[s.mode],
    columns,
    ...(c.clock !== undefined ? { clock: c.clock } : {}),
    onDatabaseError: (e) =>
      c.warn?.("sql_database_error", {
        code: String((e as { code?: unknown } | null)?.code ?? ""),
      }),
  });
  // 4. Each query bound its names on its own: a switch between two may have given one name to
  // another field. And the share may have ended, or be confirmed anew, meanwhile.
  const again = await lookUp(c);
  if (
    again.slot?.sv !== slot.sv ||
    again.slot.lastFreeze !== slot.lastFreeze ||
    again.share.hash !== share.hash
  )
    return undefined;
  const view = sharedView(spec);
  const meta = written(view, artifact.baselines);
  const out = {
    share: share.id,
    ...(c.from !== undefined ? { from: c.from } : {}),
    view: view as Record<string, unknown>,
    params: r.params as SharedEvaluation["params"],
    timezone: slot.timezone,
    queries: Object.fromEntries(
      Object.entries(evaluated.queries).map(([name, q]) => [name, given(q)]),
    ),
    ...(meta !== undefined ? { blocks_meta: meta } : {}),
  };
  // A key of its own for each share: two accounts cannot tell from it that they are given the same.
  const etag = keyedHash(c.cursors.derive(`artifact.share_etag.${share.id}`), out);
  return c.ifNoneMatch === etag ? { not_modified: true, etag } : { ...out, at: c.ctx.now, etag };
}

/**
 * How the share stands, for the viewer's list (06-sharing «6. Where it is stored»): its title when
 * it can be seen now, without running a query. `not_found` as an evaluation is.
 */
export async function sharedTitle(
  c: Pick<SharedCall, "tenant" | "ctx" | "share" | "viewer">,
): Promise<{ readonly confirmedAt: string; readonly title?: string }> {
  const { share, artifact, slot } = await lookUp(c);
  const known = { confirmedAt: share.confirmedAt };
  if (slot === undefined) return known;
  const { spec } = specOf(artifact.spec);
  const ctx = { ...c.ctx, visibility: narrowed(c.ctx, slot.slot) };
  const shared = await sharedNow(c.tenant.store, ctx, spec);
  return shared?.hash === share.hash ? { ...known, title: spec.title } : known;
}

/** `shared.evaluate`, in the owner's tenant. */
export async function sharedEvaluate(c: SharedCall): Promise<SharedEvaluateResult> {
  if (c.ifNoneMatch !== undefined && typeof c.ifNoneMatch !== "string")
    throw invalid("if_none_match");
  for (let tries = 0; tries < 2; tries++) {
    const r = await attempt(c);
    if (r !== undefined) return r;
  }
  throw new ContractError("unavailable", "the tenant is busy; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });
}
