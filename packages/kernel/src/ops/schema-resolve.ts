// `resolve` of a `schema_change` item (docs/zh-CN/spec/04-contract.md §10 `resolve`, §6;
// 09-event-format.md §4.5, §5.5, §5.8, §5.10): confirming or rejecting a draft that waits, in the
// caller's write transaction. The ops entry sends these items here (./resolve.ts); the other types
// go through the write path (../write/resolve.ts), whose steps 1–5 this shares:
//   1. the request checked and normalized;
//   2. the request key looked up in its window: a hit returns the original result;
//   3. the item: none, or not visible → `not_found`. A slot's schema items are seen only with every
//      table of the slot in range (04-write-and-read «Visible scope»). Resolved the same way → the
//      original result (`replayed`); resolved another way or superseded → `item_closed`;
//   4. the decision is `confirm` or `reject`;
//   5. the item version brought back (or taken by fallback) is the item's current one, else
//      `confirmation_mismatch`.
// Then:
// - `confirm`: judged again in the same transaction (04-contract `resolve` 4; `outdatedOnConfirm`).
//   A change compiled as on a table never written (`as_never_written`) whose table was written
//   since is refused (`draft_outdated`, `table_written`). This version compiles no `migrate`, so
//   `migrate_failed` cannot come up yet. The draft's `base_version` is not checked again: a pending
//   draft was written on the current version, since any switch since would have come from a newer
//   draft, which supersedes it first. That the two agree is asserted (`internal` if not). A draft
//   renaming the slot is refused (`draft_outdated`, `name_taken`) when another slot took the name
//   meanwhile. One an earlier release took, changing the unit or the precision of a field a derived
//   rule it keeps reads, is refused as at submission (`ruleLeftBehind`). A draft whose version rebuilds a table written: its tightened constraints are counted
//   again on the writes since (`draft_outdated`, `backfill_required`, positions in the draft as
//   submitted). Then the confirmation starts the migration: `schema.migration_started` in place of
//   the switch, whose build and switch follow in a write transaction of their own
//   (./migration-build.ts); the receipt gives how it ended, a repeat too. Tables never written get
//   their new physical tables empty in the switch, with no migration. A derived table the switch
//   fills whose rule fails on the data as it is now is refused (`draft_outdated`,
//   `rule_eval_failed`). Nothing is logged when refused.
//   Events: `item.resolved` (head; `confirmation` the hash of the draft's `compiled` block) → the
//   request's `api_call` when it has a note → `schema.confirmed` (`by: resolve`) →
//   `schema.switched` (nothing rebuilt) → the `write.derived` filling the derived tables new in
//   the version (§4.5, ./schema-common.ts `switchFill`) → an
//   `item.superseded` (`schema_switched`) for each open item on a table the new version drops →
//   at most one `premise.changed` for the declarations on fields the new version drops (§5.10).
// - `reject`: `item.resolved` → the `api_call` with a note → `schema.rejected`. Its number is not
//   used again.
// Sources (09 §4.3), as for any decision: each evidence segment a source of its own (a
// `source_ref` the source it names), then the request itself as an `api_call` when it has a note.
// A schema decision triggers no write, so without a note and evidence it has no source.

