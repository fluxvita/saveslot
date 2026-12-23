import type {
  CompiledSchema,
  DraftId,
  JsonValue,
  SchemaChangeRecord,
  SlotId,
  TenantId,
} from "@fluxvita/saveslot-contract-core";
import { canonicalize } from "@fluxvita/saveslot-contract-core";
import { ApplyError, applyEvents, eventsOf, fold, internalDetailOf } from "../apply/index.ts";
import { type LinkedProviders, NO_LINKED_PROVIDERS } from "../linked/index.ts";
import {
  appendOperation,
  type EffectSlot,
  type NewEvent,
  noteEffect,
  restoresAt,
  restoresOf,
} from "../log/index.ts";
import { visibleSlots, wholeSlot } from "../read/index.ts";
import { evaluationRefusal, loadRsql, RULESET_VERSION } from "../rules/index.ts";
import {
  changesByName,
  compiledWarnings,
  compileNewSlot,
  DEFAULT_SLOT_POLICY,
  filledDocument,
} from "../schema/index.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { todayIn } from "../write/index.ts";
import { compiledEventV } from "./compiled-version.ts";
import type { OpsContext, Visibility } from "./context.ts";
import { pendingNameFor } from "./pending-names.ts";
import { draftChangeInTx, replayChange, type SchemaChangeReceipt } from "./schema-change.ts";
import {
  invalid,
  isObject,
  newDraftId,
  numbering,
  own,
  PARAM_KEYS,
  type SchemaChange,
  SchemaDraftError,
  sha256,
  tag,
  unusedSlotId,
} from "./schema-common.ts";
import { refuseTooLargeDocument } from "./schema-document-budget.ts";
import { resolveDraftLinks } from "./schema-linked.ts";

export type { SchemaChangeReceipt } from "./schema-change.ts";
export { type SchemaChange, SchemaDraftError } from "./schema-common.ts";

export interface SchemaDraftReceipt {
  readonly draft: DraftId;
  readonly slot: string;
  readonly slot_id: SlotId;
  readonly target_sv: 1;
  /** The document with IDs and inferences filled in (04-contract-types §5.3 `SchemaDocument`). */
  readonly document: Readonly<Record<string, unknown>>;
  readonly changes: readonly SchemaChange[];
  readonly impact: {
    readonly rows_affected: 0;
    readonly derived_changed: readonly never[];
    readonly consumers: readonly never[];
  };
  readonly outcome: "applied";
  readonly sv: 1;
  readonly replayed?: true;
  /** 04-contract-types §7 `Warning`: the code and the table it is about. */
  readonly warnings?: readonly ReturnType<typeof compiledWarnings>[number][];
}

/**
 * Whether the caller may create a slot: only one whose slot range is all slots (04-contract §10
 * `schema_draft`, «Creating a new slot»). The point where the service layer's scopes plug in later.
 */
export function mayCreateSlot(visibility: Visibility): boolean {
  return visibility.kind === "all";
}

