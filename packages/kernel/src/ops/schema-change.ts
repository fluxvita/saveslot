// `schema_draft` for an existing slot (docs/zh-CN/spec/04-contract.md §10 `schema_draft`;
// 03-data-model/07-schema-evolution.md «schema 文档格式»; 08-schema-migration.md «状态机»;
// 09-event-format.md §4.5, §5.5, §5.8): the draft compiled against the slot's current version and
// either applied at once, when the slot's policy makes every change of it automatic, or left
// pending as a `schema_change` item.
//
// One operation (§4.5): `schema.draft_submitted`; when the slot has a draft still awaiting
// confirmation, `schema.superseded` with that draft's item's `item.superseded` (`draft_replaced`);
// `schema.compiled`; then, applied by the policy, `schema.confirmed` (`auto`), `schema.switched` (no
// table rebuilt) and the `write.derived` filling the derived tables new in the version (§4.5,
// ./schema-common.ts `switchFill`), else `item.created` (`schema_change`). An automatic change never drops a field,
// so the switch here never brings a `premise.changed` (§5.10).
//
// Before anything is logged: a constraint tightened without a `backfill` is counted on the current
// version's table (07 «收紧约束»), any position in effect breaking it refusing the draft
// (`validation_failed`, `backfill_required`). A draft applied by the policy that rebuilds a written
// table starts its build at once (07 «批准»): `schema.confirmed` (`auto`) then
// `schema.migration_started` in place of the switch, with no item; the build and switch follow in
// write transactions of their own (./migration-build.ts), the receipt giving the build as it stands.
//
// The version number is the slot's next one not used by any version in the log (09 §5.5: a number
// taken by a draft is not used again, rejected and superseded ones included), so `sv` may skip.
//
// "Nobody else uses it" (`rename_unused`) is not computed in this version: every table and field
// counts as used, so a rename always waits for confirmation, and the receipt's impact gives no
// `consumers` (an empty list would say nobody uses it).

import type {
  CompiledSchema,
  DraftId,
  JsonValue,
  MigrationFailureCause,
  SchemaChangeRecord,
  SlotId,
} from "@fluxvita/saveslot-contract-core";
import { compiledEventVersion } from "@fluxvita/saveslot-contract-core";
import { ApplyError, applyEvents, eventsOf, fold, internalDetailOf } from "../apply/index.ts";
import { filledBySwitch } from "../derive/index.ts";
import { appendOperation, type EffectSlot, type NewEvent, readTail } from "../log/index.ts";
import { itemVer } from "../pending/index.ts";
import { formerVersions, ruleTextsOf, visibleSlots } from "../read/index.ts";
import { rebuildEstimate } from "../read/migration-estimate.ts";
import { restoreCount } from "../read/select.ts";
import { RULESET_VERSION } from "../rules/index.ts";
import {
  changesByName,
  compileChange,
  compiledWarnings,
  filledDocument,
  migrationCause,
  migrationItem,
  type TightenedCheck,
} from "../schema/index.ts";
import type { ReadTx, TenantStore } from "../store/ports.ts";
import { normalizeValue, todayIn } from "../write/index.ts";
import type { OpsContext } from "./context.ts";
import { randomCrockford } from "./ids.ts";
import { tightenViolations } from "./schema-checks.ts";
import {
  FillFailed,
  invalid,
  isObject,
  newDraftId,
  numbering,
  type SchemaChange,
  SchemaDraftError,
  switchFill,
  tablesToBuild,
  writtenTables,
} from "./schema-common.ts";