import type { CompiledSchema, ItemId, JsonValue, OpNumber } from "@fluxvita/saveslot-contract-core";
import { canonicalize, isRestricted } from "@fluxvita/saveslot-contract-core";
import {
  ApplyError,
  applyEvents,
  confirmationHash,
  confirmedChecksums,
  eventsOf,
  fold,
  internalDetailOf,
} from "../apply/index.ts";
import {
  appendOperation,
  type EffectSlot,
  type NewEvent,
  readTail,
  restoresAt,
} from "../log/index.ts";
import { itemVer, SWITCH_BLOCKED, switchBlock } from "../pending/index.ts";
import { type VisibleSlot, visibleSlots, wholeSlot } from "../read/index.ts";
import { restoreCount } from "../read/select.ts";
import { RULESET_VERSION } from "../rules/index.ts";
import { lostAtSwitch } from "../schema/index.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import {
  boundItemVer,
  closed,
  evidenceSource,
  findRequest,
  type ItemRow,
  itemEvent,
  itemRow,
  normalizeResolve,
  placeEvidence,
  type ResolveReceipt,
  type ResolveWarning,
  requestFailure,
  requestKeyOf,
  todayIn,
  WriteError,
  type WriteInput,
} from "../write/index.ts";
import { readSlots, schemaItemRemoves } from "../write/reads.ts";
import { randomCrockford } from "./ids.ts";
import { pendingNameFor } from "./pending-names.ts";
import { brokenBy } from "./schema-change.ts";
import { draftPath, tightenedWithout } from "./schema-checks.ts";
import { FillFailed, switchFill, tablesToBuild, writtenTables } from "./schema-common.ts";

/** The draft a `schema_change` item waits on, as the log has it. */
interface Draft {
  readonly id: string;
  readonly sv: number;
  readonly state: string;
  readonly baseVersion: number;
  readonly compiled: CompiledSchema;
  /** The document as submitted (`schema.draft_submitted` `draft`): positions in findings are in it. */
  readonly document: unknown;
  readonly changes: readonly {
    readonly change: string;
    readonly as_never_written?: true;
    readonly target: { readonly table?: string; readonly field?: string };
  }[];
}

async function draftOf(tx: ReadTx, item: string): Promise<Draft> {
  const r = await tx.query<{
    draft: string;
    sv: unknown;
    state: string;
    submitted: string | null;
    compiled: string | null;
    changes: string | null;
    document: string | null;
  }>(
    `SELECT v.draft_id AS draft, v.sv, v.state, st.body AS submitted, c.body AS compiled, ch.body AS changes,
            dr.body AS document
     FROM pending_items p
     JOIN log_content t ON t.path = 'target' AND t.body IS NOT NULL AND (t.body::jsonb ->> 'item') = p.id
     JOIN log_events ie ON ie.seq = t.seq AND ie.type = 'item.created'
     JOIN schema_versions v ON v.slot_id = p.slot_id AND v.draft_id = (t.body::jsonb ->> 'draft')
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     JOIN log_content ch ON ch.seq = v.compiled_seq AND ch.path = 'changes'
     JOIN log_events ce ON ce.seq = v.compiled_seq
     JOIN log_events se ON se.op = ce.op AND se.type = 'schema.draft_submitted'
     JOIN log_content st ON st.seq = se.seq AND st.path = 'target'
     JOIN log_content dr ON dr.seq = se.seq AND dr.path = 'draft'
     WHERE p.id = $1`,
    [item],
  );
  const x = r.rows[0];
  if (
    x === undefined ||
    x.compiled === null ||
    x.changes === null ||
    x.submitted === null ||
    x.document === null
  )
    throw new WriteError("internal", `the draft of item ${item} is not in the log as written`, {
      reason: "inconsistent",
    });
  return {
    id: x.draft,
    sv: Number(x.sv),
    state: x.state,
    baseVersion: Number((JSON.parse(x.submitted) as { base_version: unknown }).base_version),
    compiled: JSON.parse(x.compiled) as CompiledSchema,
    document: JSON.parse(x.document) as unknown,
    changes: JSON.parse(x.changes) as Draft["changes"],
  };
}

/**
 * A confirmation judged again (04-contract `resolve` 5; 07 «Judged again at confirmation»), in the decision's
 * transaction: a change compiled as for a table never written, on a table written since
 * (`table_written`: never written once is never so again, so the draft can never be confirmed);
 * a slot renamed to a name another slot took while the draft waited (`name_taken`; a draft
 * waiting holds no name). Not yet: a `migrate` failing on writes since its trial
 * (`migrate_failed`), which this version does not compile.
 */
