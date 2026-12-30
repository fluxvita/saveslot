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
  ArtifactSharePreviewResult,
  QueryOutcome,
  SharedEvaluateResult,
  SharedEvaluation,
  SharedOutcome,
} from "@fluxvita/saveslot-contract";
import type { AnchorStore, OpsContext, slotState } from "@fluxvita/saveslot-kernel";
import { withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import type { CursorKeys } from "../cursor.ts";
import { ARTIFACT_BUDGET_MS, cutToSize, evaluateQueries } from "./evaluate.ts";
import { keyedHash, parseBaselines } from "./hashes.ts";
import { invalid, liveSlot, narrowed, seen, settingOf, specOf, type TenantCall } from "./reads.ts";
import { sharedNow } from "./share-content.ts";
import { BUSY_RETRY_AFTER, noShare, shareable } from "./share-owner.ts";
import { inForce, PUBLIC_VIEWER, publicInForce, readShare } from "./share-storage.ts";
import { readArtifact } from "./storage.ts";

type SlotState = NonNullable<Awaited<ReturnType<typeof slotState>>>;

export interface SharedCall {
  /** The owner's tenant; of its anchor, in the control database, only a read is asked. */
  readonly tenant: Omit<TenantCall["tenant"], "anchor"> & {
    readonly anchor: Pick<AnchorStore, "read">;
  };
  /** The context of the owner's user principal; its `now` is the evaluation instant. */
  readonly ctx: OpsContext;
  readonly cursors: CursorKeys;
  readonly share: string;
  /** Of a public share `PUBLIC_VIEWER`: no account of its own (07-public-links §6). */
  readonly viewer: string;
  /** The sharer as this person sees them, masked; none when there is no address. */
  readonly from?: string;
  readonly params?: unknown;
  readonly ifNoneMatch?: unknown;
  /** The response size, when it is less than an evaluation's own. */
  readonly maxBytes?: number;
  readonly clock?: () => number;
  readonly warn?: (event: string, fields: Readonly<Record<string, string>>) => void;
}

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
  const stands = c.viewer === PUBLIC_VIEWER ? publicInForce : inForce;
  if (found === undefined || !stands(found.share, restores) || found.share.viewer !== c.viewer)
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

type Found = Awaited<ReturnType<typeof lookUp>>;
type Asked = Pick<SharedCall, "tenant" | "from" | "params" | "maxBytes" | "clock" | "warn">;

/** Whether the slot is no longer as it was read: another version, or frozen since. */
const slotMoved = (was: SlotState, now: SlotState | undefined) =>
  now?.sv !== was.sv || now.lastFreeze !== was.lastFreeze;

/**
 * What of an Artifact the other person is given, its queries run. Whether it is theirs to see is
 * the caller's to have checked, and to check again before anything of this is handed over.
 */
async function givenOf(
  c: Asked & { readonly ctx: OpsContext },
  o: Pick<Found, "artifact"> & {
    readonly spec: ArtifactSpec;
    readonly slot: SlotState;
    readonly share?: Found["share"];
  },
) {
  const { artifact, spec, slot, share } = o;
  // Only now the parameters: refused while paused, they would tell that the declarations changed.
  const r = resolveParams(spec, c.params, { timezone: slot.timezone, at: c.ctx.now });
  if (!r.ok) throw invalid(r.refusal.param);
  // The queries with a bound column; the others are not run.
  const columns = sharedColumns(spec);
  const evaluated = await evaluateQueries({
    store: c.tenant.store,
    ctx: c.ctx,
    spec: {
      ...spec,
      queries: Object.fromEntries(Object.entries(spec.queries).filter(([q]) => columns.has(q))),
    },
    params: r.params,
    origin: {
      artifact: artifact.id,
      rev: artifact.rev,
      ...(share === undefined
        ? {}
        : {
            share: share.id,
            ...(share.viewer !== PUBLIC_VIEWER ? { viewer: share.viewer } : {}),
          }),
    },
    budgetMs: ARTIFACT_BUDGET_MS[settingOf(c.tenant).mode],
    columns,
    ...(c.clock !== undefined ? { clock: c.clock } : {}),
    onDatabaseError: (e) =>
      c.warn?.("sql_database_error", {
        code: String((e as { code?: unknown } | null)?.code ?? ""),
      }),
  });
  const view = sharedView(spec);
  const meta = written(view, artifact.baselines);
  return {
    ...(c.from !== undefined ? { from: c.from } : {}),
    view: view as Record<string, unknown>,
    params: r.params as SharedEvaluation["params"],
    timezone: slot.timezone,
    queries: Object.fromEntries(
      Object.entries(cutToSize(evaluated.queries, c.maxBytes)).map(([name, q]) => [name, given(q)]),
    ),
    ...(meta !== undefined ? { blocks_meta: meta } : {}),
  };
}

/** One try; undefined when the slot or the share changed under it. */
async function attempt(c: SharedCall): Promise<SharedEvaluateResult | undefined> {
  // 1. One revision, for the comparison, the queries and the blocks given.
  const { share, artifact, slot } = await lookUp(c);
  const unavailable = { share: share.id, available: false } as const;
  if (slot === undefined) return unavailable;
  const { spec } = specOf(artifact.spec);
  const ctx = { ...c.ctx, visibility: narrowed(c.ctx, slot.slot) };
  // 2. The share hash, before any query runs. A mismatch while the schema changed is not one.
  const shared = await sharedNow(c.tenant.store, ctx, spec);
  if (shared === undefined || shared.sv !== slot.sv || shared.hash !== share.hash) {
    const now = await c.tenant.store.read((tx) => liveSlot(tx, slot.slot));
    return slotMoved(slot, now) ? undefined : unavailable;
  }
  // 3. The queries.
  const out = {
    share: share.id,
    ...(await givenOf({ ...c, ctx }, { artifact, spec, slot, share })),
  };
  // 4. Each query bound its names on its own: a switch between two may have given one name to
  // another field. And the share may have ended, or be confirmed anew, meanwhile.
  const again = await lookUp(c);
  if (slotMoved(slot, again.slot) || again.share.hash !== share.hash) return undefined;
  // A key of its own for each share: two accounts cannot tell from it that they are given the same.
  const etag = keyedHash(c.cursors.derive(`artifact.share_etag.${share.id}`), out);
  return c.ifNoneMatch === etag ? { not_modified: true, etag } : { ...out, at: c.ctx.now, etag };
}

/** Tried again once when the slot or the share changed under it. */
async function settled<T>(once: () => Promise<T | undefined>): Promise<T> {
  for (let tries = 0; tries < 2; tries++) {
    const r = await once();
    if (r !== undefined) return r;
  }
  throw new ContractError("unavailable", "the tenant is busy; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });
}

/**
 * `artifact.share_preview`, in the owner's tenant (§5): what an account it is shared with is given,
 * by the same code, without a share. Refused when it cannot be shared now.
 */
export const sharePreview = (
  c: Asked & TenantCall & { readonly artifact: string },
): Promise<ArtifactSharePreviewResult> =>
  settled(async () => {
    const s = settingOf(c.tenant);
    const found = await seen(c, s, c.artifact);
    const shared = await shareable(c, found);
    const { artifact, slot } = found;
    if (slot === undefined || shared.sv !== slot.sv) return undefined;
    const ctx = { ...c.ctx, visibility: narrowed(c.ctx, slot.slot) };
    const { spec } = specOf(artifact.spec);
    const out = await givenOf({ ...c, ctx }, { artifact, spec, slot });
    const now = await c.tenant.store.read((tx) => liveSlot(tx, slot.slot));
    return slotMoved(slot, now) ? undefined : { ...out, at: c.ctx.now };
  });

/**
 * How the share stands, for the viewer's list (06-sharing «6. Where it is stored»): its title when
 * it can be seen now, without running a query. `not_found` as an evaluation is.
 */
export async function sharedTitle(
  c: Pick<SharedCall, "tenant" | "ctx" | "share" | "viewer">,
): Promise<string | undefined> {
  const { share, artifact, slot } = await lookUp(c);
  if (slot === undefined) return undefined;
  const { spec } = specOf(artifact.spec);
  const ctx = { ...c.ctx, visibility: narrowed(c.ctx, slot.slot) };
  const shared = await sharedNow(c.tenant.store, ctx, spec);
  return shared?.hash === share.hash ? spec.title : undefined;
}

/** `shared.evaluate`, in the owner's tenant. */
export async function sharedEvaluate(c: SharedCall): Promise<SharedEvaluateResult> {
  if (c.ifNoneMatch !== undefined && typeof c.ifNoneMatch !== "string")
    throw invalid("if_none_match");
  return settled(() => attempt(c));
}