/** The receipt of a draft changing a slot, left pending (04-contract-types §5.3 `SchemaDraftResult`). */
export interface SchemaChangeReceipt {
  readonly draft: DraftId;
  readonly slot: string;
  readonly slot_id: SlotId;
  readonly target_sv: number;
  readonly document: Readonly<Record<string, unknown>>;
  readonly changes: readonly SchemaChange[];
  /** No `consumers`: not computed in this version. */
  readonly impact: {
    readonly rows_affected: 0;
    /** The rows each derived table the switch fills gets (04-contract «schema_draft»): applied, as
     *  filled; pending, as tried on submission, and empty when the receipt is read back. */
    readonly derived_changed: readonly { readonly table: string; readonly rows: number }[];
    /** About how long until its new version takes effect (read/migration-estimate.ts); none without a rebuild. */
    readonly estimated_seconds?: number;
  };
  readonly outcome: "applied" | "pending";
  /** `applied` and switched: the version switched to. */
  readonly sv?: number;
  /**
   * `applied` rebuilding a written table: its build as it stands now (04-contract-types
   * `SchemaDraftResult.migration`, no `item`); once switched, `sv` instead.
   */
  readonly migration?: {
    readonly target_sv: number;
    readonly state: "building" | "failed";
    readonly cause?: MigrationFailureCause;
  };
  /** `pending`: the item; this receipt counts as reading it. */
  readonly item?: { readonly id: `pi_${string}`; readonly item_ver: string };
  readonly superseded_draft?: DraftId;
  readonly replayed?: true;
  /** 04-contract-types §7 `Warning`: of the tables this draft adds. */
  readonly warnings?: readonly ReturnType<typeof compiledWarnings>[number][];
}

const newItemId = (): `pi_${string}` => `pi_${randomCrockford(16)}`;