async function outdatedOnConfirm(
  tx: ReadTx,
  draft: Draft,
  slot: { readonly slot: string; readonly name: string; readonly sv: number },
  actor: string,
): Promise<WriteError | undefined> {
  // Compiled as on a table never written: marked so in the log (09 §5.5 `as_never_written`).
  const asNeverWritten = [
    ...new Set(
      draft.changes
        .filter((c) => c.as_never_written === true)
        .flatMap((c) => (c.target.table === undefined ? [] : [c.target.table])),
    ),
  ];
  if ((await writtenTables(tx, asNeverWritten)).size > 0)
    return new WriteError("draft_outdated", "a table the draft restructures was written since", {
      reason: "table_written",
      current_sv: slot.sv,
    });
  const to = draft.compiled.name;
  if (fold(to) === fold(slot.name)) return undefined;
  // Held by a slot a whole deletion froze, confirmed by a user session: which deletion holds it, as
  // when creating a slot of that name (07 «A draft that renames a slot also judges the new name
  // again at confirmation»); any other caller, `name_taken` below. No event; the item stays open.
  const held = await pendingNameFor(tx, actor, to);
  if (held !== undefined)
    return new WriteError(
      "invalid_argument",
      "the name is held by a slot whose whole deletion is pending",
      {
        reason: "name_pending_deletion",
        param: "decision",
        deletion: held.deletion,
        expires_at: held.expires_at,
      },
    );
  const others = await tx.query<{ name: string }>("SELECT name FROM slots WHERE id <> $1", [
    slot.slot,
  ]);
  if (!others.rows.some((x) => fold(x.name) === fold(to))) return undefined;
  return new WriteError("draft_outdated", `another slot is named ${to} now`, {
    reason: "name_taken",
    current_sv: slot.sv,
  });
}

/**
 * A derived table whose rule the draft keeps as it is while a field it reads changes its unit or
 * precision: submitting refuses such a draft (07-scope-v1 §5), and earlier releases took it. Where
 * the change compiles the rule again, its version is another one.
 */
function ruleLeftBehind(current: CompiledSchema, next: CompiledSchema): string | undefined {
  const shape = (s: CompiledSchema, table: string, field: string) => {
    const t = s.tables.find((x) => x.id === table);
    const f = t?.kind === "base" ? t.fields.find((x) => x.id === field) : undefined;
    return f === undefined
      ? undefined
      : canonicalize({
          unit: "unit" in f ? f.unit : null,
          precision: "precision" in f ? f.precision : null,
        } as unknown as JsonValue);
  };
  return next.tables.find((t) => {
    const was = current.tables.find((x) => x.id === t.id);
    return (
      t.kind === "derived" &&
      was?.kind === "derived" &&
      was.rule.version === t.rule.version &&
      t.rule.depends_on.some(
        (d) => shape(current, d.table, d.field) !== shape(next, d.table, d.field),
      )
    );
  })?.name;
}

/**
 * The open items the switch supersedes (01-objects «Schema switch»; 09 §4.5 «A migration ends», §6.6
 * `schema_switched`): those on a field whose change in this switch a write at the earlier version
 * is refused by (`compatible_with_old_writes: false`, 07 «Principles»: a renaming or a unit of the same
 * dimension is not one), and every item on a table the new version drops. A conflict or awaiting
 * item is on the fields of its unit (`item.created`'s `target.unit`; a unit on existence is on no
 * field); a flagged item, on the fields of the table's key groups. By item ID.
 */