/** The receipt of a slot's creation, from what was logged (the same for a write and a replay). */
function receiptOf(
  draft: DraftId,
  document: JsonValue,
  compiled: CompiledSchema,
  changes: readonly SchemaChangeRecord[],
  replayed: boolean,
): SchemaDraftReceipt {
  const warnings = compiledWarnings(compiled);
  return {
    draft,
    slot: compiled.name,
    slot_id: compiled.slot,
    target_sv: 1,
    document: filledDocument(document, compiled),
    // Names for IDs (09 §5.5: the event's `changes` hold IDs).
    changes: changesByName(changes, compiled, compiled),
    impact: { rows_affected: 0, derived_changed: [], consumers: [] },
    outcome: "applied",
    sv: 1,
    ...(replayed ? { replayed: true as const } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/** The receipt of an earlier creation, read back from its operation's events. */
async function replay(tx: ReadTx, op: number): Promise<SchemaDraftReceipt> {
  const r = await tx.query<{ type: string; path: string; body: string | null }>(
    `SELECT e.type, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.op = $1 AND e.type IN ('schema.draft_submitted', 'schema.compiled')`,
    [op],
  );
  const block = (type: string, path: string) => {
    const x = r.rows.find((y) => y.type === type && y.path === path);
    return x?.body == null ? undefined : (JSON.parse(x.body) as JsonValue);
  };
  const target = block("schema.draft_submitted", "target") as { draft_id: DraftId } | undefined;
  const document = block("schema.draft_submitted", "draft");
  const compiled = block("schema.compiled", "compiled") as unknown as CompiledSchema | undefined;
  const changes = block("schema.compiled", "changes") as unknown as
    | SchemaChangeRecord[]
    | undefined;
  if (
    target === undefined ||
    document === undefined ||
    compiled === undefined ||
    changes === undefined
  )
    throw new SchemaDraftError("internal", "the slot's creation is not in the log as written");
  return receiptOf(target.draft_id, document, compiled, changes, true);
}

/**
 * The slot of a draft's operation (its events' `slot`: the slot it created or changed) when a
 * whole-slot deletion's confirmation has frozen it (`slots.frozen_by`): its current name.
 */
async function opSlotFrozen(
  tx: ReadTx,
  op: number,
): Promise<{ readonly name: string } | undefined> {
  const r = await tx.query<{ name: string }>(
    `SELECT s.name FROM log_events e JOIN slots s ON s.id = e.slot
     WHERE e.op = $1 AND e.type = 'schema.draft_submitted' AND s.frozen_by IS NOT NULL`,
    [op],
  );
  return r.rows[0];
}

/**
 * Whether the caller sees, whole, the slot of a draft's operation (its events' `slot`): not one out
 * of its range, removed, or frozen by a whole-slot deletion.
 */
async function opSlotSeen(tx: ReadTx, op: number, visibility: Visibility): Promise<boolean> {
  const r = await tx.query<{ slot: string }>(
    "SELECT slot FROM log_events WHERE op = $1 AND type = 'schema.draft_submitted'",
    [op],
  );
  const slot = (await visibleSlots(tx, visibility)).find((s) => s.slot === r.rows[0]?.slot);
  return slot !== undefined && wholeSlot(slot);
}

/** A draft's write transaction asking to be run again with its linked tables resolved. */
const AGAIN: unique symbol = Symbol("again");

export async function schemaDraft(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
  /** The providers of linked tables the deployment configures; none by default. */
  opts: { readonly linked?: LinkedProviders } = {},
): Promise<SchemaDraftReceipt | SchemaChangeReceipt> {
  if (!isObject(params)) throw invalid("malformed", "");
  for (const k of Object.keys(params)) if (!PARAM_KEYS.has(k)) throw invalid("malformed", k);
  const task = tag(params, "task") ?? ctx.task;
  const explicit = tag(params, "idempotency_key");
  if (!own(params, "document")) throw invalid("missing", "document");
  const document = params["document"];
  // A draft changing a slot: its slot must be in range, which ./schema-change.ts checks.
  const changing =
    isObject(document) && own(document, "base_version") && document["base_version"] !== null;
  if (!changing && !mayCreateSlot(ctx.visibility))
    throw new SchemaDraftError("insufficient_scope", "creating a slot needs every slot in range", {
      required_scope: "all_slots",
    });
  let content: string;
  try {
    const rest: Record<string, unknown> = Object.create(null);
    for (const k of Object.keys(params))
      if (k !== "task" && k !== "idempotency_key") rest[k] = params[k];
    content = canonicalize(rest as JsonValue);
  } catch {
    throw invalid("malformed", "document");
  }
  // Rules are compiled by the restricted SQL parser: loaded only when the document has them.
  const tables = isObject(document) && Array.isArray(document["tables"]) ? document["tables"] : [];
  if (tables.some((t) => isObject(t) && own(t, "rule"))) await loadRsql();
  // The request key, as the write's (04-contract §14).
  const key =
    explicit !== undefined
      ? sha256(canonicalize(["idempotency", ctx.actor, explicit]))
      : sha256(canonicalize([ctx.actor, task ?? null, content]));
  const fingerprint = explicit !== undefined ? sha256(content) : undefined;
  const window = explicit !== undefined ? ctx.idempotency_key_window : ctx.idempotency_window;
  const since = new Date(Date.parse(ctx.now) - window).toISOString();
  const keyed = (tx: ReadTx) =>
    tx.query<{ op: unknown; fingerprint: string | null }>(
      // The key's latest operation: one used again past its window keeps a row for each.
      "SELECT op, fingerprint FROM request_keys WHERE key = $1 AND at >= $2 ORDER BY op DESC LIMIT 1",
      [key, since],
    );
  // The linked tables it adds or re-points, resolved with their providers once, outside the write
  // transaction (./schema-linked.ts); the slot's definition read first, to leave out those it has
  // as they are. The compiler takes the resolutions, by each table's path. A request sent again
  // (its key recorded) is answered with the first result below: its provider is not asked again.
  const linked = tables.some((t) => isObject(t) && t["kind"] === "linked");
  const resolve = async () =>
    linked
      ? await resolveDraftLinks({
          document,
          current:
            changing && isObject(document) && typeof document["slot"] === "string"
              ? await store.read(async (tx) => {
                  const name = document["slot"] as string;
                  return (await visibleSlots(tx, ctx.visibility)).find(
                    (s) => fold(s.name) === fold(name),
                  )?.compiled;
                })
              : undefined,
          providers: opts.linked ?? NO_LINKED_PROVIDERS,
          tenant: ctx.tenant as TenantId,
          actor: ctx.actor,
          visibility: ctx.visibility,
        })
      : new Map();
  const sentBefore = linked && (await store.read(async (tx) => (await keyed(tx)).rows.length > 0));
  // Not asked for a request sent before: its first result is the answer.
  let linkedResolutions = sentBefore ? undefined : await resolve();

  // The write transaction. Without the resolutions (the key was found outside it) and the key gone
  // inside it: `AGAIN`, nothing written.
  const inTx = async (tx: Tx): Promise<SchemaDraftReceipt | SchemaChangeReceipt | typeof AGAIN> => {
    const hit = (await keyed(tx)).rows[0];
    if (hit === undefined && linkedResolutions === undefined) return AGAIN;
    if (hit !== undefined) {
      if (explicit !== undefined && hit.fingerprint !== fingerprint)
        throw new SchemaDraftError(
          "invalid_argument",
          "the idempotency key was used for another request",
          {
            reason: "idempotency_key_reuse",
            param: "idempotency_key",
          },
        );
      const kind = await tx.query<{ body: string | null }>(
        `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
         WHERE e.op = $1 AND e.type = 'schema.draft_submitted'`,
        [Number(hit.op)],
      );
      const created = (JSON.parse(kind.rows[0]?.body ?? "{}") as { creates_slot?: boolean })
        .creates_slot;
      // Sent again: the first submission's result, a replay of its operation; unless a whole-slot
      // deletion has frozen its slot since, whose receipt would hand over the frozen slot's
      // document (04-contract §14). A cancelled deletion unfreezes it: replayed again.
      // One that changed the slot: only while the caller sees the slot (04-contract §12), as its
      // receipt holds the slot's document; out of range since, removed or frozen: as any slot
      // outside the range. One that created it is sent by a caller whose range is every slot, and
      // is replayed also once the slot is removed (09 §5.4 `slot.removed`): a late resend does not
      // make it again.
      if (created === false && !(await opSlotSeen(tx, Number(hit.op), ctx.visibility)))
        throw new SchemaDraftError(
          "not_found",
          `no slot ${isObject(document) ? String(document["slot"]) : ""}`,
          { reason: "slot", param: "slot" },
        );
      const frozen = await opSlotFrozen(tx, Number(hit.op));
      if (frozen === undefined)
        return noteEffect(
          created === false
            ? await replayChange(tx, Number(hit.op), true)
            : await replay(tx, Number(hit.op)),
          {
            effect: "replayed",
            seq: Number(hit.op),
            restores: await restoresAt(tx, Number(hit.op)),
          },
        );
      // One that created it, the slot renamed since: the name it asks for is no longer the frozen
      // slot's, and judged as new it would create another slot under the same request key. As for
      // a slot outside the range, for every caller: nothing written, nothing told of the renaming.
      const asked = isObject(document) ? String(document["slot"]) : "";
      if (fold(frozen.name) !== fold(asked))
        throw new SchemaDraftError("not_found", `no slot ${asked}`, {
          reason: "slot",
          param: "slot",
        });
      // The name still the frozen slot's: judged as a new request below, refused as the name is
      // taken, nothing written; it resolves its linked tables first: asked again with them resolved.
      if (linkedResolutions === undefined) return AGAIN;
    }
    if (changing) {
      const slot: EffectSlot = {};
      const changed = await draftChangeInTx(tx, ctx, {
        effect: slot,
        linked: linkedResolutions ?? new Map(),
        document: document as Record<string, unknown>,
        task: task ?? null,
        key:
          explicit !== undefined
            ? { idempotency: { key, fingerprint: fingerprint as string } }
            : { request_key: { key } },
      });
      return slot.effect === undefined
        ? changed
        : noteEffect(changed, { ...slot.effect, restores: await restoresOf(store, tx) });
    }

    // A frozen slot's name, asked for by a user session: which deletion holds it, before the
    // document is compiled (03-deletion «Deleting a whole slot», "Its name stays taken"; C4).
    const held = await pendingNameFor(
      tx,
      ctx.actor,
      isObject(document) ? document["slot"] : undefined,
    );
    if (held !== undefined)
      throw new SchemaDraftError(
        "invalid_argument",
        "the name is held by a slot whose whole deletion is pending",
        {
          reason: "name_pending_deletion",
          param: "slot",
          deletion: held.deletion,
          expires_at: held.expires_at,
        },
      );

    const slotId = await unusedSlotId(tx);
    const result = compileNewSlot({
      document,
      slotId: slotId as never,
      ...(await numbering(tx)),
      linked: linkedResolutions ?? new Map(),
    });
    if (!result.ok) {
      const e = result.error;
      if (e.code === "validation_failed")
        throw new SchemaDraftError("validation_failed", "the document does not compile", {
          reason: "schema",
          details: e.details,
        });
      if (e.code === "invalid_argument") {
        const { code: _, reason, param, ...extra } = e;
        throw invalid(reason, param, extra);
      }
      if (e.code === "not_in_this_version")
        throw new SchemaDraftError("not_in_this_version", "not in this version", {
          reason: "parameter",
          param: e.param,
        });
      throw new SchemaDraftError("internal", `${e.what} is not implemented`, {
        reason: "not_implemented",
        param: e.param,
      });
    }
    const compiled = result.compiled;
    // What this version does not evaluate or build stops here, before anything is logged: a rule
    // calling saveslot_date, a decimal group key that may have more places than its scale
    // (evaluationRefusal, which apply checks again).
    compiled.tables.forEach((t, i) => {
      if (t.kind === "derived") {
        const refusal = evaluationRefusal(compiled, t.id);
        if (refusal !== undefined)
          throw new SchemaDraftError(
            "not_in_this_version",
            `a derived rule of this kind is not evaluated in this version: ${refusal.kind}`,
            { reason: "parameter", param: `tables/${i}/rule` },
          );
      }
    });

    // The document this makes fits slot_definition's result (04-contract `schema_draft` «too_large»).
    await refuseTooLargeDocument(tx, {
      compiled,
      sv: 1,
      draft: document as JsonValue,
    });

    const draft = newDraftId();
    const policy = DEFAULT_SLOT_POLICY;
    const events: NewEvent[] = [
      {
        type: "schema.draft_submitted",
        slot: slotId,
        blocks: {
          ctx: {
            now: ctx.now,
            today: todayIn(ctx.now, compiled.timezone),
            ruleset_version: RULESET_VERSION,
            policy_version: policy.policy_version,
          },
          ...(task !== null ? { task } : {}),
          ...(explicit !== undefined
            ? { idempotency: { key, fingerprint: fingerprint as string } }
            : { request_key: { key } }),
          target: { draft_id: draft, creates_slot: true },
          draft: document as JsonValue,
        },
      },
      {
        type: "schema.compiled",
        // The largest of what the event uses (09 §5.5), 1 with the bytes it always had; 5 (a
        // display name) only at storage format 8 or later.
        v: compiledEventV(compiled, result.changes),
        slot: slotId,
        blocks: {
          target: { draft_id: draft, target_version: 1, outcome: "applied" },
          compiled: compiled as unknown as JsonValue,
          changes: result.changes as unknown as JsonValue,
        },
      },
      {
        type: "schema.confirmed",
        slot: slotId,
        blocks: { target: { draft_id: draft, target_version: 1, by: "auto" } },
      },
      { type: "slot.policy_set", slot: slotId, blocks: { policy: policy as unknown as JsonValue } },
      {
        type: "schema.switched",
        slot: slotId,
        blocks: { target: { draft_id: draft, to_version: 1, rebuilt_tables: [] } },
      },
    ];
    const op = await appendOperation(tx, {
      actor: ctx.actor as never,
      now: ctx.now as never,
      events,
    });
    try {
      await applyEvents(tx, eventsOf(op));
    } catch (e) {
      if (e instanceof ApplyError)
        throw new SchemaDraftError(
          "internal",
          "the slot could not be applied",
          internalDetailOf(e),
        );
      throw e;
    }
    return noteEffect(receiptOf(draft, document as JsonValue, compiled, result.changes, false), {
      effect: "appended",
      seq: op.op,
      restores: await restoresOf(store, tx),
    });
  };

  const out = await store.write(inTx);
  if (out !== AGAIN) return out;
  // The key found outside the transaction was gone inside it, or hit the creation of a slot a
  // whole-slot deletion has frozen (04-contract §14). Only a slot's deletion carried out drops a
  // schema draft's key, with the slot's operations (09 §5.9; 03-deletion «State truthfully what
  // will not be deleted» keeps a draft out of a source's cascade). Either way the request is a new
  // one (03-deletion «Resending during the grace period»: only a key still listed as pending
  // deletion hits): its linked tables resolved with their providers, the transaction run once
  // more, which compiles whether or not it finds the key.
  linkedResolutions = await resolve();
  const again = await store.write(inTx);
  // Not reached: with `linkedResolutions` given, `inTx` compiles whether or not it finds the key.
  // An assertion, so that a change making it reachable fails rather than loops.
  if (again === AGAIN) throw new Error("schemaDraft: asked again with its linked tables resolved");
  return again;
}