async function compiledOf(tx: ReadTx, slot: string, sv: number): Promise<CompiledSchema> {
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v JOIN content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.sv = $2`,
    [slot, sv],
  );
  const body = r.rows[0]?.body;
  if (body == null) throw new SchemaDraftError("internal", `no version ${sv} of ${slot}`);
  return JSON.parse(body) as CompiledSchema;
}

/**
 * The receipt, from the events of the operation that submitted the draft (written and replayed
 * alike). `tried`: a pending draft's fill as tried on submission (rows per derived table ID), which
 * is not logged; a pending draft read back gives an empty `derived_changed` (04-contract
 * «schema_draft»: only in the receipt of that call).
 */
async function receiptOf(
  tx: ReadTx,
  op: number,
  replayed: boolean,
  tried?: ReadonlyMap<string, number>,
): Promise<SchemaChangeReceipt> {
  const r = await tx.query<{ type: string; path: string; body: string | null }>(
    `SELECT e.type, c.path, c.body FROM events e JOIN content c ON c.seq = e.seq
     WHERE e.op = $1 AND e.type IN ('schema.draft_submitted', 'schema.compiled', 'schema.superseded', 'item.created', 'schema.migration_started', 'write.derived')
     ORDER BY e.seq`,
    [op],
  );
  const block = (type: string, path: string) => {
    const x = r.rows.find((y) => y.type === type && y.path === path);
    return x?.body == null ? undefined : (JSON.parse(x.body) as JsonValue);
  };
  const submitted = block("schema.draft_submitted", "target") as
    | { draft_id: DraftId; base_version: number }
    | undefined;
  const document = block("schema.draft_submitted", "draft");
  const compiled = block("schema.compiled", "compiled") as unknown as CompiledSchema | undefined;
  const changes = block("schema.compiled", "changes") as unknown as
    | SchemaChangeRecord[]
    | undefined;
  const item = block("item.created", "target") as { item: `pi_${string}` } | undefined;
  const superseded = block("schema.superseded", "target") as { draft_id: DraftId } | undefined;
  const started = block("schema.migration_started", "target") as
    | { migration_id: string }
    | undefined;
  if (
    submitted === undefined ||
    document === undefined ||
    compiled === undefined ||
    changes === undefined
  )
    throw new SchemaDraftError("internal", "the draft is not in the log as written");
  const before = await compiledOf(tx, compiled.slot, submitted.base_version);
  // As of the draft's operation, so the same draft read again gives the same.
  const seconds = await rebuildEstimate(tx, before, compiled, op);
  // From the logged definition, so a replay gives the same: the warnings of the tables it adds.
  const added = new Set(
    changes.flatMap((c) =>
      c.change === "add_table" && "table" in c.target ? [c.target.table] : [],
    ),
  );
  const warnings = compiledWarnings({
    ...compiled,
    tables: compiled.tables.filter((t) => added.has(t.id)),
  });
  // Applied: the switch's `write.derived`, one per partition and so one row each (06 «schema
  // 切换时怎么填»), counted from the log so a replay gives the same; pending, or a build started
  // (filled in its switch, on the data as it is then): as tried.
  let rows: ReadonlyMap<string, number> | undefined = tried;
  if (item === undefined && started === undefined) {
    const filled = new Map<string, number>();
    for (const x of r.rows)
      if (x.type === "write.derived" && x.path === "target" && x.body != null) {
        const t = (JSON.parse(x.body) as { table: string }).table;
        filled.set(t, (filled.get(t) ?? 0) + 1);
      }
    rows = filled;
  }
  const derivedChanged =
    rows === undefined
      ? []
      : filledBySwitch(before, compiled).map((t) => ({ table: t.name, rows: rows.get(t.id) ?? 0 }));
  return {
    draft: submitted.draft_id,
    slot: before.name,
    slot_id: compiled.slot,
    target_sv: compiled.sv,
    // On the version the slot is at, as it was submitted: changed and submitted again as it is.
    document: filledDocument(document, compiled, submitted.base_version),
    changes: changesByName(changes, compiled, before),
    impact: {
      rows_affected: 0,
      derived_changed: derivedChanged,
      ...(seconds !== undefined ? { estimated_seconds: seconds } : {}),
    },
    ...(item !== undefined
      ? {
          outcome: "pending" as const,
          item: { id: item.item, item_ver: itemVer(item.item, op, await restoreCount(tx)) },
        }
      : started !== undefined
        ? {
            outcome: "applied" as const,
            ...(await buildStanding(tx, started.migration_id, compiled)),
          }
        : { outcome: "applied" as const, sv: compiled.sv }),
    ...(superseded !== undefined ? { superseded_draft: superseded.draft_id } : {}),
    ...(replayed ? { replayed: true as const } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export { receiptOf as replayChange };

/**
 * A build a draft started by the policy, as its receipt gives it now (04-contract-types
 * `SchemaDraftResult.migration`): building; failed, with its cause; switched, `sv` in its place.
 */
async function buildStanding(
  tx: ReadTx,
  migration: string,
  compiled: CompiledSchema,
): Promise<Pick<SchemaChangeReceipt, "sv" | "migration">> {
  const row = (
    await tx.query<{ state: string; draft_id: string }>(
      "SELECT state, draft_id FROM migrations WHERE id = $1",
      [migration],
    )
  ).rows[0];
  if (row?.state === "switched") return { sv: compiled.sv };
  if (row?.state === "failed") {
    const cause = await migrationCause(tx, row.draft_id);
    return {
      migration: {
        target_sv: compiled.sv,
        state: "failed",
        ...(cause !== undefined ? { cause } : {}),
      },
    };
  }
  return { migration: { target_sv: compiled.sv, state: "building" } };
}

/**
 * The draft changing an existing slot, in the caller's write transaction: `document` is an object
 * whose `base_version` is not null; the request key was looked up already (no hit).
 */
export async function draftChangeInTx(
  tx: Parameters<Parameters<TenantStore["write"]>[0]>[0],
  ctx: OpsContext,
  input: {
    readonly document: Readonly<Record<string, unknown>>;
    readonly task: string | null;
    readonly key: Readonly<Record<string, JsonValue>>;
    /** Where its effect is handed back (log/effect.ts; the restore count is the caller's). */
    readonly effect?: EffectSlot;
    /** A draft about to start a migration, in its transaction (`WriteInput.onMigrationStarting`). */
    readonly onMigrationStarting?: (migration: string) => Promise<void>;
  },
): Promise<SchemaChangeReceipt> {
  const { document } = input;
  const name = document["slot"];
  if (typeof name !== "string") throw invalid("malformed", "slot");
  const slot = (await visibleSlots(tx, ctx.visibility)).find((s) => fold(s.name) === fold(name));
  if (slot === undefined)
    throw new SchemaDraftError("not_found", `no slot ${name}`, { reason: "slot", param: "slot" });
  if (slot.tables.length !== slot.compiled.tables.length)
    throw new SchemaDraftError(
      "insufficient_scope",
      "changing a slot's schema needs every table of it in range",
      {
        required_scope: "all_slots",
      },
    );
  const current = slot.compiled;

  // In this order (04-contract «schema_draft»): the form of base_version, then a draft written on
  // another version, then a migration running; the rest is the compiler's.
  if (!Object.hasOwn(document, "base_version")) throw invalid("missing", "base_version");
  const bv = document["base_version"];
  if (typeof bv !== "number" || !Number.isSafeInteger(bv) || bv < 1)
    throw invalid("malformed", "base_version");
  if (bv !== current.sv)
    throw new SchemaDraftError("draft_outdated", "base_version is not the current version", {
      reason: "base_version",
      current_sv: current.sv,
    });
  // One change at a time (08 «状态机»): a migration still running refuses the draft.
  const migrating = await tx.query<{ draft_id: string; target_sv: unknown }>(
    "SELECT draft_id, target_sv FROM migrations WHERE slot_id = $1 AND state NOT IN ('switched', 'failed')",
    [slot.slot],
  );
  const running = migrating.rows[0];
  if (running !== undefined) {
    const item = await migrationItem(tx, running.draft_id);
    throw new SchemaDraftError("draft_outdated", "a migration of the slot is running", {
      reason: "migrating",
      current_sv: current.sv,
      migration: {
        target_sv: Number(running.target_sv),
        state: "building",
        ...(item !== undefined ? { item } : {}),
      },
    });
  }

  // The slot's policy (its `slot.policy_set`), the next version number, the names still resolvable.
  const policyRow = await tx.query<{ body: string | null; policy_version: unknown }>(
    `SELECT c.body, s.policy_version FROM slots s JOIN content c ON c.seq = s.policy_seq AND c.path = 'policy'
     WHERE s.id = $1`,
    [slot.slot],
  );
  const policy = JSON.parse(policyRow.rows[0]?.body ?? "{}") as { auto_apply?: string[] };
  const policyVersion = Number(policyRow.rows[0]?.policy_version);
  const top = await tx.query<{ sv: unknown }>(
    "SELECT max(sv) AS sv FROM schema_versions WHERE slot_id = $1",
    [slot.slot],
  );
  const targetVersion = Number(top.rows[0]?.sv) + 1;
  const former = (await formerVersions(tx, [slot.slot])).get(slot.slot) ?? [];
  const tableNames: string[] = [];
  const fieldNames = new Map<string, string[]>();
  for (const old of former) {
    for (const t of old.tables) {
      tableNames.push(t.name);
      fieldNames.set(t.id, [...(fieldNames.get(t.id) ?? []), ...t.fields.map((f) => f.name)]);
    }
  }
  const { existingSlotNames, nextTableNumber, nextFieldNumber, nextRuleNumber } =
    await numbering(tx);
  const written = await writtenTables(
    tx,
    current.tables.map((t) => t.id),
  );

  const result = compileChange({
    document,
    current,
    existingSlotNames,
    nextTableNumber,
    nextFieldNumber,
    nextRuleNumber,
    // A constant `backfill` normalized as a write normalizes a value of the field as it will be.
    constValue: (f, raw, path) => {
      if (raw === null) return { detail: { path, code: "required_missing" } };
      const r = normalizeValue(f, raw, { op: 0, name: f.name, zone: current.timezone, kept: true });
      return r.ok ? { value: r.value } : { detail: { path, code: r.detail.code as never } };
    },
    autoApply: policy.auto_apply ?? [],
    unused: () => false,
    neverWritten: (table) => !written.has(table),
    targetVersion,
    formerNames: { tables: tableNames, fields: fieldNames },
    ruleTexts: await ruleTextsOf(tx, slot.slot),
  });
  if (!result.ok) {
    const e = result.error;
    switch (e.code) {
      case "validation_failed":
        throw new SchemaDraftError("validation_failed", "the document does not compile", {
          reason: "schema",
          details: e.details,
        });
      case "invalid_argument": {
        const { code: _, reason, param, ...extra } = e;
        throw invalid(reason, param, extra);
      }
      case "not_in_this_version":
        throw new SchemaDraftError(
          "not_in_this_version",
          `${e.what ?? "this"} is not in this version`,
          {
            reason: e.reason ?? "parameter",
            param: e.param,
          },
        );
      case "field_unmatched":
        throw new SchemaDraftError(
          "field_unmatched",
          "a field of the current version is neither in the draft nor dropped",
          { fields: e.fields },
        );
      case "draft_outdated":
        throw new SchemaDraftError("draft_outdated", "base_version is not the current version", {
          reason: "base_version",
          current_sv: e.current_sv,
        });
      default:
        // A change of the first version this build does not compile yet: not in this version
        // (07 «改动分类与迁移手段», the column "The first version"), never an internal error.
        throw new SchemaDraftError("not_in_this_version", `${e.what} is not in this version`, {
          reason: "not_implemented",
          param: e.param,
        });
    }
  }
  // A draft that changes nothing: no version for it (04-contract «schema_draft»).
  if (result.changes.length === 0) throw invalid("no_change", "document");
  // Constraints tightened without a `backfill`: no position in effect may break them (07 «收紧约束»).
  const broken = await brokenBy(tx, current, slot.name, result.checks);
  if (broken.length > 0)
    throw new SchemaDraftError("validation_failed", "the document does not compile", {
      reason: "schema",
      details: broken,
    });
  // A draft every change of which the policy makes automatic takes effect without a confirmation
  // (07 «什么自动、什么不自动»). One that rebuilds a written table starts its build at once: the
  // new version takes effect at its switch, reads and writes going on meanwhile (07 «批准»; 09 §4.5:
  // `schema.confirmed` then `schema.migration_started`, no item).
  const rebuilt = new Set<string>(tablesToBuild(current, result.compiled, written));
  const decided = {
    ...result,
    outcome: result.changes.every((c) => c.auto) ? ("applied" as const) : ("pending" as const),
  };
  const migration =
    decided.outcome === "applied" && rebuilt.size > 0 ? `m_${randomCrockford(16)}` : undefined;

  // The slot's draft still awaiting confirmation, if any: its item.
  const open = await tx.query<{ id: string; body: string | null }>(
    `SELECT i.id, c.body FROM pending_items i
     JOIN events e ON e.type = 'item.created' AND e.slot = i.slot_id
     JOIN content c ON c.seq = e.seq AND c.path = 'target'
     WHERE i.slot_id = $1 AND i.type = 'schema_change' AND i.state = 'open'`,
    [slot.slot],
  );
  const older = open.rows
    .map((x) => ({ item: x.id, target: JSON.parse(x.body ?? "{}") as Record<string, unknown> }))
    .find((x) => x.target["item"] === x.item);

  const draft = newDraftId();
  const item = newItemId();
  const next = ((await readTail(tx))?.seq ?? 0) + 1;
  // The derived tables the switch fills, evaluated on the data as it is (06 «schema 切换时怎么填»):
  // a rule failing on it is the draft's (`rule_sql_rejected`, `runtime`), whether the draft applies
  // now or waits; applied now, these are the switch's derived writes, right after `schema.switched`.
  const switchedSeq = next + (older !== undefined ? 2 : 0) + 3;
  const tables = Array.isArray(document["tables"]) ? (document["tables"] as unknown[]) : [];
  const indexOf = (t: { readonly id: string; readonly name: string }) =>
    tables.findIndex(
      (x) =>
        isObject(x) &&
        (x["id"] === t.id ||
          (x["id"] === undefined &&
            typeof x["name"] === "string" &&
            fold(x["name"]) === fold(t.name))),
    );
  // A rule the switch fills that reads a field this draft adds, or gives a new type, unit or
  // precision, on a table it rebuilds:
  // not tried on submission (the values exist only once the migration builds), so not in this
  // version (04-contract «不收的改动»); the field first, the derived table in a draft after it.
  const trial = trialSchema(current, result.compiled, rebuilt);
  for (const t of filledBySwitch(current, result.compiled)) {
    const unread = t.rule.depends_on.find((d) => {
      const read = trial.tables.find((x) => x.id === d.table);
      return read?.kind === "base" && !read.fields.some((f) => f.id === d.field);
    });
    if (unread !== undefined)
      throw new SchemaDraftError(
        "not_in_this_version",
        `derived table ${t.name} reads a field this draft adds, or gives a new type, unit or precision, on a written table`,
        { reason: "not_implemented", param: `tables/${indexOf(t)}/rule/sql` },
      );
  }
  let fill: Awaited<ReturnType<typeof switchFill>>;
  try {
    fill = await switchFill(tx, current, trial, switchedSeq);
  } catch (e) {
    if (!(e instanceof FillFailed)) throw e;
    const i = indexOf(e.table);
    throw new SchemaDraftError("validation_failed", "the document does not compile", {
      reason: "schema",
      details: [{ path: `tables/${i}/rule/sql`, code: "rule_sql_rejected", sql_reason: "runtime" }],
    });
  }
  const events: NewEvent[] = [
    {
      type: "schema.draft_submitted",
      slot: slot.slot,
      blocks: {
        ctx: {
          now: ctx.now,
          today: todayIn(ctx.now, current.timezone),
          ruleset_version: RULESET_VERSION,
          policy_version: policyVersion,
        },
        ...(input.task !== null ? { task: input.task } : {}),
        ...input.key,
        target: { draft_id: draft, creates_slot: false, base_version: current.sv },
        draft: document as JsonValue,
      },
    },
  ];
  if (older !== undefined) {
    events.push(
      {
        type: "schema.superseded",
        slot: slot.slot,
        blocks: { target: { draft_id: older.target["draft"] as JsonValue, by_draft: draft } },
      },
      {
        type: "item.superseded",
        slot: slot.slot,
        blocks: {
          target: { item: older.item, reason: "draft_replaced", by_event: next + 1 },
        },
      },
    );
  }
  events.push({
    type: "schema.compiled",
    // 2 when it uses the slot's description (09 §5.5), else 1 with the bytes it always had.
    v: compiledEventVersion(result.compiled, decided.changes),
    slot: slot.slot,
    blocks: {
      target: {
        draft_id: draft,
        target_version: result.targetVersion,
        outcome: decided.outcome,
      },
      compiled: result.compiled as unknown as JsonValue,
      changes: decided.changes as unknown as JsonValue,
    },
  });
  if (migration !== undefined)
    events.push(
      {
        type: "schema.confirmed",
        slot: slot.slot,
        blocks: {
          target: { draft_id: draft, target_version: result.targetVersion, by: "auto" },
        },
      },
      {
        type: "schema.migration_started",
        slot: slot.slot,
        blocks: {
          target: {
            migration_id: migration,
            draft_id: draft,
            from_version: current.sv,
            to_version: result.targetVersion,
          },
        },
      },
    );
  else if (decided.outcome === "applied")
    events.push(
      {
        type: "schema.confirmed",
        slot: slot.slot,
        blocks: {
          target: { draft_id: draft, target_version: result.targetVersion, by: "auto" },
        },
      },
      {
        type: "schema.switched",
        slot: slot.slot,
        blocks: {
          target: {
            draft_id: draft,
            from_version: current.sv,
            to_version: result.targetVersion,
            rebuilt_tables: [],
          },
        },
      },
      ...fill.events,
    );
  else
    events.push({
      type: "item.created",
      slot: slot.slot,
      blocks: {
        target: {
          item,
          type: "schema_change",
          reason: "schema_change",
          ruleset_version: RULESET_VERSION,
          policy_version: policyVersion,
          draft,
        },
      },
    });
  if (migration !== undefined) await input.onMigrationStarting?.(migration);
  const op = await appendOperation(tx, {
    actor: ctx.actor as never,
    now: ctx.now as never,
    events,
  });
  try {
    // The partitions the fill computed are taken, not evaluated again (./schema-common.ts); a
    // build started fills in its switch.
    await applyEvents(
      tx,
      eventsOf(op),
      migration === undefined ? { recomputed: fill.recomputed } : {},
    );
  } catch (e) {
    if (e instanceof ApplyError)
      throw new SchemaDraftError("internal", "the draft could not be applied", internalDetailOf(e));
    throw e;
  }
  if (input.effect !== undefined) input.effect.effect = { effect: "appended", seq: op.op };
  const tried = new Map<string, number>();
  for (const w of fill.recomputed.values()) tried.set(w.table, (tried.get(w.table) ?? 0) + 1);
  return receiptOf(tx, next, false, tried);
}

/**
 * The version a draft's fill is tried on when submitted: as `next`, but each table the draft
 * rebuilds read through its current physical table, which holds the rows the build carries over
 * (its new one exists only once the migration switches, ./migration-build.ts), with the fields whose
 * values it holds there. The fill itself is done in the migration's switch, on the rebuilt table.
 */
function trialSchema(
  current: CompiledSchema,
  next: CompiledSchema,
  rebuilt: ReadonlySet<string>,
): CompiledSchema {
  if (rebuilt.size === 0) return next;
  return {
    ...next,
    tables: next.tables.map((t) => {
      const was = current.tables.find((x) => x.id === t.id);
      if (!rebuilt.has(t.id) || t.kind !== "base" || was?.kind !== "base") return t;
      // Read by field ID (columns are `f_<field>`): a rename, a new description or aliases, or new
      // constraints leave the values as they are; a new field, or a new type, unit or precision,
      // has its values only once the migration builds.
      const held = (f: (typeof t.fields)[number]) => {
        const x = was.fields.find((y) => y.id === f.id);
        return (
          x !== undefined &&
          x.type === f.type &&
          JSON.stringify("unit" in x ? x.unit : null) ===
            JSON.stringify("unit" in f ? f.unit : null) &&
          JSON.stringify("precision" in x ? x.precision : null) ===
            JSON.stringify("precision" in f ? f.precision : null)
        );
      };
      return { ...t, physical: was.physical, fields: t.fields.filter(held) };
    }),
  };
}

/** The findings of `backfill_required` for the checks of a draft, on the current version's tables. */
export async function brokenBy(
  tx: ReadTx,
  current: CompiledSchema,
  slotName: string,
  checks: readonly TightenedCheck[],
): Promise<{ path: string; code: "backfill_required"; rows: number; samples: unknown[] }[]> {
  const out: { path: string; code: "backfill_required"; rows: number; samples: unknown[] }[] = [];
  for (const t of current.tables) {
    if (t.kind !== "base") continue;
    const mine = checks.filter((k) => k.table === t.id);
    if (mine.length === 0) continue;
    for (const v of await tightenViolations(tx, t, `${slotName}.${t.name}`, mine))
      out.push({ path: v.path, code: "backfill_required", rows: v.rows, samples: [...v.samples] });
  }
  return out;
}