export async function itemsSuperseded(
  tx: ReadTx,
  before: CompiledSchema,
  after: CompiledSchema,
  changes: readonly {
    readonly target: Readonly<Record<string, unknown>>;
    readonly compatible_with_old_writes?: boolean;
  }[] = [],
): Promise<string[]> {
  const dropped: string[] = before.tables
    .filter((t) => !after.tables.some((x) => x.id === t.id))
    .map((t) => t.id);
  // The fields of each kept table that changed incompatibly.
  const changed = new Map<string, Set<string>>();
  for (const c of changes) {
    const table = c.target["table"];
    const field = c.target["field"];
    if (c.compatible_with_old_writes !== false || typeof table !== "string") continue;
    if (dropped.includes(table) || typeof field !== "string") continue;
    const set = changed.get(table) ?? new Set<string>();
    changed.set(table, set);
    set.add(field);
  }
  const tables = [...dropped, ...changed.keys()];
  if (tables.length === 0) return [];
  const r = await tx.query<{ id: string; type: string; target_table: string }>(
    `SELECT p.id, p.type, p.target_table FROM pending_items p
     WHERE p.state = 'open' AND p.slot_id = $1 AND p.target_table = ANY($2)
     ORDER BY p.id`,
    [before.slot, tables] as never,
  );
  // Each item's unit, from its item.created, read once for all of them.
  const units = new Map<string, string[]>();
  const ids = r.rows.filter((x) => x.type !== "flagged").map((x) => x.id);
  if (ids.length > 0) {
    const u = await tx.query<{ item: string; unit: string | null }>(
      `SELECT c.body::jsonb ->> 'item' AS item, c.body::jsonb ->> 'unit' AS unit
       FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       WHERE e.type = 'item.created' AND e.slot = $1 AND c.body IS NOT NULL
         AND c.body::jsonb ->> 'item' = ANY($2)`,
      [before.slot, ids] as never,
    );
    for (const x of u.rows)
      if (!units.has(x.item))
        units.set(x.item, x.unit === null ? [] : (JSON.parse(x.unit) as string[]));
  }
  return r.rows
    .filter((x) => {
      if (dropped.includes(x.target_table)) return true;
      const fields = changed.get(x.target_table) as Set<string>;
      if (x.type === "flagged") {
        const t = before.tables.find((y) => y.id === x.target_table);
        const groups = t?.kind === "base" ? (t.duplicate_keys ?? []) : [];
        return groups.some((g) => g.some((f) => fields.has(f)));
      }
      return (units.get(x.id) ?? []).some((f) => fields.has(f));
    })
    .map((x) => x.id);
}

/**
 * The declarations the switch changes (09 §5.10 «premise.changed in a schema switch»): those still
 * "current" on a field the new version drops, the tables it drops included, one block per premise
 * target. A declaration of several fields changes when one of them goes; a whole-row declaration
 * changes with its table. Already "changed" ones stay as they are.
 */
export async function premisesDropped(
  tx: ReadTx,
  before: CompiledSchema,
  after: CompiledSchema,
  byEvent: number,
): Promise<Record<string, JsonValue> | undefined> {
  const gone = new Map<string, "table" | Set<string>>();
  for (const t of before.tables) {
    const now = after.tables.find((x) => x.id === t.id);
    if (now === undefined) gone.set(t.id, "table");
    else {
      const fields = new Set(
        t.fields.filter((f) => !now.fields.some((g) => g.id === f.id)).map((f) => f.id),
      );
      if (fields.size > 0) gone.set(t.id, fields);
    }
  }
  if (gone.size === 0) return undefined;
  const r = await tx.query<{
    op: unknown;
    op_index: number;
    decl_index: number;
    target_table: string;
    target_row: string;
    fields: string | null;
  }>(
    `SELECT op, op_index, decl_index, target_table, target_row, fields FROM premise_decls
     WHERE state = 'current' AND target_table = ANY($1)
     ORDER BY target_table, target_row, op, op_index, decl_index`,
    [[...gone.keys()]] as never,
  );
  const byTarget = new Map<
    string,
    { table: string; row: string; changed: Record<string, JsonValue>[] }
  >();
  for (const d of r.rows) {
    const g = gone.get(d.target_table);
    const hit =
      g === "table" ||
      (g !== undefined &&
        d.fields !== null &&
        (JSON.parse(d.fields) as string[]).some((f) => g.has(f)));
    if (!hit) continue;
    const key = `${d.target_table}\u0000${d.target_row}`;
    const t = byTarget.get(key) ?? { table: d.target_table, row: d.target_row, changed: [] };
    t.changed.push({ op: Number(d.op), i: d.op_index, j: d.decl_index, reason: "schema_switched" });
    byTarget.set(key, t);
  }
  if (byTarget.size === 0) return undefined;
  const blocks: Record<string, JsonValue> = {};
  [...byTarget.values()].forEach((t, k) => {
    const table = before.tables.find((x) => x.id === t.table);
    const isState = table?.kind === "base" && table.time.type === "state";
    blocks[`targets/${k}`] = {
      table: t.table,
      ...(isState ? { entity: t.row } : { row: t.row }),
      by_event: byEvent,
      changed: t.changed,
    };
  });
  return blocks;
}

/** The result of a schema decision, read back from the log (the original one, for a repeat). */
async function readSchemaResolution(
  tx: ReadTx,
  op: OpNumber,
  restore: number,
  replayed: boolean,
  slot: EffectSlot | undefined,
): Promise<ResolveReceipt> {
  const r = await tx.query<{ type: string; slot: string; body: string | null }>(
    `SELECT e.type, e.slot, c.body FROM log_events e LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.op = $1 AND e.type IN ('item.resolved', 'schema.switched', 'schema.migration_started')
     ORDER BY e.seq`,
    [op],
  );
  const head = r.rows.find((x) => x.type === "item.resolved");
  if (head?.body == null)
    throw new WriteError("internal", "the operation is not a decision", { reason: "inconsistent" });
  const t = JSON.parse(head.body) as { item: ItemId; decision: "confirm" | "reject" };
  const switched = r.rows.find((x) => x.type === "schema.switched");
  // A confirmation that started a migration: the switch is the migration's, in a later operation;
  // the receipt says how it stands now (switched, building or failed), a repeat included.
  const started = r.rows.find((x) => x.type === "schema.migration_started");
  let migrating: { readonly target_sv: number; readonly state: "building" | "failed" } | undefined;
  let to =
    switched?.body == null ? undefined : (JSON.parse(switched.body) as { to_version: number });
  if (to === undefined && started?.body != null) {
    const m = JSON.parse(started.body) as { migration_id: string; to_version: number };
    const st = (
      await tx.query<{ state: string }>("SELECT state FROM migrations WHERE id = $1", [
        m.migration_id,
      ])
    ).rows[0]?.state;
    if (st === "switched") to = { to_version: m.to_version };
    else migrating = { target_sv: m.to_version, state: st === "failed" ? "failed" : "building" };
  }
  // A switch renaming the slot: its name in the version switched to, as compiled; never the slot's
  // name now, which a later rename changes (a repeat gives the original receipt).
  let renamed: string | undefined;
  if (to !== undefined) {
    const v = await tx.query<{ compiled: string | null; changes: string | null }>(
      `SELECT c.body AS compiled, ch.body AS changes FROM log_events e
       JOIN schema_versions v ON v.slot_id = e.slot AND v.sv = $2
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       JOIN log_content ch ON ch.seq = v.compiled_seq AND ch.path = 'changes'
       WHERE e.op = $1 AND e.type = 'schema.switched'`,
      [op, to.to_version],
    );
    const x = v.rows[0];
    const changes = x?.changes == null ? [] : (JSON.parse(x.changes) as { change: string }[]);
    if (x?.compiled != null && changes.some((c) => c.change === "rename_slot"))
      renamed = (JSON.parse(x.compiled) as CompiledSchema).name;
  }
  const receipt: ResolveReceipt = {
    id: t.item,
    type: "schema_change",
    decision: t.decision,
    item_ver: itemVer(t.item, op, restore),
    status: "resolved",
    schema:
      to !== undefined
        ? {
            switched: true,
            sv: to.to_version,
            ...(renamed !== undefined ? { slot: renamed } : {}),
            ...(await lostAtSwitch(tx, head.slot, to.to_version)),
          }
        : migrating !== undefined
          ? { switched: false, migration: { ...migrating, item: t.item } }
          : { switched: false },
    ...(replayed ? { replayed: true as const } : {}),
  };
  // Its effect for the call records (log/effect.ts), handed back explicitly: this decision's own
  // operation; a replay's restore count is its operation's time's.
  if (slot !== undefined) {
    slot.effect = {
      effect: replayed ? "replayed" : "appended",
      seq: op,
      restores: replayed ? await restoresAt(tx, op) : restore,
    };
  }
  return receipt;
}

/** The item, if the caller sees it: a slot's schema items only with every table of it in range. */
function placeOf(item: ItemRow | undefined, slots: readonly VisibleSlot[]) {
  if (item === undefined) return undefined;
  const slot = slots.find((s) => s.slot === item.slot);
  return slot !== undefined && wholeSlot(slot) ? slot : undefined;
}

/** Resolves the `schema_change` item the request names, in `tx`. */
export async function resolveSchemaChangeInTx(tx: Tx, input: WriteInput): Promise<ResolveReceipt> {
  const { actor, now } = input;
  const normalized = normalizeResolve(input.params);
  if (!normalized.ok) throw requestFailure(normalized.error);
  const req = normalized.request;
  const task = req.task ?? input.task;
  const restore = await restoreCount(tx);
  const notFound = () =>
    new WriteError("not_found", "no such item", { reason: "item", param: "id" });

  // The request key in its window.
  const rk = requestKeyOf(actor, task, req.requestKey);
  const hit = await findRequest(tx, rk, now, input.windows);
  const item = await itemRow(tx, req.id);
  const seen = await visibleSlots(tx, input.visibility as never);
  const slot = placeOf(item, seen);
  if (item === undefined || slot === undefined || item.type !== "schema_change") throw notFound();
  if (hit !== undefined) return readSchemaResolution(tx, hit, restore, true, input.effect);

  // A closed item: the same decision again is a repeat, any other is refused.
  if (item.state === "resolved") {
    const done = await itemEvent(tx, item.id, "item.resolved");
    if (done === undefined)
      throw new WriteError("internal", "a resolved item without its decision", {
        reason: "inconsistent",
      });
    if ((done.target as { decision: string }).decision === req.decision)
      return readSchemaResolution(tx, done.op, restore, true, input.effect);
    throw await closed(tx, item.id, "the item was resolved another way");
  }
  if (item.state !== "open") throw await closed(tx, item.id, "the item was superseded");

  if (req.decision !== "confirm" && req.decision !== "reject")
    throw new WriteError("invalid_argument", "the item does not take this decision", {
      reason: "malformed",
      param: "decision",
    });
  const warnings: ResolveWarning[] = await boundItemVer(
    tx,
    input,
    item,
    req.itemVer,
    task,
    restore,
  );
  // `user_session_only` holding a schema change's `confirm` in the slot's policy now: one that takes
  // away or changes what the user sees in the slot's structure is a user session's only, whoever
  // proposed it; one that only adds stays the caller's, and `reject` anyone's. Judged after the
  // bound content is checked, as for a write's items (decision record
  // schema-change-confirm-by-user-session.md §3).
  if (
    req.decision === "confirm" &&
    isRestricted(actor) &&
    (await readSlots(tx)).some((s) => s.slot === item.slot && s.schemaConfirmsByUser) &&
    (await schemaItemRemoves(tx, item.id))
  ) {
    throw new WriteError(
      "insufficient_scope",
      "confirming this needs the user: the slot's policy leaves schema changes that take away or change what they see to them",
      { required_scope: "user_session" },
    );
  }

  const draft = await draftOf(tx, item.id);
  if (draft.state !== "pending")
    throw new WriteError("internal", `an open item whose draft is ${draft.state}`, {
      reason: "inconsistent",
    });
  const confirm = req.decision === "confirm";
  // A version rebuilding a written table: the confirmation starts its migration, and the build and
  // switch follow in a write transaction of their own (./migration-build.ts).
  let migration: string | undefined;
  if (confirm) {
    // Never reached: a newer draft supersedes this one before any switch (see the header).
    if (draft.baseVersion !== slot.sv)
      throw new WriteError("internal", "a pending draft not on the current version", {
        reason: "inconsistent",
      });
    const outdated = await outdatedOnConfirm(tx, draft, slot, actor);
    if (outdated !== undefined) throw outdated;
    const behind = ruleLeftBehind(slot.compiled, draft.compiled);
    if (behind !== undefined)
      throw new WriteError(
        "not_in_this_version",
        `derived table ${behind} reads a field whose unit or precision this draft changes`,
        { reason: "not_implemented", param: "decision" },
      );
    // A pending deletion that could no longer be cancelled after the switch: refused, whether the
    // draft was opened before the deletion was confirmed or after (../pending/switch-block.ts).
    const blocked = await switchBlock(tx, slot.compiled, draft.compiled);
    if (blocked !== undefined)
      throw new WriteError("invalid_argument", SWITCH_BLOCKED, {
        reason: "pending_deletion_target",
        param: "decision",
        deletions: [...blocked.deletions],
        expires_at: blocked.expiresAt,
      });
    // A version rebuilding tables: constraints it tightens without a `backfill` are counted again,
    // since the earlier version took writes while the draft waited (07 «Judged again at confirmation»); the build
    // counts them once more (./migration-build.ts). Then the confirmation starts its migration.
    // Only tables written are built from the log; one never written gets its new physical table
    // empty in the switch (08 «The physical approach»), and the draft switches at once.
    const written = await writtenTables(
      tx,
      slot.compiled.tables.map((t) => t.id),
    );
    if (tablesToBuild(slot.compiled, draft.compiled, written).length > 0) {
      // Named by the position in the document as submitted, as at submission.
      const checks = tightenedWithout(slot.compiled, draft.compiled).map((k) => ({
        ...k,
        path: draftPath(draft.document, draft.compiled, k),
      }));
      const broken = await brokenBy(tx, slot.compiled, slot.name, checks);
      if (broken.length > 0)
        throw new WriteError(
          "draft_outdated",
          "positions written since break a tightened constraint",
          {
            reason: "backfill_required",
            current_sv: slot.sv,
            details: broken,
          },
        );
      migration = `m_${randomCrockford(16)}`;
    }
  }

  const hash = confirmationHash(await confirmedChecksums(tx, item.id));
  if (hash === undefined || hash === "removed")
    throw new WriteError("internal", "the draft's compiled definition is not there to confirm", {
      reason: "inconsistent",
    });

  const policy = await tx.query<{ policy_version: unknown }>(
    "SELECT policy_version FROM slots WHERE id = $1",
    [slot.slot],
  );
  const op = (((await readTail(tx))?.seq ?? 0) + 1) as OpNumber;
  const evidence = await placeEvidence(
    tx,
    req.evidence.map((segment, k) => ({ segment, param: `evidence/${k}` })),
    { slot: slot.slot, visibleSlots: new Set(seen.map((x) => x.slot)) },
  );
  const evidenceSeqs = [...new Set(evidence.seqsFrom(op + 1))];
  const apiCall = req.note !== undefined;
  const apiCallSeq = op + 1 + evidence.fresh.length;
  const sourceSeqs = [...evidenceSeqs, ...(apiCall ? [apiCallSeq] : [])];
  const freshIds = evidence.fresh.map(() => input.newId("source"));
  let freshAt = 0;
  const evidenceIds = req.evidence.map((ev) =>
    ev.kind === "source_ref" ? ev.id : (freshIds[freshAt++] as string),
  );
  const sources: NewEvent[] = [
    ...evidence.fresh.map((ev, k) => evidenceSource(ev, slot.slot, freshIds[k] as string)),
    ...(apiCall
      ? [
          {
            type: "source.recorded" as const,
            slot: slot.slot,
            blocks: {
              target: {
                source_id: input.newId("source"),
                kind: "api_call",
                level: "agent_inferred",
              },
              // The decision as asked; each evidence segment is a source of its own, named here.
              request: {
                id: req.id,
                decision: req.decision,
                note: req.note as string,
                ...(evidenceIds.length > 0 ? { evidence: evidenceIds } : {}),
              },
            } as never,
          },
        ]
      : []),
  ];
  const head: NewEvent = {
    type: "item.resolved",
    slot: slot.slot,
    blocks: {
      ctx: {
        now,
        today: todayIn(now, slot.timezone),
        ruleset_version: RULESET_VERSION,
        policy_version: Number(policy.rows[0]?.policy_version),
      },
      ...(task !== null ? { task } : {}),
      ...rk.block,
      target: {
        item: item.id,
        decision: req.decision,
        item_op: item.versionOp,
        restore_count: restore,
        via: "call",
      },
      ...(sourceSeqs.length > 0 ? { op_sources: sourceSeqs } : {}),
      confirmation: { hash },
    } as never,
  };
  const after: NewEvent[] = [];
  // The partitions the switch's fill computed, taken by apply in place of evaluating them again.
  let recomputed: Awaited<ReturnType<typeof switchFill>>["recomputed"] | undefined;
  if (confirm && migration !== undefined) {
    after.push(
      {
        type: "schema.confirmed",
        slot: slot.slot,
        blocks: { target: { draft_id: draft.id, target_version: draft.sv, by: "resolve" } },
      },
      {
        type: "schema.migration_started",
        slot: slot.slot,
        blocks: {
          target: {
            migration_id: migration,
            draft_id: draft.id,
            from_version: slot.sv,
            to_version: draft.sv,
          },
        },
      },
    );
  } else if (confirm) {
    const switchedSeq = op + 1 + sources.length + 1;
    // The derived tables the switch fills, on the data as it is now: it went on changing while the
    // draft waited, so a rule may fail on it where it did not when submitted (04-contract «resolve»
    // step 5: `draft_outdated`, `rule_eval_failed`, nothing logged).
    let fill: Awaited<ReturnType<typeof switchFill>>;
    try {
      fill = await switchFill(tx, slot.compiled, draft.compiled, switchedSeq);
    } catch (e) {
      if (!(e instanceof FillFailed)) throw e;
      throw new WriteError(
        "draft_outdated",
        `derived table ${e.table.name} fails on the data as it is now`,
        { reason: "rule_eval_failed", current_sv: slot.sv },
      );
    }
    after.push(
      {
        type: "schema.confirmed",
        slot: slot.slot,
        blocks: { target: { draft_id: draft.id, target_version: draft.sv, by: "resolve" } },
      },
      {
        type: "schema.switched",
        slot: slot.slot,
        blocks: {
          target: {
            draft_id: draft.id,
            from_version: slot.sv,
            to_version: draft.sv,
            rebuilt_tables: [],
          },
        },
      },
      ...fill.events,
    );
    recomputed = fill.recomputed;
    for (const id of await itemsSuperseded(tx, slot.compiled, draft.compiled))
      after.push({
        type: "item.superseded",
        slot: slot.slot,
        blocks: { target: { item: id, reason: "schema_switched", by_event: switchedSeq } },
      });
    const premises = await premisesDropped(tx, slot.compiled, draft.compiled, switchedSeq);
    if (premises !== undefined)
      after.push({ type: "premise.changed", slot: slot.slot, blocks: premises as never });
  } else {
    after.push({
      type: "schema.rejected",
      slot: slot.slot,
      blocks: { target: { draft_id: draft.id } },
    });
  }
  const appended = await appendOperation(tx, {
    actor: actor as never,
    now: now as never,
    events: [head, ...sources, ...after],
  });
  if (appended.op !== op)
    throw new WriteError("internal", "the operation's numbers are not as planned");
  try {
    await applyEvents(tx, eventsOf(appended), recomputed !== undefined ? { recomputed } : {});
  } catch (e) {
    if (e instanceof ApplyError)
      throw new WriteError("internal", "the decision could not be applied", internalDetailOf(e));
    throw e;
  }
  const out = await readSchemaResolution(tx, op, restore, false, input.effect);
  return warnings.length > 0 ? { ...out, warnings } : out;
}
