// Apply: events → materialized state (docs/zh-CN/spec/02-architecture.md §4 `apply`;
// docs/zh-CN/spec/09-event-format.md §1.6, §5.2–§5.8, §5.12).
//
// The only implementation of how an event changes the materialized state. Each event is
//   1. parsed strictly (contract-core `parseEvent`): an invalid event stops apply, and so does one
//      whose block shapes have no checker yet;
//   2. checked for the version strings it records that the kernel must know (`ctx.ruleset_version`,
//      a compiled definition's `rsql`);
//   3. given what its plan reads from the state (`readInputs`: the compiled definition a switch
//      goes to, the item an item event updates, the row a base write settles), read in the
//      caller's transaction;
//   4. turned into changes (`planEvent`, pure) and written in the caller's transaction.
// A type, or a form of one, without an implementation stops apply with an internal error; it is
// never skipped, since skipping would leave the state silently behind the log.
//
// Applied so far: the tenant and principal events; the path that creates a slot (./schema.ts);
// `source.recorded`; the request key index of head events; the pending item events (./items.ts);
// `write.base` (./write-base.ts: the source table, "reverted" registrations, the row settled from
// all its items into the business and version tables); the block dependency index of every
// event applied; `write.derived` (./derived.ts: the partition recomputed and checked, the derived
// row, `partitions`, `derived_reads`). `write.head` changes nothing else in this phase (§5.7: its
// other blocks are read by timeline, replayed receipts, deletion replay and audit). Not yet:
// deletion.

import {
  type CompiledBaseTable,
  type CompiledSchema,
  canonicalize,
  type EventType,
  isId,
  type JsonValue,
  parseEvent,
  type Seq,
  wholeSlotTarget,
} from "@fluxvita/saveslot-contract-core";
import type { BlockState, PreparedOperation } from "../log/index.ts";
import { clearBlocks, clearSlotBlocks, readEvents, readMetaBlocks } from "../log/log.ts";
import {
  type DerivedRow,
  derivedLayout,
  evaluateRule,
  evaluating,
  type RecomputedPartition,
  RuleEvaluationError,
} from "../rules/index.ts";
import { isKnownLiteralChecker, isKnownRulesetVersion } from "../rules/version.ts";
import { CONTRIBUTION, touchedByDeletion } from "../store/erased.ts";
import { physical } from "../store/layout.ts";
import type { ReadTx, SqlValue, Tx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { givesItemsAgain, rowNamedBy } from "../store/restating.ts";
import { type RestorePoint, restorePoint } from "../store/restore-point.ts";
import { SEVERAL_SHAPE_OPERATIONS, severalShapeWithout } from "../store/several-slots-shape.ts";
import { letReaderRead } from "../store/sql-reader.ts";
import {
  type ActivityEvent,
  TableActivityWriter,
  tableActivityOf,
} from "../store/table-activity.ts";
import { lastVerSql } from "../store/version-ops.ts";
import { confirmationHash, confirmedChecksums } from "./confirmation.ts";
import {
  type CancellationInput,
  type DeletionInput,
  type DeletionRow,
  type ExecutionInput,
  planDeletionCancelled,
  planDeletionConfirmed,
  planDeletionExecuted,
  planSlotTombstone,
  type SlotTombstoneInput,
  type StoredItem,
} from "./deletion.ts";
import { deletionMetadata, deletionVersion, PREMISE_TIME } from "./deletion-version.ts";
import { canonicalKeyFault, type DerivedInput, planDerived } from "./derived.ts";
import {
  type ClearedStretches,
  clearedStretches,
  refreshAfter,
  stretchAt,
} from "./derived-ahead.ts";
import {
  entityKeysAfterClear,
  KeyConversionError,
  keyVersionsOf,
  setEntityKeys,
  setEntityLastVer,
} from "./entity-keys.ts";
import { eraseRetiredIn, eraseStretchIn } from "./erase.ts";
import { filledStretches, fillingSwitches, rowConstants } from "./fills.ts";
import type { FreshRows, SlotVersions } from "./fresh-rows.ts";
import { flagOf, type ItemInput, planItem } from "./items.ts";
import {
  currentSchema,
  LeftBehind,
  leftBySwitch,
  noteComputed,
  type PassedGroup,
} from "./left-behind.ts";
import { definitionsSettling, type Listings, listingsBefore } from "./loosened.ts";
import {
  ApplyError,
  type BlockDepRow,
  type Change,
  type PhysicalTable,
  type PrincipalRow,
  RebuildFailed,
} from "./model.ts";
import { checkCitedOnce, checkOlderSources } from "./older-sources.ts";
import { checkPageSources } from "./page-action.ts";
import { checkPremiseChanges } from "./premise-changes.ts";
import {
  type CoveredEvent,
  type OpPremise,
  planBasePremises,
  planHeadPremises,
  planPremiseChanged,
} from "./premises.ts";
import {
  planRebuildRow,
  RebuildError,
  type RebuildSpec,
  rebuildRows,
  tableChecksum,
} from "./rebuild.ts";
import { countTaken, recheckRecomputed, takeRecomputed } from "./recomputed.ts";
import { planResettled, type ResettledRow, readResettled, withValues } from "./resettle.ts";
import { constsOf, givesContent, rowItems } from "./row-items.ts";
import {
  dropAllVersions,
  type MigrationInput,
  planSchema,
  type RemoveInput,
  type SlotInput,
  type SwitchInput,
} from "./schema.ts";
import type { SettleItem } from "./settle.ts";
import {
  contentThrough,
  itemsInShape,
  lastTable,
  mapsBetween,
  rebuildsOf,
  type SlotVersion,
  slotVersions,
  versionAt,
} from "./shapes.ts";
import { clearedSinceSwitch, type UncheckedRebuild } from "./unchecked-rebuilds.ts";
import { type OpenCell, planWriteBase, storedValid, type WriteBaseInput } from "./write-base.ts";

export type { ItemInput } from "./items.ts";
export * from "./model.ts";
export {
  baseTableDdl,
  type MigrationInput,
  rebuilds,
  type SlotInput,
  type SwitchInput,
} from "./schema.ts";
export type { OpenCell, WriteBaseInput } from "./write-base.ts";

/** One event as apply reads it: the header and the blocks by path, present or removed. */
export interface ApplyEvent {
  readonly seq: Seq;
  readonly header: Readonly<Record<string, JsonValue>>;
  readonly blocks: ReadonlyMap<string, BlockState>;
}

/** What a plan reads from the materialized state, read by the caller (`readInputs`). */
export interface PlanInputs {
  readonly switchTo?: SwitchInput;
  readonly slot?: SlotInput;
  readonly remove?: RemoveInput;
  readonly migration?: MigrationInput;
  readonly item?: ItemInput;
  readonly writeBase?: WriteBaseInput;
  /** A `write.base`'s op's premise declarations (§5.7), from `premise_decls`. */
  readonly premises?: readonly OpPremise[];
  /** A `write.head`'s `premise_covers`: the events they name, as the log has them. */
  readonly covered?: ReadonlyMap<Seq, CoveredEvent>;
  /** The restore count and point in force at a write head with premises (04-contract §15). */
  readonly restoreAt?: Pick<RestorePoint, "restoreCount" | "point">;
  readonly derived?: DerivedInput;
  /** A `deletion.confirmed`: the rows it touches. */
  readonly deletion?: DeletionInput;
  /** A `deletion.cancelled`: the rows it touches, the deletion it cancels, the items it puts back. */
  readonly cancellation?: CancellationInput;
  /** A `deletion.executed`: the deletion it carries out and what its blocks gave. */
  readonly execution?: ExecutionInput;
  /** A whole slot's tombstone: the slot's tables and their drops (09 §5.9 «Deleting a whole slot»). */
  readonly slotTombstone?: SlotTombstoneInput;
  /** A `values.resettled`: the rows it lists. */
  readonly resettled?: readonly ResettledRow[];
}

/** The events of an operation just appended, for apply in the same transaction. */
export function eventsOf(op: PreparedOperation): ApplyEvent[] {
  return op.events.map((e) => ({
    seq: e.seq,
    header: JSON.parse(e.header) as Record<string, JsonValue>,
    blocks: new Map(
      e.blocks.map((b): [string, BlockState] => [
        b.path,
        { state: "present", value: JSON.parse(b.body) as JsonValue },
      ]),
    ),
  }));
}

type Obj = Readonly<Record<string, JsonValue>>;

interface Parsed {
  readonly type: EventType;
  readonly present: Obj;
  readonly paths: readonly string[];
}

/** Parses an event and checks the versions it records. Pure; throws {@link ApplyError}. */
function parsed(ev: ApplyEvent): Parsed {
  // Without a prototype: a block at path `__proto__` is then an ordinary key that `parseEvent`
  // checks like any other, not a change of the object's prototype.
  const present: Record<string, JsonValue> = Object.create(null);
  const removed: string[] = [];
  for (const [path, b] of ev.blocks) {
    if (b.state === "present") present[path] = b.value;
    else removed.push(path);
  }
  const r = parseEvent(ev.header, present, removed);
  // A format version newer than this kernel knows is a log a newer kernel wrote, as is a version
  // string below (09 §1.6): `unknown_version`, apart from a malformed event.
  if (!r.ok && r.kind === "unknown_version") {
    throw new ApplyError(
      "unknown_version",
      ev.seq,
      `unknown format version ${String(ev.header["v"])}`,
    );
  }
  if (!r.ok) throw new ApplyError("invalid", ev.seq, `invalid event: ${r.issues.join("; ")}`);
  const ctx = present["ctx"] as Obj | undefined;
  if (ctx !== undefined && !isKnownRulesetVersion(ctx["ruleset_version"] as number)) {
    throw new ApplyError(
      "unknown_version",
      ev.seq,
      `unknown ruleset_version ${String(ctx["ruleset_version"])}`,
    );
  }
  // The literal checks were recorded by a checker of this version: one this kernel does not know
  // is not a recorded result it can stand by (09 §1.6).
  const checker = ctx?.["literal_checker"];
  if (typeof checker === "string" && !isKnownLiteralChecker(checker)) {
    throw new ApplyError("unknown_version", ev.seq, `unknown literal_checker ${checker}`);
  }
  return { type: r.type, present, paths: [...ev.blocks.keys()] };
}

/** The paths of an event's blocks a deletion cleared. */
const removedOf = (ev: ApplyEvent): ReadonlySet<string> =>
  new Set([...ev.blocks].filter(([, b]) => b.state !== "present").map(([path]) => path));

/** Parses, checks versions and returns the changes of one event. Pure; throws {@link ApplyError}. */
export function planEvent(ev: ApplyEvent, inputs: PlanInputs = {}): Change[] {
  const { type, present, paths } = parsed(ev);
  const block = (path: string) => present[path] as Obj;
  const op = (ev.header["op"] as Seq | undefined) ?? ev.seq;
  const slot = ev.header["slot"] as string | undefined;
  const changes =
    planPrincipals(type, ev, block, present) ??
    planSchema(type, ev.seq, slot, block, inputs, op, present) ??
    planItem(type, ev.seq, op, slot, present, paths, inputs) ??
    planBase(type, ev.seq, op, present, inputs, removedOf(ev)) ??
    (type === "write.derived"
      ? planDerived(ev.seq, op, present, removedOf(ev), inputs.derived)
      : undefined) ??
    (type === "deletion.confirmed"
      ? planDeletionConfirmed(ev.seq, present, inputs.deletion ?? { rows: [] }, slot)
      : undefined) ??
    (type === "deletion.executed" && wholeSlotTarget(type, present["target"] as never)
      ? planSlotTombstone(
          ev.seq,
          slot,
          present,
          inputs.slotTombstone ??
            (() => {
              throw new ApplyError("inconsistent", ev.seq, "no slot read for the tombstone");
            })(),
        )
      : undefined) ??
    (type === "deletion.cancelled"
      ? planDeletionCancelled(
          ev.seq,
          present,
          inputs.cancellation ??
            (() => {
              throw new ApplyError("inconsistent", ev.seq, "no deletion to cancel");
            })(),
        )
      : undefined) ??
    (type === "deletion.executed"
      ? planDeletionExecuted(
          ev.seq,
          present,
          inputs.execution ??
            (() => {
              throw new ApplyError("inconsistent", ev.seq, "no deletion to carry out");
            })(),
        )
      : undefined) ??
    (type === "values.resettled" ? planResettled(ev.seq, inputs.resettled ?? []) : undefined) ??
    planOther(type, ev.seq, op, slot, ev.header["actor"] as string, block, present, inputs);
  if (changes === undefined) {
    throw new ApplyError("not_implemented", ev.seq, `apply of ${type} is not implemented yet`);
  }
  const deps = blockDeps(ev.seq, present);
  if (deps.length > 0) changes.push({ kind: "block_deps", rows: deps });
  // §5.1: a head event's request key or explicit idempotency key now names this operation.
  const key = (present["request_key"] ?? present["idempotency"]) as Obj | undefined;
  if (key === undefined) return changes;
  return [
    ...changes,
    {
      kind: "request_key",
      key: key["key"] as string,
      op,
      at: ev.header["at"] as string,
      fingerprint: (key["fingerprint"] as string | undefined) ?? null,
    },
  ];
}

/** A contribution reference (§3.5): `{event, field, k}` or `{event, existence}`. */
function depOf(r: Obj): { dep_event: Seq; dep_field: string; dep_k: number } {
  return "existence" in r
    ? { dep_event: r["event"] as Seq, dep_field: "existence", dep_k: r["existence"] as number }
    : { dep_event: r["event"] as Seq, dep_field: r["field"] as string, dep_k: r["k"] as number };
}

/**
 * The block dependency index of an event (§5.12 «the block dependency index», §3.5): each present data block's
 * `deps`; the `carried` contributions of `sources/*` entries, and of the `sources` in a deletion
 * event's `results/…` and `restated/<k>`; the item a `restated/<k>` restates. Removed blocks
 * depend on nothing.
 */
export function blockDeps(seq: Seq, present: Obj): BlockDepRow[] {
  const out: BlockDepRow[] = [];
  for (const path of Object.keys(present).sort()) {
    const v = present[path];
    const refs: { ref: Obj; kind: "deps" | "carried" }[] = [];
    const deps =
      v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj)["deps"] : undefined;
    if (Array.isArray(deps)) for (const r of deps as Obj[]) refs.push({ ref: r, kind: "deps" });
    if (path.startsWith("sources/") && Array.isArray(v)) {
      for (const e of v as Obj[]) {
        if (e["carried"] !== undefined) refs.push({ ref: e["carried"] as Obj, kind: "carried" });
      }
    }
    // A deletion event's results and restatements (09 §5.9): what their `sources` carry (an event
    // or timeless table's result has no `deps`), and the item a restatement restates (the block
    // goes when that item is deleted or restated again).
    if (/^(results\/\d+\/fields\/|restated\/)/.test(path) && v !== null && typeof v === "object") {
      const o = v as Obj;
      for (const e of (Array.isArray(o["sources"]) ? o["sources"] : []) as Obj[]) {
        if (e["carried"] !== undefined) refs.push({ ref: e["carried"] as Obj, kind: "carried" });
      }
      if (path.startsWith("restated/")) refs.push({ ref: o, kind: "deps" });
    }
    refs.forEach(({ ref, kind }, n) => {
      out.push({ seq, path, n, ...depOf(ref), dep_kind: kind });
    });
  }
  return out;
}

function planPrincipals(
  type: EventType,
  ev: ApplyEvent,
  block: (path: string) => Obj,
  present: Obj,
): Change[] | undefined {
  const seq = ev.seq;
  const actor = ev.header["actor"] as string;
  const base = { name: null, scopes: null, slots: null, via: null, client: null, issuer: null };
  const nameOf = () => (present["name"] === undefined ? null : (block("name")["name"] as string));
  switch (type) {
    // §5.2: the two principals of a new tenant, and the current tenant ID.
    case "tenant.genesis": {
      const user = block("user")["principal"] as string;
      return [
        { kind: "tenant_id", tenant_id: block("tenant")["tenant_id"] as string },
        {
          kind: "principal_insert",
          row: { ...base, id: user, kind: "user", state: "active", registered_seq: seq },
        },
        {
          kind: "principal_insert",
          row: { ...base, id: "system", kind: "system", state: "active", registered_seq: seq },
        },
      ];
    }
    // §5.2: every user and connection registered before the import and still active is disabled
    // (`system` aside; a revoked one stays revoked); the importing user is registered and active, also when the imported log registered
    // them (a user importing their own export); the current tenant ID is the target's. The current
    // restore count is the header's (`restoreCount` in write/reads.ts reads it from there).
    case "tenant.imported": {
      const user = block("user")["principal"] as string;
      return [
        { kind: "tenant_id", tenant_id: block("tenant")["tenant_id"] as string },
        { kind: "principals_disable" },
        {
          kind: "principal_import_user",
          row: { ...base, id: user, kind: "user", state: "active", registered_seq: seq },
        },
      ];
    }
    // §5.2: a restore changes nothing in the materialized state; the current restore count is the
    // latest restore or import event's header's (store/restore-point.ts reads it from there).
    case "tenant.restored":
      return [];
    // §5.3
    case "principal.registered": {
      const p = block("principal");
      const row: PrincipalRow = {
        id: p["principal"] as string,
        kind: p["kind"] as "connection" | "member",
        name: nameOf(),
        scopes: canonicalize(p["scopes"] as JsonValue),
        slots: p["slots"] === undefined ? null : canonicalize(p["slots"] as JsonValue),
        via: (p["via"] as string | undefined) ?? null,
        client: (p["client"] as string | undefined) ?? null,
        state: "active",
        registered_seq: seq,
        issuer: p["kind"] === "connection" ? actor : null,
      };
      return [{ kind: "principal_insert", row }];
    }
    case "principal.renamed":
      return [
        { kind: "principal_rename", id: block("principal")["principal"] as string, name: nameOf() },
      ];
    case "principal.revoked":
      return [
        {
          kind: "principal_revoke",
          id: block("principal")["principal"] as string,
          actor,
          accountDeleted: ev.header["trigger"] === "account_deleted",
        },
      ];
    case "principal.scope_changed": {
      const p = block("principal");
      return [
        {
          kind: "principal_scope_change",
          id: p["principal"] as string,
          scopes: canonicalize(p["scopes"] as JsonValue),
          slots: p["slots"] === undefined ? null : canonicalize(p["slots"] as JsonValue),
        },
      ];
    }
    default:
      return undefined;
  }
}

function planBase(
  type: EventType,
  seq: Seq,
  op: Seq,
  present: Obj,
  inputs: PlanInputs,
  removed: ReadonlySet<string> = new Set(),
): Change[] | undefined {
  if (type !== "write.base") return undefined;
  if (inputs.writeBase === undefined) {
    throw new ApplyError("inconsistent", seq, "no table to write to");
  }
  return [
    ...planWriteBase(seq, op, present, inputs.writeBase, removed),
    ...planBasePremises(seq, op, present, inputs.premises ?? [], removed),
  ];
}

function planOther(
  type: EventType,
  seq: Seq,
  op: Seq,
  slot: string | undefined,
  actor: string,
  block: (path: string) => Obj,
  present: Obj,
  inputs: PlanInputs,
): Change[] | undefined {
  switch (type) {
    // §5.6: the source is registered. (Its full-text index comes with the read path.)
    case "source.recorded": {
      const t = block("target");
      return [
        {
          kind: "source",
          seq,
          source_id: t["source_id"] as string,
          source_kind: t["kind"] as string,
          level: t["level"] as string,
          slot: slot as string,
        },
      ];
    }
    // §5.7: its premise declarations and what they cover; its request key is added by the caller.
    case "write.head": {
      // A key transferred (`key_from`) is moved by the op's `write.base`, which reads it here.
      return planHeadPremises(seq, actor, present, inputs.covered ?? new Map(), inputs.restoreAt);
    }
    case "premise.changed":
      return planPremiseChanged(op, present);
    default:
      return undefined;
  }
}

// --- what a plan reads -------------------------------------------------------------------------

/**
 * How long a live removal's drop of a slot's tables waits in all for the reads using them, other
 * processes' included (02-architecture §7 «Dropping a table waits a bounded time»): past it the removal is given up, nothing
 * changed. The store times it (`Tx.execBounded`); the kernel reads no clock (K7).
 */
export const DROP_WAIT_MS = 5_000;

const UPDATES_ITEM = new Set(["item.merged", "item.refreshed", "item.superseded", "item.resolved"]);

/** Reads, in the caller's transaction, what the plan of a parsed event needs from the state. */
async function readInputs(
  tx: ReadTx,
  ev: ApplyEvent,
  p: Parsed,
  opts: ApplyOptions = {},
  fresh = false,
): Promise<PlanInputs> {
  if (p.type === "schema.migration_started") {
    // The definitions of the two versions, and whether the ID is taken.
    const t = p.present["target"] as Obj;
    const r = await tx.query<{ sv: unknown; body: string | null }>(
      `SELECT v.sv, c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.slot_id = $1 AND v.sv IN ($2, $3)`,
      [ev.header["slot"] as string, t["from_version"] as number, t["to_version"] as number],
    );
    const of = (sv: unknown) => {
      const body = r.rows.find((x) => Number(x.sv) === sv)?.body;
      return body == null ? undefined : (JSON.parse(body) as CompiledSchema);
    };
    const from = of(t["from_version"]);
    const to = of(t["to_version"]);
    const taken = await tx.query("SELECT 1 FROM migrations WHERE id = $1", [
      t["migration_id"] as string,
    ]);
    return {
      migration: {
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
        idTaken: taken.rows.length > 0,
      },
    };
  }
  if (p.type === "schema.switched") {
    // The definition switched to: the slot's `schema.compiled` of this draft and version.
    const t = p.present["target"] as Obj;
    const rows = await tx.query<{ seq: unknown; path: string; body: string | null }>(
      `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.slot = $1 AND e.type = 'schema.compiled' AND e.seq < $2
         AND c.path IN ('target', 'compiled', 'changes') ORDER BY c.seq, c.path COLLATE "C"`,
      [ev.header["slot"] as string, ev.seq],
    );
    const bySeq = new Map<number, Record<string, JsonValue>>();
    for (const r of rows.rows) {
      const m = bySeq.get(Number(r.seq)) ?? {};
      bySeq.set(Number(r.seq), m);
      if (r.body !== null) m[r.path] = JSON.parse(r.body) as JsonValue;
    }
    let switchTo: SwitchInput | undefined;
    for (const [seq, b] of bySeq) {
      const target = b["target"] as Obj | undefined;
      if (
        target?.["draft_id"] === t["draft_id"] &&
        target?.["target_version"] === t["to_version"] &&
        b["compiled"] !== undefined
      ) {
        switchTo = {
          seq,
          compiled: b["compiled"] as unknown as CompiledSchema,
          ...(Array.isArray(b["changes"])
            ? { changes: b["changes"] as unknown as SwitchInput["changes"] & object }
            : {}),
        };
      }
    }
    // A switch from an earlier version: that version's definition, the slot's current one.
    if (switchTo !== undefined && "from_version" in t) {
      const f = await tx.query<{ body: string | null }>(
        `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
         WHERE v.slot_id = $1 AND v.sv = $2`,
        [ev.header["slot"] as string, t["from_version"] as number],
      );
      const body = f.rows[0]?.body;
      if (body != null) switchTo = { ...switchTo, from: JSON.parse(body) as CompiledSchema };
    }
    // The slot as it is, and the table IDs the tenant already uses.
    const slotRow = await tx.query<{ current_sv: unknown; policy_seq: unknown }>(
      "SELECT current_sv, policy_seq FROM slots WHERE id = $1",
      [ev.header["slot"] as string],
    );
    const used = await tx.query<{ table_id: string }>("SELECT DISTINCT table_id FROM catalog");
    const others = await tx.query<{ name: string }>("SELECT name FROM slots WHERE id <> $1", [
      ev.header["slot"] as string,
    ]);
    const row = slotRow.rows[0];
    const slot =
      row === undefined
        ? undefined
        : {
            currentSv: row.current_sv === null ? null : Number(row.current_sv),
            policySeq: row.policy_seq === null ? null : Number(row.policy_seq),
            tables: new Set(used.rows.map((r) => r.table_id)),
            otherNames: others.rows.map((r) => r.name),
          };
    return {
      ...(switchTo !== undefined ? { switchTo } : {}),
      ...(slot !== undefined ? { slot } : {}),
    };
  }
  if (p.type === "slot.removed") {
    // The slot as it is, and its current version's compiled definition.
    const r = await tx.query<{ current_sv: unknown; body: string | null }>(
      `SELECT s.current_sv, c.body FROM slots s
       LEFT JOIN schema_versions v ON v.slot_id = s.id AND v.sv = s.current_sv
       LEFT JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE s.id = $1`,
      [ev.header["slot"] as string],
    );
    const row = r.rows[0];
    if (row === undefined) return {};
    return {
      remove: {
        currentSv: row.current_sv === null ? null : Number(row.current_sv),
        compiled: row.body === null ? undefined : (JSON.parse(row.body) as CompiledSchema),
      },
    };
  }
  if (p.type === "write.head") {
    // The events `premise_covers` names: in the log already, a later event of this operation
    // included (an operation's events are appended before any is applied).
    const seqs = new Set<number>();
    for (const [path, v] of Object.entries(p.present))
      if (/^ops\/\d+\/premise_covers$/.test(path))
        for (const r of v as readonly Obj[]) seqs.add(r["event"] as number);
    // Where a premise's ver reads goes by the restore point in force at this event (§5.7 `since`).
    const declares = Object.keys(p.present).some((path) => /^ops\/\d+\/premises\/\d+$/.test(path));
    const at = declares ? { restoreAt: await restorePoint(tx, { before: ev.seq }) } : {};
    if (seqs.size === 0) return at;
    const list = [...seqs];
    const params = list.map((_, k) => `$${k + 1}`).join(", ");
    const evs = await tx.query<{
      seq: unknown;
      op: unknown;
      type: string;
      target_row: string | null;
    }>(`SELECT seq, op, type, target_row FROM log_events WHERE seq IN (${params})`, list);
    const blocks = await tx.query<{ seq: unknown; path: string; body: string | null }>(
      `SELECT seq, path, body FROM ${rawContentOf("$1")} c`,
      [list] as never,
    );
    const covered = new Map<Seq, CoveredEvent>();
    const paths = new Map<number, Set<string>>();
    const opIndex = new Map<number, number>();
    for (const b of blocks.rows) {
      const n = Number(b.seq);
      paths.set(n, (paths.get(n) ?? new Set<string>()).add(b.path));
      if (b.path === "target" && b.body !== null) {
        const i = (JSON.parse(b.body) as { op_index?: unknown }).op_index;
        if (typeof i === "number") opIndex.set(n, i);
      }
    }
    for (const e of evs.rows) {
      const n = Number(e.seq);
      covered.set(n as Seq, {
        op: Number(e.op) as Seq,
        type: e.type,
        row: e.target_row,
        opIndex: opIndex.get(n) ?? null,
        items: paths.get(n) ?? new Set<string>(),
      });
    }
    return { covered, ...at };
  }
  if (p.type === "write.base") {
    const op = ev.header["op"] as Seq;
    const i = (p.present["target"] as Obj)["op_index"];
    // `premise_decls` rows of (op, i) come from the head's `ops/<i>/premises/<j>` blocks alone
    // (./premises.ts). In a live write the head was appended in this call, every block of it
    // readable: with none of them, the op declares nothing and there is nothing to read.
    const head = opts.fresh === undefined ? undefined : await headOf(tx, op);
    const declares =
      head === undefined ||
      Object.keys(head.present).some((path) => path.startsWith(`ops/${String(i)}/premises/`));
    const decls = declares
      ? await tx.query<{ decl_index: unknown; target_row: string }>(
          `SELECT decl_index, target_row FROM premise_decls WHERE op = $1 AND op_index = $2
           ORDER BY decl_index`,
          [op, i as number],
        )
      : { rows: [] };
    return {
      writeBase: await readRow(tx, ev, p, opts.fresh, fresh),
      premises: decls.rows.map((r) => ({
        decl_index: Number(r.decl_index),
        target_row: r.target_row,
      })),
    };
  }
  if (p.type === "deletion.confirmed" && (p.present["target"] as Obj)["kind"] === "slot") return {};
  if (p.type === "deletion.executed" && wholeSlotTarget(p.type, p.present["target"] as never))
    return { slotTombstone: await readSlotTombstone(tx, ev.header["slot"] as string) };
  if (p.type === "deletion.confirmed") {
    const asInBlocks = await checkVersion(tx, ev, p.type, [p.present]);
    const deletion = await readDeletion(tx, ev, p, undefined, asInBlocks);
    return {
      deletion: {
        ...deletion,
        retiredDerived: await retiredDerivedOf(
          tx,
          ev.header["slot"] as string,
          new Set(deletion.rows.map((r) => r.table.id as string)),
        ),
      },
    };
  }
  if (p.type === "deletion.cancelled") return { cancellation: await readCancellation(tx, ev, p) };
  if (p.type === "deletion.executed") return { execution: await readExecution(tx, ev, p) };
  if (p.type === "write.derived") {
    const derived = await readDerived(tx, ev, p, opts);
    return derived === undefined ? {} : { derived };
  }
  if (p.type === "values.resettled")
    return {
      resettled: await readResettled(tx, ev.seq, ev.header["slot"] as string, p.present, cellsOf),
    };
  if (p.type === "premise.changed") {
    // At `v` = 1 it says nothing of an earlier operation, and is applied as it always was.
    if (ev.header["v"] !== 1) await checkPremiseChanges(tx, ev, p.present);
    return {};
  }
  if (UPDATES_ITEM.has(p.type)) {
    const id = (p.present["target"] as Obj)["item"] as string;
    const r = await tx.query<{ state: string; next: unknown }>(
      `SELECT state, (SELECT COALESCE(MAX(n) + 1, 0) FROM pending_entries WHERE item_id = $1) AS next
       FROM pending_items WHERE id = $1`,
      [id],
    );
    const row = r.rows[0];
    if (row === undefined) return {};
    const confirmation =
      p.type === "item.resolved" ? confirmationHash(await confirmedChecksums(tx, id)) : undefined;
    return {
      item: {
        state: row.state,
        nextEntry: Number(row.next),
        ...(confirmation !== undefined ? { confirmation } : {}),
      },
    };
  }
  return {};
}

/** What the plan of a `write.derived` reads: the slot's definition, the partition, recomputed. */
async function readDerived(
  tx: ReadTx,
  ev: ApplyEvent,
  p: Parsed,
  opts: ApplyOptions,
): Promise<DerivedInput | undefined> {
  const given = opts.recomputed;
  const slot = ev.header["slot"] as string;
  const cur = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.state = 'current'`,
    [slot],
  );
  const body = cur.rows[0]?.body;
  if (body === undefined || body === null) return undefined;
  const schema = JSON.parse(body) as CompiledSchema;
  const target = p.present["target"] as Obj;
  const tableId = target["table"] as string;
  const partition = target["partition"] as string;
  const table = schema.tables.find((t) => t.id === tableId);
  if (table === undefined || table.kind !== "derived") return undefined;

  const reg = await tx.query<{ group_key: string | null }>(
    "SELECT group_key FROM partitions WHERE derived_table_id = $1 AND partition_id = $2",
    [tableId, partition],
  );
  const registered = reg.rows[0] === undefined ? undefined : { groupKey: reg.rows[0].group_key };
  const keyBlock = p.present["key"] as Obj | undefined;
  // A key block in the canonical form of the key fields' types, or nothing is looked up with it.
  const keyFault =
    keyBlock === undefined ? undefined : canonicalKeyFault(table, keyBlock["values"] as JsonValue);
  let keyTakenBy: string | undefined;
  let idTakenBy: string | undefined;
  if (keyBlock !== undefined && keyFault === undefined) {
    const taken = await tx.query<{ partition_id: string }>(
      "SELECT partition_id FROM partitions WHERE derived_table_id = $1 AND group_key = $2",
      [tableId, canonicalize(keyBlock["values"] as JsonValue)],
    );
    keyTakenBy = taken.rows[0]?.partition_id;
    // partition_id is unique in the tenant (01-objects «How identifiers are written»), not only in its table.
    const other = await tx.query<{ derived_table_id: string }>(
      "SELECT derived_table_id FROM partitions WHERE partition_id = $1 AND derived_table_id <> $2",
      [partition, tableId],
    );
    idTakenBy = other.rows[0]?.derived_table_id;
  }
  const physical = table.physical.table;
  const ex = await tx.query(`SELECT 1 FROM "${physical}" WHERE partition_id = $1`, [partition]);
  const exists = ex.rows.length > 0;

  // The key to recompute with: the event's, or the one registered.
  const key =
    keyBlock !== undefined
      ? (keyBlock["values"] as readonly FieldValueOf[])
      : registered?.groupKey != null
        ? (JSON.parse(registered.groupKey) as readonly FieldValueOf[])
        : undefined;
  const e = key === undefined ? undefined : evaluateRule(schema, table.id);
  // Within a stretch of a replay (09-event-format «A stretch of a replay whose content is
  // removed»). A write that gives a result has a `checksum`, which every deletion that takes a
  // contribution it read lists: it rests on what is gone when that block is. One that emptied its
  // partition has none, and is left to the end as well.
  const at =
    opts.clearedStretches === undefined || e === undefined
      ? undefined
      : stretchAt(opts.clearedStretches, e.base, ev.seq, ev.header["op"] as Seq);
  const deferred = at === "within" && (target["emptied"] === true || removedOf(ev).has("checksum"));
  let recomputed: DerivedInput["recomputed"];
  if (keyFault !== undefined) recomputed = { error: keyFault };
  // No group key (planDerived's `noGroupKey`): its `key` block removed, or the mapping cleared.
  // The group has no content left in the state the log gives: no rows, recomputing nothing.
  else if (
    key === undefined &&
    (registered === undefined ? removedOf(ev).has("key") : registered.groupKey === null)
  )
    recomputed = { rows: [] };
  else if (key !== undefined && e !== undefined && !deferred) {
    if (key.length !== (table.rule.scope.kind === "tenant" ? 0 : table.rule.scope.key.length)) {
      recomputed = { error: `a key of ${key.length} values` };
    } else {
      // The live write's own recomputation of this partition, on this same state, when it may be
      // taken (./recomputed.ts); anything else is recomputed here.
      const taken = takeRecomputed(
        schema,
        table,
        given?.get(partition),
        key as unknown as JsonValue,
      );
      if (taken !== undefined) countTaken();
      if (taken !== undefined && !recheckRecomputed()) recomputed = { rows: taken.rows };
      else {
        // Only the evaluation (its query and decoding) failing on the data is the recomputation's
        // error; reading the derived table or its partitions above fails as it does.
        // A deletion that could not be refused, or a cancellation, empties a group the rule fails on
        // (09 §5.7): here too it has no row. A failed statement is undone for that, and only then.
        const mayFail = target["emptied"] === true && (await undoes(tx, ev.header["op"] as Seq));
        try {
          if (mayFail) await tx.query("SAVEPOINT emptied_group");
          const q = e.partition(key);
          const rows = await evaluating(async () => {
            const out: DerivedRow[] = [];
            for (const r of (await tx.query<Record<string, unknown>>(q.sql, q.params)).rows) {
              const d = e.decode(r);
              if (d !== undefined) out.push(d);
            }
            return out;
          });
          recomputed = { rows };
        } catch (x) {
          if (!(x instanceof RuleEvaluationError)) throw x;
          if (mayFail) await tx.query("ROLLBACK TO SAVEPOINT emptied_group");
          recomputed = mayFail ? { rows: [] } : { error: x.message };
        }
        if (mayFail) await tx.query("RELEASE SAVEPOINT emptied_group");
        if (taken !== undefined && !sameRows(taken.rows, recomputed)) {
          throw new ApplyError(
            "inconsistent",
            ev.seq,
            `partition ${partition}: the write's recomputation is not apply's`,
          );
        }
      }
    }
  }
  // Whether the `key` block holding the partition's mapping before this event is one a pending
  // deletion lists (09 §5.7): a write with rows again then registers it anew.
  const heldPending =
    registered !== undefined && keyBlock !== undefined
      ? (
          await tx.query(
            `SELECT 1 FROM (
               SELECT d.derived_seq FROM derived_reads d
               JOIN log_content c ON c.seq = d.derived_seq AND c.path = 'key'
               WHERE d.partition_id = $1 AND d.derived_seq < $2
               ORDER BY d.derived_seq DESC LIMIT 1
             ) h
             WHERE EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = h.derived_seq AND p.path = 'key')`,
            [partition, ev.seq],
          )
        ).rows.length > 0
      : false;
  return {
    schema,
    registered,
    keyTakenBy,
    ...(idTakenBy !== undefined ? { idTakenBy } : {}),
    recomputed,
    exists,
    heldPending,
    deferred,
    rowUnknown: at === "ending",
    inStoreAlone:
      target["emptied"] === true &&
      !exists &&
      ((
        await tx.query("SELECT 1 FROM log_events WHERE seq = $1 AND type = 'values.resettled'", [
          ev.header["op"] as Seq,
        ])
      ).rows.length > 0 ||
        opts.leftBehind?.since(tableId, ev.header["op"] as Seq) !== undefined),
  };
}

/** Whether operation `op` is a deletion's confirmation or cancellation. */
async function undoes(tx: ReadTx, op: Seq): Promise<boolean> {
  const r = await tx.query<{ type: string }>("SELECT type FROM log_events WHERE seq = $1", [op]);
  return ["deletion.confirmed", "deletion.cancelled"].includes(r.rows[0]?.type ?? "");
}

type FieldValueOf = DerivedRow["key"][number];

/** A restatement that gives the item's content itself (09 §5.9 `restated/<k>`). */
export { givesContent };

/**
 * The derived physical tables a deletion's confirmation empties (`derived_rows_clear`): those of
 * the slot's retired versions that the current version does not use, whose rule reads one of
 * `tables`, by name, sorted.
 */
async function retiredDerivedOf(
  tx: ReadTx,
  slot: string,
  tables: ReadonlySet<string>,
): Promise<string[]> {
  if (tables.size === 0) return [];
  const r = await tx.query<{ state: string; body: string | null }>(
    `SELECT s.state, c.body FROM schema_versions s JOIN log_content c ON c.seq = s.compiled_seq AND c.path = 'compiled'
     WHERE s.slot_id = $1 AND s.state IN ('current', 'retired')`,
    [slot],
  );
  const inUse = new Set<string>();
  const out = new Set<string>();
  for (const x of r.rows) {
    if (x.body == null) continue;
    const c = JSON.parse(x.body) as CompiledSchema;
    for (const t of c.tables) {
      if (t.kind !== "derived") continue;
      const name = derivedLayout(t).table;
      if (x.state === "current") inUse.add(name);
      else if (t.rule.depends_on.some((d) => tables.has(d.table))) out.add(name);
    }
  }
  return [...out].filter((n) => !inUse.has(n)).sort();
}

/**
 * Stops on a deletion or cancellation whose `v` is not the one its case calls for (09 §5.9). True:
 * an earlier version's at `v` = 1 after a switch that rebuilt the table, replayed as it was written,
 * the values it puts back as the blocks have them.
 */
async function checkVersion(
  tx: ReadTx,
  ev: ApplyEvent,
  type: "deletion.confirmed" | "deletion.cancelled",
  events: readonly Obj[],
): Promise<boolean> {
  const { v, rebuilt } = await deletionVersion(tx, type, ev.header["slot"] as string, events);
  if (rebuilt && ev.header["v"] === 1) return true;
  if (ev.header["v"] !== v)
    throw new ApplyError(
      "inconsistent",
      ev.seq,
      `${type} at v = ${String(ev.header["v"])}, not ${v}`,
    );
  return false;
}

/** Content an event gave in the shape of the current version of `table` (`DeletionRow.inShape`). */
function inShapeOf(
  seq: Seq,
  versions: readonly SlotVersion[],
  table: string,
): NonNullable<DeletionRow["inShape"]> {
  const now = (versions.at(-1) as SlotVersion).sv;
  return (target, content, given) => {
    const maps = mapsBetween(versions, table, versionAt(versions, given), now);
    const c = contentThrough(maps, target, content);
    if (!c.ok)
      throw new ApplyError(
        "inconsistent",
        seq,
        `${target} given at ${given} does not convert to version ${now} (${c.why})`,
      );
    return c.content ?? content;
  };
}

/**
 * What a `deletion.confirmed` touches (./deletion.ts): every row with an item whose own block it
 * lists or that it restates, and every row its results list, each with its `write.base` events,
 * its source table items, its open version cells and row count. The events' blocks are read from
 * `log_content` directly, pending ones too: a deletion's rows are rebuilt from every block they have.
 */
export async function readDeletion(
  tx: ReadTx,
  ev: ApplyEvent,
  p: Parsed,
  /**
   * A cancellation: the deletion it cancels (its `deletion.confirmed`'s seq, positions and the
   * items it restated). The rows it touched are touched again; each item's judgement is the one
   * the log last gave without that deletion's blocks (09 §5.9 `deletion.cancelled`), and the
   * blocks read no more are those the other pending deletions list.
   */
  cancel?: {
    readonly seq: Seq;
    readonly positions: readonly { seq: Seq; path: string }[];
    /** Of no deletion, and nothing taken from the source table (./from-log.ts). */
    readonly fromLog?: true;
  },
  /** The values put back as the blocks have them (`checkVersion`). */
  asInBlocks = false,
): Promise<DeletionInput & { readonly listed?: ReadonlySet<string> }> {
  const positions = cancel?.positions ?? (p.present["positions"] as { seq: Seq; path: string }[]);
  const events = new Set<Seq>();
  for (const x of positions) {
    if (CONTRIBUTION.test(x.path)) events.add(x.seq);
  }
  if (cancel !== undefined) {
    const r = await tx.query<{ body: string }>(
      "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%' AND body IS NOT NULL",
      [cancel.seq],
    );
    for (const x of r.rows) events.add((JSON.parse(x.body) as Obj)["event"] as Seq);
  }
  const targets = new Map<string, string>();
  for (const [path, v] of Object.entries(p.present)) {
    if (/^restated\/\d+$/.test(path)) events.add((v as Obj)["event"] as Seq);
    if (/^results\/\d+\/target$/.test(path)) {
      const t = v as Obj;
      targets.set((t["row"] ?? t["entity"]) as string, t["table"] as string);
    }
  }
  if (events.size > 0) {
    const r = await tx.query<{ target_table: string; target_row: string }>(
      `SELECT DISTINCT target_table, target_row FROM log_events
       WHERE type = 'write.base' AND seq = ANY($1)`,
      [[...events]] as never,
    );
    for (const x of r.rows) targets.set(x.target_row, x.target_table);
  }
  const rows: DeletionRow[] = [];
  const listings = new Map<string, Listings>();
  const listingsOf = (table: string): Listings => {
    const known = listings.get(table) ?? listingsBefore(tx, table, ev.seq);
    listings.set(table, known);
    return known;
  };
  const resettled = new Map<string, ReturnType<typeof resettledFields>>();
  const resettledOf = (table: string) => {
    const known = resettled.get(table) ?? resettledFields(tx, table, ev.seq);
    resettled.set(table, known);
    return known;
  };
  const versions = await slotVersions(tx, ev.header["slot"] as string);
  const constOf = constsOf(tx, ev.header["slot"] as string);
  const listed = new Set<string>();
  // A cancellation: the restatements the other pending deletions list are read no more, so what an
  // item was last given is the last one still readable (09 §5.9 «Which items are restated» 1). One
  // of an item another deletion took away since is among them: it does not put the item back.
  if (cancel !== undefined) {
    const pend = await tx.query<{ seq: unknown; path: string }>(
      "SELECT seq, path FROM pending_blocks WHERE path LIKE 'restated/%' AND deletion_seq <> $1",
      [cancel.seq],
    );
    for (const x of pend.rows) listed.add(`${Number(x.seq)} ${x.path}`);
  }
  for (const [rowId, tableId] of [...targets].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const table = lastTable(
      versions.map((v) => v.compiled),
      tableId,
    );
    if (table?.kind !== "base") {
      throw new ApplyError("inconsistent", ev.seq, `no base table ${tableId} in the slot`);
    }
    // The row's writes before this event: a replay appends a batch of events before applying
    // them, so a later write may be in the table already.
    const evs = await tx.query<{ seq: unknown; op: unknown }>(
      `SELECT seq, op FROM log_events WHERE type = 'write.base' AND target_table = $1 AND target_row = $2
       AND seq < $3 ORDER BY seq`,
      [tableId, rowId, ev.seq],
    );
    const seqs = evs.rows.map((x) => Number(x.seq));
    const blocks = await tx.query<{ seq: unknown; path: string; body: string | null }>(
      `SELECT seq, path, body FROM ${rawContentOf("$1")} c`,
      [seqs] as never,
    );
    const bySeq = new Map<number, Record<string, JsonValue>>();
    const goneBySeq = new Map<number, string[]>();
    for (const b of blocks.rows) {
      if (b.body === null) {
        goneBySeq.set(Number(b.seq), [...(goneBySeq.get(Number(b.seq)) ?? []), b.path]);
        continue;
      }
      const m = bySeq.get(Number(b.seq)) ?? Object.create(null);
      m[b.path] = JSON.parse(b.body) as JsonValue;
      bySeq.set(Number(b.seq), m);
    }
    const stored = await tx.query<{
      event_seq: unknown;
      field_id: string;
      k: number;
      source_kind: string;
      status: "applied" | "corroborated";
      valid_from: string | null;
      valid_to: string | null;
    }>(
      `SELECT event_seq, field_id, k, source_kind, status, valid_from, valid_to
       FROM base_sources WHERE row_id = $1 AND n = 0`,
      [rowId],
    );
    const state = table.time.type === "state";
    const constants = await rowConstants(
      tx,
      versions,
      constOf,
      tableId,
      rowId,
      state,
      seqs,
      ev.seq,
      cancel?.fromLog,
    );
    /** As the source table has them, before this event. */
    const held = new Map<string, StoredItem>();
    for (const x of stored.rows) {
      if (x.source_kind === "schema_const" && !seqs.includes(Number(x.event_seq))) continue;
      held.set(`${Number(x.event_seq)}/${x.field_id}/${x.k}`, {
        status: x.status,
        valid: storedValid(x.valid_from, x.valid_to),
      });
    }
    // At a cancellation: as the log gives them without the deletion it cancels (below).
    const items = cancel === undefined ? held : new Map<string, StoredItem>();
    const last = seqs.at(-1);
    const was =
      last === undefined
        ? undefined
        : versions
            .find((v) => v.sv === versionAt(versions, last))
            ?.compiled.tables.find((t) => t.id === tableId);
    const before = new Set<string>(was?.fields.map((f) => f.id));
    const addedSince = new Set<string>(
      was === undefined ? [] : table.fields.flatMap((f) => (before.has(f.id) ? [] : [f.id])),
    );
    // Nor one a `values.resettled` lists: it opened the field's cells again, an empty one too.
    if (addedSince.size > 0)
      for (const f of (await resettledOf(tableId)()).get(rowId) ?? []) addedSince.delete(f);
    const read = await cellsOf(tx, table, rowId);
    const { openCells, count } = read;
    const openValues =
      cancel?.fromLog !== true && (asInBlocks || rebuildsOf(versions, tableId).length === 0)
        ? undefined
        : (await withValues(tx, table, rowId, read)).openValues;
    const origin = await tx.query<{ origin_seq: unknown }>(
      "SELECT origin_seq FROM row_origins WHERE row_id = $1",
      [rowId],
    );
    if (cancel !== undefined) {
      for (const [k, x] of await lastGiven(
        tx,
        ev,
        table,
        cancel.seq,
        evs.rows,
        bySeq,
        goneBySeq,
        listed,
      ))
        items.set(k, x);
      const pend = await tx.query<{ seq: unknown; path: string }>(
        "SELECT seq, path FROM pending_blocks WHERE seq = ANY($1) AND deletion_seq <> $2",
        [[...seqs, ...new Set(constants.map((x) => x.event))], cancel.seq] as never,
      );
      for (const x of pend.rows) listed.add(`${Number(x.seq)} ${x.path}`);
    }
    // Where each item's content is: the latest restatement giving one, of the deletion events in
    // force before this one (a deletion cancelled, its blocks left out; this event's own are the
    // plan's; a later one is not yet in force, as when the log is replayed from empty). And the
    // content its cells hold now: the same, the deletion this event cancels still counted.
    const contentGiven = new Map<string, { seq: Seq; path: string; block: Obj }>();
    const lastRestated = new Map<string, { seq: Seq; path: string; block: Obj }>();
    const contentHeld = new Map<string, { seq: Seq; path: string; block: Obj }>();
    const restatedHeld = new Map<string, { seq: Seq; path: string; block: Obj }>();
    const givers = await tx.query<{ seq: unknown; path: string; body: string }>(
      `SELECT e.seq, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
       WHERE ${givesItemsAgain("e")} AND e.slot = $1
         AND c.path LIKE 'restated/%' AND c.body IS NOT NULL AND e.seq < $2
         AND NOT (e.type = 'deletion.confirmed'
           AND e.seq IN (SELECT confirmed_seq FROM deletions WHERE state = 'cancelled'))
       ORDER BY e.seq, c.path`,
      [ev.header["slot"] as string, ev.seq],
    );
    const mine = new Set(seqs);
    for (const g of givers.rows) {
      const b = JSON.parse(g.body) as Obj;
      if (!mine.has(b["event"] as number)) continue;
      const k =
        "existence" in b
          ? `${b["event"] as number}/existence/${b["existence"] as number}`
          : `${b["event"] as number}/${b["field"] as string}/${b["k"] as number}`;
      const at = { seq: Number(g.seq), path: g.path, block: b };
      const counts = Number(g.seq) !== cancel?.seq && !listed.has(`${at.seq} ${at.path}`);
      restatedHeld.set(k, at);
      if (counts) lastRestated.set(k, at);
      if (!givesContent(b)) continue;
      contentHeld.set(k, at);
      if (counts) contentGiven.set(k, at);
    }
    const own = new Set(
      ((p.present["positions"] as { seq: Seq; path: string }[] | undefined) ?? []).map(
        (x) => `${x.seq} ${x.path}`,
      ),
    );
    const cleared = await clearedLater(tx, ev, tableId, rowId, seqs, own, cancel?.seq);
    const filledNow = constants.filter((x) =>
      stored.rows.some(
        (y) => Number(y.event_seq) === x.event && y.field_id === x.field && y.k === x.k,
      ),
    );
    rows.push({
      table,
      rowId,
      ...(asInBlocks ? {} : { inShape: inShapeOf(ev.seq, versions, tableId) }),
      clearedLater: cleared.later,
      staleBefore: cleared.stale,
      contentGiven,
      contentHeld,
      lastRestated,
      events: evs.rows.map((x) => ({
        seq: Number(x.seq),
        op: Number(x.op),
        blocks: bySeq.get(Number(x.seq)) ?? {},
        removed: goneBySeq.get(Number(x.seq)) ?? [],
      })),
      addedSince,
      before: await definitionsSettling(
        tx,
        versions,
        table,
        table.physical.table,
        versionAt(versions, ev.seq),
        rowId,
        ev.seq,
        listingsOf(tableId),
      ),
      stored: items,
      // Of the filled stretches those in effect: at a confirmation, what the source table has
      // (another pending deletion may have taken one); at a cancellation, `listed` says.
      constants: cancel === undefined ? filledNow : constants,
      ...(cancel === undefined
        ? {}
        : {
            met: {
              stored: held,
              contentGiven: contentHeld,
              lastRestated: restatedHeld,
              constants: filledNow,
            },
          }),
      openCells,
      ...(openValues === undefined ? {} : { openValues }),
      count,
      origin: origin.rows[0] === undefined ? null : Number(origin.rows[0].origin_seq),
    });
  }
  return cancel === undefined ? { rows } : { rows, listed };
}

/** The rows and entities (`<table>/<row>`) the deletions pending touch, but for deletion `id`. */
async function touchedByOthersPending(tx: Tx, id: string): Promise<ReadonlySet<string>> {
  const pending = await tx.query<{ confirmed_seq: unknown }>(
    "SELECT confirmed_seq FROM deletions WHERE state = 'pending' AND kind <> 'slot' AND id <> $1",
    [id],
  );
  const out = new Set<string>();
  for (const d of pending.rows)
    for (const x of (await touchedByDeletion(tx, Number(d.confirmed_seq) as Seq)).rows)
      out.add(`${x.table}/${x.row}`);
  return out;
}

/**
 * What a `deletion.executed` reads (./deletion.ts `planDeletionExecuted`): the deletion it carries
 * out, pending (its confirmation's seq and sources); the partitions whose mapping a `key` block it
 * lists holds (the partition's latest `write.derived` with a `key` block, while it has a mapping:
 * ../ops/deletion-derived.ts `derivedPositions`); the operations whose request key it lists. Read
 * before the blocks are cleared. What this version does not clear is refused (`not_implemented`):
 * a key a deletion froze (not reached: a deletion on such a row is refused at its confirmation).
 */
async function readExecution(tx: ReadTx, ev: ApplyEvent, p: Parsed): Promise<ExecutionInput> {
  const id = (p.present["target"] as Obj)["deletion"] as string;
  const d = await tx.query<{ confirmed_seq: unknown; state: string }>(
    "SELECT confirmed_seq, state FROM deletions WHERE id = $1",
    [id],
  );
  const row = d.rows[0];
  if (row === undefined || row.state !== "pending") {
    throw new ApplyError("inconsistent", ev.seq, `no pending deletion ${id} to carry out`);
  }
  const confirmed = Number(row.confirmed_seq) as Seq;
  const tgt = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
    [confirmed],
  );
  const sources = (JSON.parse(tgt.rows[0]?.body ?? "{}") as { sources?: Seq[] }).sources ?? [];
  const positions = (p.present["positions"] as { seq: Seq; path: string }[] | undefined) ?? [];
  const notYet = (what: string) =>
    new ApplyError("not_implemented", ev.seq, `a tombstone ${what} is not applied yet`);
  const frozen = await tx.query<{ frozen_by: string | null }>(
    "SELECT frozen_by FROM external_keys WHERE frozen_by IS NOT NULL",
  );
  if (frozen.rows.some((x) => (JSON.parse(x.frozen_by ?? "[]") as string[]).includes(id))) {
    throw notYet("of a deletion that froze an external key");
  }
  const keys = positions.filter((x) => x.path === "key").map((x) => Number(x.seq));
  const holders: string[] = [];
  if (keys.length > 0) {
    const parts = await tx.query<{ partition_id: string }>(
      "SELECT DISTINCT partition_id FROM derived_reads WHERE derived_seq = ANY($1)",
      [keys] as never,
    );
    const h = await tx.query<{ partition_id: string; derived_seq: unknown }>(
      `SELECT DISTINCT ON (d.partition_id) d.partition_id, d.derived_seq
       FROM derived_reads d JOIN log_content c ON c.seq = d.derived_seq AND c.path = 'key'
       JOIN partitions pt ON pt.partition_id = d.partition_id AND pt.group_key IS NOT NULL
       WHERE d.partition_id = ANY($1) AND d.derived_seq < $2
       ORDER BY d.partition_id, d.derived_seq DESC`,
      [parts.rows.map((x) => x.partition_id), ev.seq] as never,
    );
    for (const x of h.rows) {
      if (keys.includes(Number(x.derived_seq))) holders.push(x.partition_id);
    }
  }
  const requestOps = [
    ...new Set(
      positions
        .filter((x) => x.path === "request_key" || x.path === "idempotency")
        .map((x) => x.seq),
    ),
  ];
  const { rows: touchedRows } = await touchedByDeletion(tx, confirmed);
  const physical = await physicalTablesOf(tx, new Set(touchedRows.map((x) => x.table)));
  const touched = touchedRows.map((x) => ({ ...x, physical: physical.get(x.table) ?? [] }));
  const constants = await constantsAfter(tx, ev.header["slot"] as string, positions, touched);
  return { id, confirmed, sources, holders: holders.sort(), requestOps, touched, constants };
}

/**
 * The constants whose index moves once the tombstone has cleared `positions`: a constant's index is
 * its block's place among the entity's of the field that are there (./rebuild.ts `constItems`), and
 * a replay from empty storage finds the cleared ones gone from the switch on.
 */
async function constantsAfter(
  tx: ReadTx,
  slot: string,
  positions: readonly { readonly seq: Seq; readonly path: string }[],
  touched: ExecutionInput["touched"],
): Promise<ExecutionInput["constants"]> {
  const cleared = new Set(
    positions.filter((x) => x.path.startsWith("backfill/")).map((x) => `${x.seq} ${x.path}`),
  );
  if (cleared.size === 0) return [];
  const versions = await slotVersions(tx, slot);
  const out: ExecutionInput["constants"][number][] = [];
  for (const t of touched) {
    const events = await tx.query<{ seq: unknown }>(
      "SELECT seq FROM log_events WHERE type = 'write.base' AND target_table = $1 AND target_row = $2",
      [t.table, t.row],
    );
    const seqs = events.rows.map((x) => Number(x.seq));
    for (const { at } of fillingSwitches(versions, t.table)) {
      const event = at.switchedSeq;
      if (![...cleared].some((x) => x.startsWith(`${event} backfill/${t.table}/`))) continue;
      const next = new Map<string, number>();
      for (const x of await filledStretches(tx, event, t.table, t.row, seqs)) {
        if (cleared.has(`${event} ${x.path}`)) continue;
        const to = next.get(x.field) ?? 0;
        next.set(x.field, to + 1);
        if (to !== x.k)
          out.push({
            row: t.row,
            event,
            field: x.field,
            k: x.k,
            to,
            physical: t.physical.map((y) => y.name),
          });
      }
    }
  }
  return out;
}

/**
 * The physical tables of base tables `ids` that are still there (03-deletion «The version table when a deletion is executed»:
 * every physical version table of the table, retired ones included): each table's `physical.table`
 * in every version of its slot current or retired, whose tables exist. By table ID, sorted.
 */
export async function physicalTablesOf(
  tx: ReadTx,
  ids: ReadonlySet<string>,
): Promise<Map<string, PhysicalTable[]>> {
  const out = new Map<string, PhysicalTable[]>();
  if (ids.size === 0) return out;
  const r = await tx.query<{ body: string | null; switched_seq: unknown }>(
    `SELECT c.body, s.switched_seq FROM schema_versions s
     JOIN log_content c ON c.seq = s.compiled_seq AND c.path = 'compiled'
     WHERE s.state IN ('current', 'retired')
       AND s.slot_id IN (SELECT slot_id FROM catalog WHERE table_id = ANY($1))
     ORDER BY s.switched_seq`,
    [[...ids]] as never,
  );
  const found = new Map<string, { id: string; retired?: Seq } & PhysicalTable>();
  const latest = new Map<string, string>();
  for (const x of r.rows) {
    if (x.body == null) continue;
    for (const t of (JSON.parse(x.body) as CompiledSchema).tables) {
      if (t.kind !== "base" || !ids.has(t.id)) continue;
      const was = latest.get(t.id);
      const before = was === undefined ? undefined : found.get(was);
      if (before !== undefined && was !== t.physical.table)
        found.set(was as string, { ...before, retired: Number(x.switched_seq) as Seq });
      latest.set(t.id, t.physical.table);
      if (!found.has(t.physical.table))
        found.set(t.physical.table, {
          id: t.id,
          name: t.physical.table,
          timeless: t.time.type === "none",
          state: t.time.type === "state",
        });
    }
  }
  const names = [...found.keys()];
  // The catalog read with this statement's snapshot, not `to_regclass`: that answers from the
  // connection's catalog cache, which can still say "absent" after another process made it.
  const there = await tx.query<{ n: string }>(
    `SELECT n FROM unnest($1::text[]) AS n WHERE EXISTS (
       SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace s ON s.oid = c.relnamespace
       WHERE s.nspname = 'public' AND c.relname = n || '__ver')`,
    [names] as never,
  );
  for (const n of there.rows.map((x) => x.n).sort()) {
    const { id, ...t } = found.get(n) as { id: string } & PhysicalTable;
    out.set(id, [...(out.get(id) ?? []), t]);
  }
  return out;
}

/**
 * What the blocks cleared ahead say of a row at a deletion confirmation or cancellation, in a replay
 * from empty storage (03-deletion «The version table when a deletion is executed», "replay"). A block is cleared ahead when the
 * tombstone that cleared it is later in the log than this event (`removed_by` greater than `seq`):
 * when the event was first applied the block was there. Addresses, `removed_by` and metadata blocks
 * only (`results/<k>/target`, `positions`, a cancellation's `target`); never a tombstone's own
 * blocks, which a replay in batches may not have appended yet.
 *
 * A row is `ahead` when a contribution block (../store/erased.ts `CONTRIBUTION`) of one of its
 * `write.base` events is cleared ahead, by any tombstone (the items of those blocks are absent
 * before this event, 09 §3.2); only such a row can be `stale`, or `later` by (i) or (ii):
 *
 * - `later`: a deletion confirmed after this event touches the row, and its confirmation settles
 *   the row again. Told from: (i) such a contribution block that neither this event lists (`own`)
 *   nor a deletion pending at this event does (`pending_blocks`, the deletion a cancellation
 *   cancels left out): only a deletion not yet confirmed here can have listed it; (ii) on a row
 *   that is `ahead`, a `restated/*` block of this event itself, or one cleared ahead, not listed by
 *   this event or a deletion pending here, of an earlier deletion confirmation or cancellation
 *   that touches the row as "the start o" has it (its `results/<k>/target` names the row, or its
 *   positions — a cancellation's: those of the deletion it cancels — list a contribution block of
 *   the row); a cleared restatement cannot tell which item it restates; (iii) on any row, a
 *   block of this event's own result for the row (`results/<k>/…`) that is cleared.
 * - `stale`: `ahead` and not `later`. The item of a contribution block cleared ahead is absent
 *   before this event in the replay, and so is what the row rested on it for (its own field, the
 *   existence other fields rest on), which after this event another item may take over (one this
 *   event restates, or a candidate, awaiting write or corroboration the deletion puts in effect):
 *   the row before this event is not the row the event first met.
 *
 * In an import, a block the file holds as a placeholder (`placeholder_of`, 09 §3.3) counts as
 * cleared ahead: its content is not there, and the tombstone the import adds comes after the
 * replay. It is read as a block a tombstone cleared ahead is, (i) included: listed by this event
 * or a deletion pending here, or not, so that a replay from empty and an import of the same log
 * take a row alike.
 */
async function clearedLater(
  tx: ReadTx,
  ev: ApplyEvent,
  tableId: string,
  rowId: string,
  seqs: readonly number[],
  own: ReadonlySet<string>,
  cancelled: Seq | undefined,
): Promise<{ later: boolean; stale: boolean }> {
  const seq = ev.seq;
  const pendingHere = `EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq
      AND p.path = c.path AND p.deletion_seq <> $3)`;
  type Cleared = { seq: unknown; path: string; pending: boolean };
  const byLater = (x: Cleared) => !x.pending && !own.has(`${Number(x.seq)} ${x.path}`);
  const ofEvents = await tx.query<Cleared>(
    `SELECT c.seq, c.path, ${pendingHere} AS pending
     FROM ${rawContentOf("$1", "(x.removed_by > $2 OR x.placeholder_of IS NOT NULL)")} c`,
    [[...seqs], seq, cancelled ?? -1] as never,
  );
  const contributions = ofEvents.rows.filter((x) => CONTRIBUTION.test(x.path));
  const ahead = contributions.length > 0;
  // (iii), and this event's own restatements: cleared, they are cleared ahead by a later deletion
  // (its own tombstone lists none of them; no earlier deletion could).
  const gone = [...ev.blocks].filter(([, b]) => b.state !== "present").map(([path]) => path);
  let mine: string | undefined;
  for (const [path, b] of ev.blocks) {
    const m = /^results\/(\d+)\/target$/.exec(path);
    if (m === null || b.state !== "present") continue;
    const t = b.value as Obj;
    if (t["table"] === tableId && (t["row"] ?? t["entity"]) === rowId) mine = m[1];
  }
  const ownResult = mine !== undefined && gone.some((p) => p.startsWith(`results/${mine}/`));
  if (contributions.some(byLater) || ownResult) return { later: true, stale: false };
  if (!ahead) return { later: false, stale: false };
  if (gone.some((p) => /^restated\/\d+$/.test(p))) return { later: true, stale: false };
  const ofRestated = await tx.query<Cleared>(
    `SELECT c.seq, c.path, ${pendingHere} AS pending FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE ${givesItemsAgain("e")} AND e.seq < $2
       AND c.path LIKE 'restated/%' AND (c.removed_by > $2 OR c.placeholder_of IS NOT NULL)
       AND (EXISTS (SELECT 1 FROM log_content r WHERE r.seq = e.seq
           AND r.body IS NOT NULL AND ${rowNamedBy("r")} = $5 AND r.body::jsonb ->> 'table' = $4)
         OR EXISTS (SELECT 1 FROM log_content q,
             jsonb_array_elements(q.body::jsonb) AS pos
           WHERE q.path = 'positions' AND q.body IS NOT NULL
             AND q.seq = CASE WHEN e.type = 'deletion.confirmed' THEN e.seq ELSE
               (SELECT d.confirmed_seq FROM log_content t JOIN deletions d
                  ON d.id = (t.body::jsonb ->> 'deletion')
                WHERE t.seq = e.seq AND t.path = 'target') END
             AND (pos ->> 'seq')::bigint = ANY($1)
             AND (pos ->> 'path') ~ $6))`,
    [[...seqs], seq, cancelled ?? -1, tableId, rowId, CONTRIBUTION.source] as never,
  );
  const later = ofRestated.rows.some(byLater);
  return { later, stale: !later };
}

/**
 * What a `deletion.cancelled` reads (./deletion.ts): the deletion it cancels, pending (its
 * confirmation's seq and positions); the rows that deletion and this event touch, as for a
 * deletion, read as the log stands without that deletion; the items it puts back, each with the
 * flag its `item.created` and current `scope_valid` give.
 */
async function readCancellation(tx: ReadTx, ev: ApplyEvent, p: Parsed): Promise<CancellationInput> {
  const id = (p.present["target"] as Obj)["deletion"] as string;
  const d = await tx.query<{
    confirmed_seq: unknown;
    state: string;
    kind: string;
    slot_id: string | null;
  }>("SELECT confirmed_seq, state, kind, slot_id FROM deletions WHERE id = $1", [id]);
  const row = d.rows[0];
  if (row === undefined || row.state !== "pending") {
    throw new ApplyError("inconsistent", ev.seq, `no pending deletion ${id} to cancel`);
  }
  // A deletion is of the slot its events name in their header (09 §5.9): a whole slot's
  // cancelled in another slot is not this log's.
  if (row.kind === "slot" && row.slot_id !== ev.header["slot"]) {
    throw new ApplyError(
      "inconsistent",
      ev.seq,
      `deletion ${id} is of slot ${String(row.slot_id)}, not ${String(ev.header["slot"])}`,
    );
  }
  const cancelled = Number(row.confirmed_seq);
  const pos = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions' AND body IS NOT NULL",
    [cancelled],
  );
  const positions = JSON.parse(pos.rows[0]?.body ?? "[]") as { seq: Seq; path: string }[];
  // Its sources, but those another pending deletion deletes too. Only pending deletions are looked
  // at, not executed ones: no deletion is executed in this version (`deletion.executed` is not
  // applied yet), so none can still hold a source this one gives back.
  const tgt = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
    [cancelled],
  );
  const deleted = (JSON.parse(tgt.rows[0]?.body ?? "{}") as { sources?: Seq[] }).sources ?? [];
  const others = await tx.query<{ body: string }>(
    `SELECT c.body FROM deletions d JOIN log_content c ON c.seq = d.confirmed_seq AND c.path = 'target'
     WHERE d.state = 'pending' AND d.confirmed_seq <> $1`,
    [cancelled],
  );
  const still = new Set(
    others.rows.flatMap((x) => (JSON.parse(x.body) as { sources: Seq[] }).sources),
  );
  const asInBlocks = await checkVersion(tx, ev, "deletion.cancelled", [
    await deletionMetadata(tx, cancelled as Seq),
    p.present,
  ]);
  const read = await readDeletion(tx, ev, p, { seq: cancelled, positions }, asInBlocks);
  const restored = [];
  for (const item of (p.present["restored_items"] as string[] | undefined) ?? []) {
    // Only an item this deletion superseded is put back (09 §5.9 `restored_items`).
    const now = await tx.query<{ state: string }>("SELECT state FROM pending_items WHERE id = $1", [
      item,
    ]);
    if (now.rows[0]?.state !== "superseded") {
      throw new ApplyError(
        "inconsistent",
        ev.seq,
        `item ${item} to put back is ${now.rows[0]?.state ?? "not there"}, not superseded`,
      );
    }
    const created = await tx.query<{ body: string }>(
      `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       WHERE e.type = 'item.created' AND (c.body::jsonb ->> 'item') = $1`,
      [item],
    );
    const target =
      created.rows[0] === undefined ? undefined : (JSON.parse(created.rows[0].body) as Obj);
    if (target === undefined) {
      throw new ApplyError("inconsistent", ev.seq, `no item ${item} to put back`);
    }
    const scope = await tx.query<{ body: string | null }>(
      `SELECT c.body FROM pending_entries e JOIN log_content c ON c.seq = e.content_seq AND c.path = e.content_path
       WHERE e.item_id = $1 AND e.content_path = 'scope_valid' ORDER BY e.n DESC LIMIT 1`,
      [item],
    );
    const sv = scope.rows[0]?.body;
    const flag = flagOf(item, target, sv == null ? undefined : (JSON.parse(sv) as JsonValue));
    restored.push({ id: item, ...(flag !== undefined ? { flag } : {}) });
  }
  return {
    rows: read.rows,
    cancelled,
    sources: deleted.filter((x) => !still.has(x)),
    listed: read.listed ?? new Set(),
    restored,
    ...(row.kind === "slot" && row.slot_id !== null ? { wholeSlot: row.slot_id } : {}),
  };
}

/**
 * What a whole slot's tombstone reads (09 §5.9 «Deleting a whole slot»): the compiled definition of every
 * version of the slot, for its table IDs and the drops of their physical tables. None when the
 * slot is not in the materialized state (a replay that did not apply its events, a restore whose
 * log never had it). Its compiled definitions are data blocks of the slot, read as they are.
 */
async function readSlotTombstone(tx: ReadTx, slot: string): Promise<SlotTombstoneInput> {
  const r = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 ORDER BY v.sv`,
    [slot],
  );
  const versions = r.rows.flatMap((x) =>
    x.body === null ? [] : [JSON.parse(x.body) as CompiledSchema],
  );
  return {
    tables: [...new Set(versions.flatMap((c) => c.tables.map((t) => t.id as string)))],
    drops: dropAllVersions(versions),
  };
}

/**
 * Each item of a row in effect as the log last gives it without a cancelled deletion's blocks (09
 * §5.9 `deletion.cancelled`; 03-deletion «How the result lands in the log»; 09-event-format «The latest one holds»): the latest of its own
 * blocks and the `restated/<k>` of the deletion and cancellation events before this one, the
 * cancellation applied now, every cancelled deletion and the restatements another pending deletion
 * lists (`listed`) left out. Items not in effect so are not in the map; where an
 * item's content is, `contentGiven` says.
 */
async function lastGiven(
  tx: ReadTx,
  ev: ApplyEvent,
  table: CompiledBaseTable,
  cancelled: Seq,
  events: readonly { seq: unknown }[],
  bySeq: ReadonlyMap<number, Record<string, JsonValue>>,
  goneBySeq: ReadonlyMap<number, readonly string[]>,
  listed: ReadonlySet<string>,
): Promise<Map<string, StoredItem>> {
  const isState = table.time.type === "state";
  const r = await tx.query<{ seq: unknown; path: string; body: string }>(
    `SELECT e.seq, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE ${givesItemsAgain("e")} AND e.slot = $1
       AND c.path LIKE 'restated/%' AND c.body IS NOT NULL AND e.seq <> $2 AND e.seq < $3
       AND NOT (e.type = 'deletion.confirmed'
         AND e.seq IN (SELECT confirmed_seq FROM deletions WHERE state = 'cancelled'))
     ORDER BY e.seq, c.path`,
    [ev.header["slot"] as string, cancelled, ev.seq],
  );
  const byItem = new Map<string, { seq: Seq; path: string; block: Obj }[]>();
  for (const x of r.rows) {
    if (listed.has(`${Number(x.seq)} ${x.path}`)) continue;
    const b = JSON.parse(x.body) as Obj;
    const k =
      "existence" in b
        ? `${b["event"] as number}/existence/${b["existence"] as number}`
        : `${b["event"] as number}/${b["field"] as string}/${b["k"] as number}`;
    byItem.set(k, [...(byItem.get(k) ?? []), { seq: Number(x.seq), path: x.path, block: b }]);
  }
  const interval = (v: JsonValue | undefined) =>
    v === undefined
      ? storedValid(null, null)
      : storedValid(
          ((v as Obj)["from"] as string | undefined) ?? null,
          ((v as Obj)["to"] as string | undefined) ?? null,
        );
  const out = new Map<string, StoredItem>();
  for (const e of events) {
    const seq = Number(e.seq);
    const blocks = bySeq.get(seq) ?? {};
    const gone = new Set(goneBySeq.get(seq) ?? []);
    const paths = [
      ...Object.keys(blocks),
      ...[...gone].filter((p) => /^fields\/(f\d+)\/(\d+)$/.test(p)),
    ];
    for (const path of paths) {
      const v = blocks[path];
      const f = /^fields\/(f\d+)\/(\d+)$/.exec(path);
      const x = /^existence\/(\d+)$/.exec(path);
      if (f === null && x === null) continue;
      const target = f !== null ? (f[1] as string) : "existence";
      const kk = Number(f !== null ? f[2] : (x as RegExpExecArray)[1]);
      const k = `${seq}/${target}/${kk}`;
      const own = v as Obj | undefined;
      const later = byItem.get(k) ?? [];
      const last = later.at(-1);
      if (own === undefined && last === undefined) continue;
      if (last === undefined && isState && gone.has(`span/${target}/${kk}`)) continue;
      // The judgement: the latest restatement, or the item's own blocks.
      let status: string;
      let valid: ReturnType<typeof storedValid>;
      if (last !== undefined) {
        status = last.block["status"] as string;
        valid = isState
          ? interval((last.block["valid"] ?? last.block["seen_valid"]) as JsonValue | undefined)
          : storedValid(null, null);
      } else {
        status = (own as Obj)["status"] as string;
        const span = blocks[`span/${target}/${kk}`] as Obj | undefined;
        valid =
          isState && span !== undefined
            ? interval((span["valid"] ?? span["seen_valid"]) as JsonValue | undefined)
            : storedValid(null, null);
      }
      if (status !== "applied" && status !== "corroborated") continue;
      if (target === "existence" && !isState) valid = storedValid(null, null);
      out.set(k, {
        status,
        valid,
      });
    }
  }
  return out;
}

/** A stored instant or date column as the event format writes it. */
const asText = (col: string, instant: boolean) =>
  instant ? `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` : `${col}::text`;

/** A row's or entity's open version cells and its row count now. */
export async function cellsOf(
  tx: ReadTx,
  table: CompiledBaseTable,
  rowId: string,
): Promise<{ openCells: OpenCell[]; count: number }> {
  const isState = table.time.type === "state";
  const instant = isState && table.time.type === "state" && table.time.granularity === "instant";
  const name = table.physical.table;
  const cells = await tx.query<{
    field_id: string;
    valid_from: string | null;
    valid_to: string | null;
    src_event: unknown;
    src_field: string | null;
    src_k: number | null;
    revoked: boolean | null;
    no_value: boolean | null;
    rec_from: unknown;
  }>(
    `SELECT field_id, ${isState ? asText("valid_from", instant) : "NULL"} AS valid_from,
       ${isState ? asText("valid_to", instant) : "NULL"} AS valid_to, src_event, src_field, src_k,
       revoked, no_value, rec_from
     FROM "${name}__ver" WHERE row_id = $1 AND rec_to IS NULL`,
    [rowId],
  );
  const openCells: OpenCell[] = cells.rows.map((c) => ({
    field: c.field_id,
    valid_from: c.valid_from,
    valid_to: c.valid_to,
    src:
      c.src_event === null
        ? null
        : { event: Number(c.src_event), target: c.src_field as never, k: c.src_k as number },
    revoked: c.revoked === true,
    no_value: c.no_value === true,
    rec_from: Number(c.rec_from),
  }));
  const counted = await tx.query<{ n: unknown }>(
    isState
      ? `SELECT count(*) AS n FROM "${name}" WHERE entity_id = $1`
      : `SELECT count(*) AS n FROM "${name}" WHERE row_id = $1 AND NOT revoked`,
    [rowId],
  );
  return { openCells, count: Number(counted.rows[0]?.n ?? 0) };
}

/** The slot's versions in effect (current and retired), with the current one's definition. */
async function versionsInEffect(tx: ReadTx, slotId: string): Promise<SlotVersions> {
  const r = await tx.query<{ sv: unknown; state: string; body: string | null }>(
    `SELECT s.sv, s.state, c.body FROM schema_versions s
     LEFT JOIN log_content c ON s.state = 'current' AND c.seq = s.compiled_seq AND c.path = 'compiled'
     WHERE s.slot_id = $1 AND s.state IN ('current', 'retired')`,
    [slotId],
  );
  const current = r.rows.find((x) => x.state === "current");
  const body = current?.body;
  return {
    sv: Number(current?.sv),
    known: new Set(r.rows.map((x) => Number(x.sv))),
    compiled:
      body === undefined || body === null ? undefined : (JSON.parse(body) as CompiledSchema),
  };
}

/** What a `write.base` settles: its table, the row's items, open cells and row count. */
async function readRow(
  tx: ReadTx,
  ev: ApplyEvent,
  p: Parsed,
  marks?: FreshRows,
  fresh = false,
): Promise<WriteBaseInput> {
  const target = p.present["target"] as Obj;
  const tableId = target["table"] as string;
  const rowId = (target["row"] ?? target["entity"]) as string;
  // The slot's versions in effect so far, the current one with its definition: one statement,
  // once a write when the pipeline marks its fresh rows, none when it gives what it read.
  const slotId = ev.header["slot"] as string;
  const versions = marks?.versions.get(slotId) ?? (await versionsInEffect(tx, slotId));
  marks?.versions.set(slotId, versions);
  const { sv, known: knownSv } = versions;
  const table = versions.compiled?.tables.find((t) => t.id === tableId && t.kind === "base") as
    | CompiledBaseTable
    | undefined;
  if (table === undefined) {
    throw new ApplyError(
      "inconsistent",
      ev.seq,
      `no table ${tableId} in the slot's current version`,
    );
  }
  if (fresh) {
    // A row the write allocated, at its first event: nothing under its ID to read (`FreshRows`).
    if (target["created"] !== true) {
      throw new ApplyError(
        "inconsistent",
        ev.seq,
        `${rowId} is marked fresh, but its first event does not create it`,
      );
    }
    return {
      table,
      items: [],
      openCells: [],
      count: 0,
      sv,
      knownSv,
      rowTable: null,
      fresh: true,
    };
  }
  // Each item in the current version's shape: one written before a schema switch is converted
  // through each switch since (07 «How deterministic conversions are replayed»); one of a field dropped since stays, for
  // existence only.
  const slot = ev.header["slot"] as string;
  const shaped = itemsInShape(
    await slotVersions(tx, slot),
    tableId,
    sv,
    await rowItems(tx, tableId, rowId, constsOf(tx, slot), ev.seq),
  );
  if (!shaped.ok)
    throw new ApplyError(
      "inconsistent",
      ev.seq,
      `item ${shaped.item.event}/${shaped.item.target}/${shaped.item.k} of ${rowId} does not convert to version ${sv} (${shaped.why})`,
    );
  const items: SettleItem[] = shaped.items;
  const { openCells, count } = await cellsOf(tx, table, rowId);
  const origin = await tx.query<{ table_id: string }>(
    "SELECT table_id FROM row_origins WHERE row_id = $1",
    [rowId],
  );
  const keyFrom = await keyFromOf(tx, ev, p, table);
  return {
    table,
    items,
    openCells,
    count,
    sv,
    knownSv,
    rowTable: origin.rows[0]?.table_id ?? null,
    ...(keyFrom !== undefined ? { keyFrom } : {}),
  };
}

/**
 * The row a caller's op took its key from (the head's `ops/<i>/target.key_from`, 09 §5.7), if the
 * op is one giving a row its key by transfer. Only a caller's write giving a row without a key its
 * key has it: one with a key field's item that did not create its row. A revert's write-backs, a
 * decision's write and a write by key creating its row never do, and their head is not read.
 */
async function keyFromOf(
  tx: ReadTx,
  ev: ApplyEvent,
  p: Parsed,
  table: CompiledBaseTable,
): Promise<string | undefined> {
  const keyFields = table.time.type !== "state" ? table.external_key : undefined;
  if (keyFields === undefined || p.present["revert"] !== undefined) return undefined;
  const target = p.present["target"] as Obj;
  const index = target["op_index"];
  if (typeof index !== "number" || target["created"] === true) return undefined;
  const givesKey = p.paths.some((path) => {
    const m = /^fields\/([^/]+)\/\d+$/.exec(path);
    return m !== null && (keyFields as readonly string[]).includes(m[1] as string);
  });
  if (!givesKey) return undefined;
  const head = await headOf(tx, Number(ev.header["op"]));
  const t = head?.present[`ops/${index}/target`] as Obj | undefined;
  const from = t?.["key_from"];
  return typeof from === "string" ? from : undefined;
}

/**
 * The operation's `write.head`, parsed, if its first event is one: read once an operation in a
 * transaction, however many of its `write.base` events ask (a request of N ops would otherwise read
 * and parse a head growing with N, N times). The last operation asked is kept, by transaction, for
 * one call of `applyEvents`, so the entry can outlast its operation within the call. That does no
 * harm: an operation's head is asked for by its own events only (`write.base`, `source.recorded`).
 * A deletion's events, which hold a head's blocks or give them back, do not ask for it; one that
 * did would have to drop the entry first.
 */
const heads = new WeakMap<
  ReadTx,
  { op: number; head: Parsed | undefined; stored: ApplyEvent | undefined }
>();
async function headEventOf(
  tx: ReadTx,
  op: number,
): Promise<{ head: Parsed | undefined; stored: ApplyEvent | undefined }> {
  const kept = heads.get(tx);
  if (kept !== undefined && kept.op === op) return kept;
  const stored = (await readEvents(tx, op as Seq, op as Seq))[0];
  const head =
    stored !== undefined && stored.header["type"] === "write.head" ? parsed(stored) : undefined;
  const entry = { op, head, stored: head !== undefined ? stored : undefined };
  heads.set(tx, entry);
  return entry;
}
const headOf = async (tx: ReadTx, op: number) => (await headEventOf(tx, op)).head;

// --- writing -----------------------------------------------------------------------------------

/**
 * The member that is an event's `actor` (09 §5.3): registered before it, and neither revoked nor
 * disabled. `apply` stops otherwise, where a user or a connection never registered is taken as is.
 */
async function actingMember(
  tx: Tx,
  seq: Seq,
  id: string,
): Promise<{ readonly scopes: string | null }> {
  const r = await tx.query<{ state: string; scopes: string | null }>(
    "SELECT state, scopes FROM principals WHERE id = $1 AND kind = 'member'",
    [id],
  );
  const m = r.rows[0];
  if (m === undefined)
    throw new ApplyError("inconsistent", seq, `the actor ${id} is a member never registered`);
  if (m.state !== "active")
    throw new ApplyError("inconsistent", seq, `the actor ${id} is a ${m.state} member`);
  return m;
}

/**
 * Stops unless every slot of the range `slots` (JSON; null: all) is in the log and not removed. A
 * wholly deleted slot stays named in a range (its ID is never used again): one deleted already
 * (`deleted_slot_ids`), or one a replay leaves unapplied (`deletedSlots`, its slot never made), is
 * as good as a slot here (09 «Deleting a whole slot»).
 */
async function slotsInLog(
  tx: Tx,
  seq: Seq,
  slots: string | null,
  opts: ApplyOptions,
): Promise<void> {
  const ids = slots === null ? [] : (JSON.parse(slots) as string[]);
  const others = ids.filter((id) => opts.deletedSlots?.has(id) !== true);
  if (others.length === 0) return;
  // A `slot.removed` takes its row out of `slots` when applied, so a count short of the list means
  // one is missing or gone. This check relies on that; if removed slots ever stay as rows, filter
  // them out here.
  const list = others.map((_, i) => `$${i + 1}`).join(", ");
  const found = await tx.query<{ n: unknown }>(
    `SELECT count(*) AS n FROM (SELECT id FROM slots WHERE id IN (${list})
       UNION SELECT slot_id FROM deleted_slot_ids WHERE slot_id IN (${list})) x`,
    others,
  );
  if (Number(found.rows[0]?.n) !== others.length) {
    throw new ApplyError("inconsistent", seq, "the range names a slot not in the log");
  }
}

async function one(
  tx: Tx,
  seq: Seq,
  sql: string,
  params: readonly (string | number | null)[],
  what: string,
) {
  const res = await tx.query(sql, params);
  if (res.affectedRows !== 1) throw new ApplyError("inconsistent", seq, what);
}

async function insert(tx: Tx, table: string, columns: readonly string[], row: readonly SqlValue[]) {
  await insertAll(tx, table, columns, [row]);
}

/**
 * At most this many bind parameters a statement: PostgreSQL and PGlite take 65,535; well under it,
 * so that a statement's text and its parameters stay of a moderate size.
 */
const MAX_PARAMS = 30_000;

/**
 * The rows of one change, in their order, with one statement a batch, not one a row (a row's
 * version table and source table rows are one a field). The rows are those one
 * statement each would insert; a batch that fails fails the transaction, as one row would.
 */
async function insertAll(
  tx: Tx,
  table: string,
  columns: readonly string[],
  rows: readonly (readonly SqlValue[])[],
) {
  const cols = columns.map((x) => (x.startsWith("f_") ? `"${x}"` : x)).join(", ");
  const per = Math.max(1, Math.floor(MAX_PARAMS / Math.max(1, columns.length)));
  for (let i = 0; i < rows.length; i += per) {
    const batch = rows.slice(i, i + per);
    const params: SqlValue[] = [];
    const tuples = batch.map((row) => {
      if (row.length !== columns.length) throw new Error(`a row of ${table} of the wrong width`);
      const at = params.length;
      params.push(...row);
      return `(${row.map((_, k) => `$${at + k + 1}`).join(", ")})`;
    });
    await tx.query(`INSERT INTO ${table} (${cols}) VALUES ${tuples.join(", ")}`, params);
  }
}

/**
 * Sets `entity_keys` rows: a key from the log that does not convert to the current version's shape
 * is the log at odds with this kernel.
 */
/** The sv a physical table was built in, from its name (`t_<table>_v<sv>`). */
const builtIn = (physical: string): number => Number(/_v([1-9][0-9]*)$/.exec(physical)?.[1] ?? 0);

async function keyed(seq: Seq, f: () => Promise<void>): Promise<void> {
  try {
    await f();
  } catch (e) {
    if (e instanceof KeyConversionError) throw new ApplyError("inconsistent", seq, e.message);
    throw e;
  }
}

/**
 * Tests only: one change made as `apply` makes it, for a state no public operation reaches in this
 * version (store-pglite entity-keys-erasure.test). The same code, not a copy of it.
 */
export function writeChangeForTests(tx: Tx, seq: Seq, c: Change): Promise<void> {
  return write(tx, seq, c);
}

export async function write(tx: Tx, seq: Seq, c: Change, opts: ApplyOptions = {}): Promise<void> {
  switch (c.kind) {
    case "tenant_id":
      // The current tenant ID follows the latest genesis or import event (§8 `meta`).
      await tx.query(
        `INSERT INTO meta (key, value) VALUES ('tenant_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [c.tenant_id],
      );
      return;
    case "principal_insert": {
      const r = c.row;
      const byMember = r.issuer !== null && isId("member", r.issuer);
      if (byMember) {
        const m = await actingMember(tx, seq, r.issuer as string);
        if (!(JSON.parse(m.scopes ?? "[]") as string[]).includes("saveslot.connect"))
          throw new ApplyError("inconsistent", seq, `member ${r.issuer} may not issue connections`);
      }
      // 09 §5.3: not asked of a connection the user issues, whose events earlier versions took.
      if (byMember || r.kind === "member") await slotsInLog(tx, seq, r.slots, opts);
      await one(
        tx,
        seq,
        `INSERT INTO principals
           (id, kind, name, scopes, slots, via, client, state, registered_seq, issuer)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING`,
        [
          r.id,
          r.kind,
          r.name,
          r.scopes,
          r.slots,
          r.via,
          r.client,
          r.state,
          r.registered_seq,
          r.issuer,
        ],
        `principal ${r.id} is already registered`,
      );
      return;
    }
    case "principal_rename":
      await one(
        tx,
        seq,
        "UPDATE principals SET name = $1 WHERE id = $2 AND kind IN ('connection', 'member')",
        [c.name, c.id],
        `no connection or member ${c.id} to update`,
      );
      return;
    case "principal_revoke": {
      const byMember = isId("member", c.actor);
      if (byMember) await actingMember(tx, seq, c.actor);
      const ofMember = isId("member", c.id);
      if (byMember || c.accountDeleted || ofMember) {
        const r = await tx.query<{ issuer: string | null; state: string }>(
          "SELECT issuer, state FROM principals WHERE id = $1",
          [c.id],
        );
        const issuer = r.rows[0]?.issuer ?? null;
        // 09 §5.3: a member revokes itself or a connection it issued; an account deleted takes a
        // member or a connection a member issued.
        const own = byMember
          ? c.id === c.actor || issuer === c.actor
          : ofMember || (issuer !== null && isId("member", issuer));
        if (!own)
          throw new ApplyError(
            "inconsistent",
            seq,
            byMember
              ? `member ${c.actor} did not issue ${c.id}`
              : `${c.id} is neither a member nor issued by one`,
          );
        // Nor does the kernel revoke again. Not asked of any other revocation of a connection: a
        // log earlier versions took stays taken.
        const state = r.rows[0]?.state;
        if (state !== undefined && state !== "active")
          throw new ApplyError("inconsistent", seq, `${c.id} is ${state} already`);
      }
      await one(
        tx,
        seq,
        "UPDATE principals SET state = 'revoked' WHERE id = $1 AND kind IN ('connection', 'member')",
        [c.id],
        `no connection or member ${c.id} to update`,
      );
      return;
    }
    case "principal_scope_change": {
      // 09 §5.3 `principal.scope_changed`: an active connection or member registered before it; a
      // connection's scopes stay as they are, a member's may change; every slot of the range is in
      // the log and not removed (a removed slot is no longer in `slots`). The kernel writes none
      // other: stop on it.
      const r = await tx.query<{ kind: string; state: string; scopes: string | null }>(
        "SELECT kind, state, scopes FROM principals WHERE id = $1",
        [c.id],
      );
      const p = r.rows[0];
      if (p?.kind !== "connection" && p?.kind !== "member") {
        throw new ApplyError("inconsistent", seq, `no connection or member ${c.id} to change`);
      }
      if (p.state !== "active") {
        throw new ApplyError("inconsistent", seq, `${p.kind} ${c.id} is ${p.state}`);
      }
      if (p.kind === "connection" && p.scopes !== c.scopes) {
        throw new ApplyError("inconsistent", seq, `the scopes of connection ${c.id} change`);
      }
      await slotsInLog(tx, seq, c.slots, opts);
      await one(
        tx,
        seq,
        // The seq of its latest range change, for activity (02 §8 `principals`, from format 8).
        `UPDATE principals SET slots = $1, scope_seq = $3, scopes = $4
          WHERE id = $2 AND kind IN ('connection', 'member')`,
        [c.slots, c.id, seq, c.scopes],
        `no connection or member ${c.id} to update`,
      );
      return;
    }
    case "principals_disable":
      await tx.query(
        "UPDATE principals SET state = 'disabled' WHERE kind <> 'system' AND state = 'active'",
      );
      return;
    case "principal_import_user": {
      const r = c.row;
      // Registered by the imported log: the same user, kept with its registration, active again.
      await one(
        tx,
        seq,
        `INSERT INTO principals (id, kind, name, scopes, slots, via, client, state, registered_seq)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO UPDATE SET state = 'active' WHERE principals.kind = 'user'`,
        [r.id, r.kind, r.name, r.scopes, r.slots, r.via, r.client, r.state, r.registered_seq],
        `principal ${r.id} is registered, and not as a user`,
      );
      return;
    }
    case "request_key":
      // A key may be used again once its window has passed: each operation keeps its own row and
      // the latest is the one a request meets. The earlier one's row stays, so that taking a later
      // operation away (a whole slot's tombstone) leaves the key as a replay without it has it.
      await tx.query(
        `INSERT INTO request_keys (key, op, at, fingerprint) VALUES ($1, $2, $3, $4)
         ON CONFLICT (key, op) DO UPDATE SET at = EXCLUDED.at, fingerprint = EXCLUDED.fingerprint`,
        [c.key, c.op, c.at, c.fingerprint],
      );
      return;
    case "source":
      await one(
        tx,
        seq,
        `INSERT INTO sources (seq, source_id, kind, level, slot_id, deletion_state)
         VALUES ($1, $2, $3, $4, $5, 'present') ON CONFLICT DO NOTHING`,
        [c.seq, c.source_id, c.source_kind, c.level, c.slot],
        `source ${c.source_id} is already recorded`,
      );
      return;
    case "slot_insert":
      await one(
        tx,
        seq,
        "INSERT INTO slots (id, name, timezone) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING",
        [c.id, c.name, c.timezone],
        `slot ${c.id} already exists`,
      );
      return;
    case "slot_policy":
      // A change (v = 2): the slot is there (not removed) and its policy at the version before;
      // anything else is not this log's state, and apply stops (09 §5.4).
      await one(
        tx,
        seq,
        c.change
          ? "UPDATE slots SET policy_seq = $1, policy_version = $2 WHERE id = $3 AND policy_version = $2 - 1"
          : "UPDATE slots SET policy_seq = $1, policy_version = $2 WHERE id = $3",
        [c.seq, c.policy_version, c.id],
        c.change
          ? `slot ${c.id} missing, or its policy not at version ${c.policy_version - 1}`
          : `no slot ${c.id}`,
      );
      return;
    case "ddl":
      if (c.sql !== "") await tx.exec(c.sql);
      await letReaderRead(tx, c.read);
      return;
    case "drop":
      // A live removal's bound, timed by the store; a replay, an import, or a store with no other
      // process to wait for, runs them as they are.
      if (opts.dropWaitMs !== undefined && tx.execBounded !== undefined) {
        if (c.statements.length > 0) await tx.execBounded(c.statements, opts.dropWaitMs);
        return;
      }
      for (const sql of c.statements) await tx.exec(sql);
      return;
    case "catalog_insert":
      await tx.query(
        "INSERT INTO catalog (table_id, sv, slot_id, structure) VALUES ($1, $2, $3, $4)",
        [c.table_id, c.sv, c.slot, c.structure],
      );
      return;
    case "slot_remove":
      for (const t of c.tables) {
        await tx.query("DELETE FROM counts WHERE table_id = $1", [t]);
        await tx.query("DELETE FROM erased_stretches WHERE table_id = $1", [t]);
        await tx.query("DELETE FROM deletion_versions WHERE table_id = $1", [t]);
        // Kept for the rule's sake (02-architecture §8 «Storage format v1»): only a slot no write ever
        // reached is removed (ops/slots.ts `assertEmpty`), so no table of it, current or retired,
        // has a row here.
        await tx.query("DELETE FROM entity_keys WHERE table_id = $1", [t]);
      }
      await tx.query("DELETE FROM catalog WHERE slot_id = $1", [c.slot]);
      await lockSlotRow(tx, c.slot, opts);
      await one(tx, seq, "DELETE FROM slots WHERE id = $1", [c.slot], `no slot ${c.slot}`);
      return;
    case "counts_init":
      await tx.query("INSERT INTO counts (table_id, partition_key, row_count) VALUES ($1, '', 0)", [
        c.table_id,
      ]);
      return;
    case "version_switch":
      if (c.from !== undefined) {
        // From an earlier version: it is retired, the pending draft's version becomes current.
        await one(
          tx,
          seq,
          "UPDATE schema_versions SET state = 'retired' WHERE slot_id = $1 AND sv = $2 AND state = 'current'",
          [c.slot, c.from],
          `version ${c.from} of ${c.slot} is not current`,
        );
        await one(
          tx,
          seq,
          `UPDATE schema_versions SET state = 'current', switched_seq = $4
           WHERE slot_id = $1 AND sv = $2 AND draft_id = $3 AND state = 'pending'`,
          [c.slot, c.sv, c.draft_id, seq],
          `version ${c.sv} of ${c.slot} is not the pending draft ${c.draft_id}`,
        );
        await one(
          tx,
          seq,
          "UPDATE slots SET current_sv = $1, name = $2, timezone = $3 WHERE id = $4",
          [c.sv, c.name, c.timezone, c.slot],
          `no slot ${c.slot}`,
        );
        // The migration that built it is over (08 «State machine»).
        if (c.migration !== undefined)
          await one(
            tx,
            seq,
            `UPDATE migrations SET state = 'switched'
             WHERE id = $1 AND slot_id = $2 AND target_sv = $3 AND state = 'started'`,
            [c.migration, c.slot, c.sv],
            `migration ${c.migration} of ${c.slot} to version ${c.sv} is not started`,
          );
        return;
      }
      // The slot's first version (a slot being created): no earlier version to retire.
      await tx.query(
        `INSERT INTO schema_versions (slot_id, sv, compiled_seq, draft_id, state, switched_seq)
         VALUES ($1, $2, $3, $4, 'current', $5)`,
        [c.slot, c.sv, c.compiled_seq, c.draft_id, seq],
      );
      await one(
        tx,
        seq,
        "UPDATE slots SET current_sv = $1, name = $2, timezone = $3 WHERE id = $4",
        [c.sv, c.name, c.timezone, c.slot],
        `no slot ${c.slot}`,
      );
      return;
    case "version_pending":
      // A number taken once is not taken again: a second draft of the same number is the log at
      // odds with itself.
      await one(
        tx,
        seq,
        `INSERT INTO schema_versions (slot_id, sv, compiled_seq, draft_id, state)
         VALUES ($1, $2, $3, $4, 'pending') ON CONFLICT (slot_id, sv) DO NOTHING`,
        [c.slot, c.sv, c.compiled_seq, c.draft_id],
        `version ${c.sv} of ${c.slot} is taken already`,
      );
      return;
    case "version_given_up":
      await one(
        tx,
        seq,
        `UPDATE schema_versions SET state = $1
         WHERE slot_id = $2 AND draft_id = $3 AND state = 'pending'`,
        [c.state, c.slot, c.draft_id],
        `no pending draft ${c.draft_id} in ${c.slot}`,
      );
      return;
    case "migration_start":
      // The slot at the version it starts from, the draft pending at the one it goes to, and no
      // other migration of the slot running (08 «State machine»: one change at a time); else the log is at
      // odds with itself.
      await one(
        tx,
        seq,
        `INSERT INTO migrations (id, slot_id, draft_id, from_sv, target_sv, state)
         SELECT $1, $2, $3, $4, $5, 'started'
         WHERE EXISTS (SELECT 1 FROM slots WHERE id = $2 AND current_sv = $4)
           AND EXISTS (SELECT 1 FROM schema_versions
                       WHERE slot_id = $2 AND sv = $5 AND draft_id = $3 AND state = 'pending')
           AND NOT EXISTS (SELECT 1 FROM migrations
                           WHERE slot_id = $2 AND state NOT IN ('switched', 'failed'))`,
        [c.id, c.slot, c.draft_id, c.from, c.to],
        `migration ${c.id}: ${c.slot} not at version ${c.from}, draft ${c.draft_id} not pending at ${c.to}, or a migration running`,
      );
      return;
    case "migration_fail":
      // A migration started and not over, of this slot; its version, still pending, failed with it
      // (08 «State machine»: the earlier version stays current, nothing else changed).
      await one(
        tx,
        seq,
        `UPDATE schema_versions SET state = 'failed'
         WHERE (slot_id, sv) IN (SELECT slot_id, target_sv FROM migrations
                                 WHERE id = $1 AND slot_id = $2 AND state = 'started')
           AND state = 'pending'`,
        [c.id, c.slot],
        `migration ${c.id} of ${c.slot} is not started, or its version not pending`,
      );
      await one(
        tx,
        seq,
        "UPDATE migrations SET state = 'failed' WHERE id = $1 AND slot_id = $2 AND state = 'started'",
        [c.id, c.slot],
        `migration ${c.id} of ${c.slot} is not started`,
      );
      return;
    case "item_insert": {
      const r = c.row;
      await one(
        tx,
        seq,
        `INSERT INTO pending_items (id, type, slot_id, target_table, target_row, state, version_op)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.type, r.slot_id, r.target_table, r.target_row, r.state, r.version_op],
        `item ${r.id} already exists`,
      );
      return;
    }
    case "item_update":
      await tx.query(
        `UPDATE pending_items SET state = COALESCE($2, state), decision = COALESCE($3, decision),
           version_op = COALESCE($4, version_op), other_writer = other_writer OR $5 WHERE id = $1`,
        [c.id, c.state ?? null, c.decision ?? null, c.version_op ?? null, c.other_writer === true],
      );
      return;
    case "entries_insert":
      for (const e of c.entries) {
        await tx.query(
          "INSERT INTO pending_entries (item_id, n, content_seq, content_path) VALUES ($1, $2, $3, $4)",
          [e.item, e.n, e.seq, e.path],
        );
      }
      return;
    case "entries_drop":
      for (const g of c.groups) {
        await tx.query(
          `DELETE FROM pending_entries WHERE item_id = $1
             AND (content_path = $2 OR left(content_path, length($2) + 1) = $2 || '/')`,
          [c.item, g],
        );
      }
      for (const p of c.paths) {
        await tx.query("DELETE FROM pending_entries WHERE item_id = $1 AND content_path = $2", [
          c.item,
          p,
        ]);
      }
      return;
    case "flag_insert": {
      const r = c.row;
      await tx.query(
        `INSERT INTO flags (table_id, row_id, flag, item_id, fields, spans)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [r.table_id, r.row_id, r.flag, r.item_id, r.fields, r.spans],
      );
      return;
    }
    case "flag_valid":
      await tx.query("UPDATE flags SET spans = $2 WHERE item_id = $1", [c.item, c.spans]);
      return;
    case "flags_drop":
      await tx.query("DELETE FROM flags WHERE item_id = $1", [c.item]);
      return;
    case "rows_insert":
      await insertAll(tx, c.table, c.columns, c.rows);
      return;
    case "base_sources_reverted":
      await one(
        tx,
        seq,
        `UPDATE base_sources SET reverted = $1
         WHERE event_seq = $2 AND row_id = $3 AND field_id = $4 AND k = $5 AND n = 0`,
        [c.reverted, c.event, c.row_id, c.field, c.k],
        `no item ${c.event}/${c.field}/${c.k} of ${c.row_id} in the source table`,
      );
      await tx.query(
        `UPDATE base_sources SET reverted = $1
         WHERE event_seq = $2 AND row_id = $3 AND field_id = $4 AND k = $5 AND n > 0`,
        [c.reverted, c.event, c.row_id, c.field, c.k],
      );
      return;
    case "base_sources_given":
      await tx.query(
        `UPDATE base_sources SET given_seq = $1, given_path = $2
         WHERE event_seq = $3 AND row_id = $4 AND field_id = $5 AND k = $6`,
        [c.given_seq, c.given_path, c.event, c.row_id, c.field, c.k],
      );
      return;
    case "base_sources_row":
      await tx.query("DELETE FROM base_sources WHERE row_id = $1", [c.row_id]);
      await insertAll(tx, "base_sources", c.columns, c.rows);
      return;
    case "row_origin_drop":
      await tx.query("DELETE FROM row_origins WHERE row_id = $1", [c.row_id]);
      await tx.query("DELETE FROM entity_keys WHERE entity_id = $1", [c.row_id]);
      return;
    case "sources_state":
      await tx.query("UPDATE sources SET deletion_state = $2 WHERE seq = ANY($1)", [
        [...c.seqs],
        c.state,
      ] as never);
      return;
    case "deletion_insert":
      await tx.query(
        `INSERT INTO deletions (id, kind, state, due_at, confirmed_seq, slot_id)
         VALUES ($1, $2, 'pending', $3, $4, $5)`,
        [c.id, c.deletion_kind, c.due_at, c.confirmed_seq, c.slot_id ?? null],
      );
      return;
    case "slot_freeze": {
      // 09 §5.9 «Deleting a whole slot»: frozen from the confirmation on; a slot not in the materialized
      // state (not replayed, or never in a restored log) has nothing to freeze.
      const r = await tx.query<{ frozen_by: string | null }>(
        "SELECT frozen_by FROM slots WHERE id = $1",
        [c.slot],
      );
      const row = r.rows[0];
      if (row === undefined) return;
      if (row.frozen_by !== null)
        throw new ApplyError("inconsistent", seq, `slot ${c.slot} is frozen by ${row.frozen_by}`);
      await tx.query("UPDATE slots SET frozen_by = $2 WHERE id = $1", [c.slot, c.deletion]);
      return;
    }
    case "slot_unfreeze": {
      const r = await tx.query<{ frozen_by: string | null }>(
        "SELECT frozen_by FROM slots WHERE id = $1",
        [c.slot],
      );
      const row = r.rows[0];
      if (row === undefined) return;
      if (row.frozen_by !== c.deletion)
        throw new ApplyError("inconsistent", seq, `slot ${c.slot} is not frozen by ${c.deletion}`);
      await tx.query("UPDATE slots SET frozen_by = NULL WHERE id = $1", [c.slot]);
      return;
    }
    case "slot_blocks_clear":
      await clearSlotBlocks(tx, c.by, c.slot, c.upto);
      return;
    case "slot_purge": {
      // Before its read records are cleared: a record being written is among those cleared, and one
      // written after this commits finds the slot deleted.
      await lockSlotRow(tx, c.slot, opts);
      const r = await tx.query<{ frozen_by: string | null }>(
        "SELECT frozen_by FROM slots WHERE id = $1",
        [c.slot],
      );
      const row = r.rows[0];
      if (row !== undefined && row.frozen_by !== c.deletion)
        throw new ApplyError(
          "inconsistent",
          seq,
          `slot ${c.slot} is not frozen by ${c.deletion}, whose tombstone this is`,
        );
      await sameConfirmation(tx, seq, c);
      await purgeSlot(tx, c.slot, c.tables);
      return;
    }
    case "deletion_close": {
      // The tombstone's own deletion, if it is in the table already, is of the same slot.
      if (c.closed_by === null) {
        const r = await tx.query<{ slot_id: string | null }>(
          "SELECT slot_id FROM deletions WHERE id = $1",
          [c.id],
        );
        const had = r.rows[0];
        if (had !== undefined && had.slot_id !== c.slot_id)
          throw new ApplyError(
            "inconsistent",
            seq,
            `deletion ${c.id} is of slot ${String(had.slot_id)}, not ${c.slot_id}`,
          );
      }
      await tx.query(
        `INSERT INTO deletions (id, kind, state, due_at, confirmed_seq, slot_id, closed_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, slot_id = EXCLUDED.slot_id,
           closed_by = EXCLUDED.closed_by`,
        [c.id, c.deletion_kind, c.state, c.due_at, c.confirmed_seq, c.slot_id, c.closed_by],
      );
      return;
    }
    case "deleted_slot":
      await tx.query(
        "INSERT INTO deleted_slot_ids (slot_id, max_table, max_rule) VALUES ($1, $2, $3)",
        [c.slot, c.max_table, c.max_rule],
      );
      return;
    case "marks_unspan": {
      let held: Promise<ReadonlySet<string>> | undefined;
      for (const x of c.targets) {
        const marked = await tx.query(
          "SELECT 1 FROM affected_marks WHERE table_id = $1 AND target = $2 LIMIT 1",
          [x.table, x.row],
        );
        if (marked.rows.length === 0) continue;
        for (const v of x.versions) {
          if (!/^t_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}__ver$/.test(v))
            throw new Error(`not a version table: ${JSON.stringify(v)}`);
        }
        const left =
          x.versions.length === 0
            ? []
            : (
                await tx.query(
                  `${x.versions.map((v) => `SELECT 1 FROM "${v}" WHERE row_id = $1`).join(" UNION ALL ")} LIMIT 1`,
                  [x.row],
                )
              ).rows;
        held ??= left.length === 0 ? touchedByOthersPending(tx, c.deletion) : undefined;
        if (left.length === 0 && !(await held)?.has(`${x.table}/${x.row}`)) {
          await tx.query("DELETE FROM affected_marks WHERE table_id = $1 AND target = $2", [
            x.table,
            x.row,
          ]);
          continue;
        }
        await tx.query(
          `UPDATE affected_marks SET valid_from = NULL, valid_to = NULL
           WHERE table_id = $1 AND target = $2 AND valid_from IS NOT NULL`,
          [x.table, x.row],
        );
        // The same mark once: its stretches were what told them apart.
        await tx.query(
          `DELETE FROM affected_marks a USING affected_marks b
           WHERE a.table_id = $1 AND a.target = $2 AND b.table_id = $1 AND b.target = $2
             AND a.read_id = b.read_id AND a.reason = b.reason AND a.since_op = b.since_op
             AND a.lifted_by IS NOT DISTINCT FROM b.lifted_by AND a.id > b.id`,
          [x.table, x.row],
        );
      }
      return;
    }
    case "deletion_execute":
      await one(
        tx,
        seq,
        "UPDATE deletions SET state = 'executed' WHERE id = $1 AND state = 'pending'",
        [c.id],
        `no pending deletion ${c.id}`,
      );
      return;
    case "blocks_clear":
      await clearBlocks(tx as Tx, c.tombstone, c.positions);
      // The entity key index keeps no text a tombstone cleared: each key whose creating event had
      // a key block cleared is computed again from what is stored (recomputing one not cleared
      // gives it again as it was).
      await keyed(seq, () => entityKeysAfterClear(tx, c.positions));
      // The copies of the premise declarations' business times (09 §5.7): a replay finds the block
      // removed and has none either.
      for (const p of c.positions) {
        const m = PREMISE_TIME.exec(p.path);
        if (m !== null)
          await tx.query(
            "UPDATE premise_decls SET valid = NULL WHERE op = $1 AND op_index = $2 AND decl_index = $3",
            [p.seq, Number(m[1]), Number(m[2])],
          );
      }
      return;
    case "entries_at_drop":
      for (const p of c.positions) {
        await tx.query("DELETE FROM pending_entries WHERE content_seq = $1 AND content_path = $2", [
          p.seq,
          p.path,
        ]);
        // A cleared block's dependencies: a replay finds the block removed and records none.
        await tx.query("DELETE FROM block_deps WHERE seq = $1 AND path = $2", [p.seq, p.path]);
      }
      return;
    case "constants_renumber":
      for (const x of c.items) {
        await tx.query(
          "UPDATE base_sources SET k = $1 WHERE event_seq = $2 AND row_id = $3 AND field_id = $4 AND k = $5",
          [x.to, x.event, x.row, x.field, x.k],
        );
        for (const t of x.physical)
          await tx.query(
            `UPDATE ${t}__ver SET src_k = $1
             WHERE row_id = $2 AND src_event = $3 AND src_field = $4 AND src_k = $5`,
            [x.to, x.row, x.event, x.field, x.k],
          );
      }
      return;
    case "stretch_erase":
      // The stretch first: which closed cells give a version reads it (../store/version-ops.ts).
      await tx.query(
        "INSERT INTO erased_stretches (table_id, row_id, rec_from, rec_to) VALUES ($1, $2, $3, $4)",
        [c.table_id, c.row_id, c.o, c.c],
      );
      for (const t of c.physical) {
        if (t.retired !== undefined && t.retired < c.c) {
          await eraseRetiredIn(tx, t, c.row_id, c.o);
          continue;
        }
        await eraseStretchIn(tx, `${t.name}__ver`, c.row_id, c.o, c.c);
        if (t.timeless) await tx.query(lastVerSql(t.name), [c.row_id]);
      }
      {
        // A keyed entity's `last_ver`, from the latest physical table of its table (the current
        // one, or the one it was retired with), as `entity_keys` takes it; nothing without a row.
        const state = c.physical.filter((t) => !t.timeless).map((t) => t.name);
        const latest = state.sort((a, b) => builtIn(b) - builtIn(a))[0];
        if (latest !== undefined) await setEntityLastVer(tx, c.table_id, latest, c.row_id);
      }
      return;
    case "request_keys_drop":
      await tx.query("DELETE FROM request_keys WHERE op = ANY($1)", [[...c.ops]] as never);
      return;
    case "group_key_clear":
      await tx.query("UPDATE partitions SET group_key = NULL WHERE partition_id = ANY($1)", [
        [...c.partitions],
      ] as never);
      return;
    case "deletion_cancel":
      await one(
        tx,
        seq,
        "UPDATE deletions SET state = 'cancelled' WHERE id = $1 AND state = 'pending'",
        [c.id],
        `no pending deletion ${c.id}`,
      );
      return;
    case "pending_release":
      await tx.query("DELETE FROM pending_blocks WHERE deletion_seq = $1", [c.deletion_seq]);
      return;
    case "pending_blocks":
      for (const p of c.positions) {
        await tx.query("INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, $3)", [
          p.seq,
          p.path,
          c.deletion_seq,
        ]);
      }
      return;
    case "row_origin":
      if (c.fresh === true) {
        await tx.query(
          "INSERT INTO row_origins (row_id, table_id, origin_seq) VALUES ($1, $2, $3)",
          [c.row_id, c.table_id, c.seq],
        );
        return;
      }
      await tx.query(
        `INSERT INTO row_origins (row_id, table_id, origin_seq) VALUES ($1, $2, $3)
         ON CONFLICT (row_id) DO UPDATE SET table_id = EXCLUDED.table_id, origin_seq = EXCLUDED.origin_seq`,
        [c.row_id, c.table_id, c.seq],
      );
      return;
    case "deletion_version":
      await tx.query(
        `INSERT INTO deletion_versions (table_id, row_id, op) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [c.table_id, c.row_id, c.op],
      );
      return;
    case "last_ver":
      await tx.query(lastVerSql(c.table), [c.row_id]);
      return;
    case "entity_key":
      await keyed(seq, async () =>
        setEntityKeys(tx, c.table, c.table.physical.table, await keyVersionsOf(tx, c.table.id), [
          c.entity,
        ]),
      );
      return;
    case "entity_key_last":
      await setEntityLastVer(tx, c.table_id, c.table, c.entity);
      return;
    case "entity_keys_switch":
      for (const x of c.tables) {
        if (x.rebuilt) {
          const versions = await keyVersionsOf(tx, x.table.id);
          await keyed(seq, () => setEntityKeys(tx, x.table, x.table.physical.table, versions));
        } else await setEntityLastVer(tx, x.table.id, x.table.physical.table);
      }
      return;
    case "rows_replace":
      // A row the write allocated has no business row yet: its first event inserts only.
      if (c.fresh !== true) await tx.query(`DELETE FROM "${c.table}" WHERE ${c.key} = $1`, [c.id]);
      await insertAll(tx, `"${c.table}"`, c.columns, c.rows);
      return;
    case "cells":
      for (const x of c.close) {
        const at = c.state ? " AND valid_from = $3" : "";
        const params = c.state
          ? [c.row_id, x.field, x.valid_from, x.rec_from]
          : [c.row_id, x.field, x.rec_from];
        const rec = c.state ? "$4" : "$3";
        // A cell this operation opened is overwritten in place: the version table keeps one
        // version per cell and operation (02-architecture §8 «version table»).
        if (x.rec_from === c.op) {
          await tx.query(
            `DELETE FROM "${c.table}" WHERE row_id = $1 AND field_id = $2${at} AND rec_from = ${rec}`,
            params,
          );
        } else {
          await tx.query(
            `UPDATE "${c.table}" SET rec_to = ${c.state ? "$5" : "$4"}
             WHERE row_id = $1 AND field_id = $2${at} AND rec_from = ${rec}`,
            [...params, c.op],
          );
        }
      }
      await insertAll(tx, `"${c.table}"`, c.columns, c.rows);
      return;
    case "external_key_add": {
      // One entry a key (§5.12): the same row again is nothing new; another row holding it is two
      // rows of one table with one key, which no log the write path makes has. Entries are never
      // removed here (a deletion's recomputing comes with the request applying deletions).
      await tx.query(
        `INSERT INTO external_keys (table_id, key_values, holder_row, state)
         VALUES ($1, $2, $3, 'present') ON CONFLICT (table_id, key_values) DO NOTHING`,
        [c.table_id, c.key_values, c.holder_row],
      );
      const held = await tx.query<{
        holder_row: string;
        yielded_row: string | null;
        state: string;
      }>(
        "SELECT holder_row, yielded_row, state FROM external_keys WHERE table_id = $1 AND key_values = $2",
        [c.table_id, c.key_values],
      );
      const e = held.rows[0];
      if (e === undefined || e.holder_row !== c.holder_row || e.state !== "present")
        throw new ApplyError(
          "inconsistent",
          seq,
          `${c.holder_row} given a key of ${c.table_id} that ${e?.holder_row ?? "no row"} holds`,
        );
      return;
    }
    case "external_key_transfer":
      // The entry the revoked row holds, not yielded and not frozen, moves to the row given the
      // key (09 §5.7); anything else is no log the write path makes.
      await one(
        tx,
        seq,
        `UPDATE external_keys SET holder_row = $3, yielded_row = $4
         WHERE table_id = $1 AND key_values = $2 AND holder_row = $4 AND yielded_row IS NULL
           AND state = 'present'`,
        [c.table_id, c.key_values, c.holder_row, c.yielded_row],
        `${c.holder_row} given a key of ${c.table_id} that ${c.yielded_row} does not hold to yield`,
      );
      return;
    case "external_keys_clear":
      await tx.query("DELETE FROM external_keys WHERE table_id = $1", [c.table_id]);
      return;
    case "table_rebuild": {
      const versions = [
        ...(await slotVersions(tx, c.slot)),
        {
          sv: c.version.sv,
          switchedSeq: seq,
          compiled: c.version.compiled,
          changes: c.version.changes,
        },
      ];
      const spec: RebuildSpec = {
        from: c.from,
        to: c.to,
        map: c.map,
        versions,
        sv: c.version.sv,
        switchSeq: seq,
        switchOp: c.op,
        backfill: c.backfill,
        constOf: constsOf(tx, c.slot),
        listings: listingsBefore(tx, c.to.id, seq),
      };
      for (const id of await rebuildRows(tx, spec)) {
        let planned: Awaited<ReturnType<typeof planRebuildRow>>;
        try {
          planned = await planRebuildRow(tx, spec, id);
        } catch (e) {
          // The log says the switch was made: a value it could not convert is the log at odds
          // with this kernel.
          if (e instanceof RebuildError)
            throw new RebuildFailed("build", seq, `table ${c.to.id}, ${e.message}`);
          throw e;
        }
        for (const x of [...planned.table, ...planned.sources]) await write(tx, seq, x);
      }
      const { business } = physical(c.to);
      await write(tx, seq, {
        kind: "counts_recount",
        table_id: c.to.id,
        business,
        state: c.to.time.type === "state",
      });
      if (c.verify !== undefined) {
        const got = await tableChecksum(tx, c.to);
        if (got.rows !== c.verify.rows || got.checksum !== c.verify.checksum) {
          // Not an error where a later deletion cleared what went into the table, and an earlier
          // release did not list the checksum with it; only for a caller that hears of it.
          const cleared_by =
            opts.onUnchecked === undefined ? [] : await clearedSinceSwitch(tx, seq, c.to.id);
          if (cleared_by.length === 0)
            throw new RebuildFailed(
              "verify",
              seq,
              `table ${c.to.id} rebuilt to ${got.rows} rows, checksum ${got.checksum}; tables/${c.to.id} records ${c.verify.rows}, ${c.verify.checksum}`,
            );
          opts.onUnchecked?.({ switch: seq, table: c.to.id, cleared_by });
        }
      }
      return;
    }
    case "counts_recount":
      await one(
        tx,
        seq,
        `UPDATE counts SET row_count = (SELECT count(*) FROM ${c.business}${c.state ? "" : " WHERE NOT revoked"})
         WHERE table_id = $1 AND partition_key = ''`,
        [c.table_id],
        `no count of ${c.table_id}`,
      );
      return;
    case "counts_add":
      await one(
        tx,
        seq,
        "UPDATE counts SET row_count = row_count + $2 WHERE table_id = $1 AND partition_key = ''",
        [c.table_id, c.delta],
        `no count of ${c.table_id}`,
      );
      return;
    case "derived_rows_clear":
      for (const t of c.tables) {
        if (!/^d_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}$/.test(t))
          throw new Error(`not a derived physical table: ${JSON.stringify(t)}`);
        await tx.query(`DELETE FROM "${t}"`);
      }
      return;
    case "partitions_clear":
      await tx.query("DELETE FROM partitions WHERE derived_table_id = $1", [c.table_id]);
      return;
    case "partition_insert":
      await tx.query(
        "INSERT INTO partitions (derived_table_id, partition_id, group_key) VALUES ($1, $2, $3)",
        [c.table_id, c.partition, c.group_key],
      );
      return;
    case "partition_rekey":
      await one(
        tx,
        seq,
        "UPDATE partitions SET group_key = $3 WHERE derived_table_id = $1 AND partition_id = $2 AND group_key IS NULL",
        [c.table_id, c.partition, c.group_key],
        `no partition ${c.partition} with its key cleared`,
      );
      return;
    case "derived_set":
      await tx.query(`DELETE FROM "${c.table}" WHERE partition_id = $1`, [c.partition]);
      await insert(
        tx,
        `"${c.table}"`,
        ["partition_id", ...c.columns, "ver"],
        [c.partition, ...c.values, c.ver],
      );
      return;
    case "derived_delete":
      await one(
        tx,
        seq,
        `DELETE FROM "${c.table}" WHERE partition_id = $1`,
        [c.partition],
        `no derived row ${c.partition}`,
      );
      return;
    case "derived_reads":
      for (const r of c.rows) {
        await tx.query(
          `INSERT INTO derived_reads (derived_seq, base_table_id, partition_id, rule_version, read_pos)
           VALUES ($1, $2, $3, $4, $5)`,
          [r.derived_seq, r.base_table_id, r.partition_id, r.rule_version, r.read_pos],
        );
      }
      return;
    case "premise_decls":
      for (const r of c.rows) {
        await insert(tx, "premise_decls", Object.keys(r), Object.values(r) as SqlValue[]);
      }
      return;
    case "premise_edges":
      // The latest declaration covering an item for a target is the one in force: latest by its
      // op (operation, then op index), not by when its edge arrives. Edges do not arrive in that
      // order: a request's `write.base` events come after its head, whose blocks are in path order
      // ("ops/10" before "ops/2"). A clearing entry (`*`) is ordered the same way.
      for (const r of c.rows) {
        await tx.query(
          `INSERT INTO premise_edges (item_event, field_id, k, target, decl_op, decl_op_index, decl_index)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (item_event, field_id, k, target) DO UPDATE
             SET decl_op = excluded.decl_op, decl_op_index = excluded.decl_op_index,
                 decl_index = excluded.decl_index
             WHERE (excluded.decl_op, excluded.decl_op_index)
                 > (premise_edges.decl_op, premise_edges.decl_op_index)`,
          [r.item_event, r.field_id, r.k, r.target, r.decl_op, r.decl_op_index, r.decl_index],
        );
      }
      return;
    case "premise_state":
      for (const r of c.rows) {
        const u = await tx.query(
          `UPDATE premise_decls SET state = $4, reason = $5, since = $6
           WHERE op = $1 AND op_index = $2 AND decl_index = $3 RETURNING op`,
          [r.op, r.op_index, r.decl_index, r.state, r.reason, r.since],
        );
        if (u.rows.length !== 1)
          throw new ApplyError(
            "inconsistent",
            seq,
            `premise.changed names a declaration not there: ${r.op}/${r.op_index}/${r.decl_index}`,
          );
      }
      return;
    case "block_deps":
      for (const r of c.rows) {
        await tx.query(
          `INSERT INTO block_deps (seq, path, n, dep_event, dep_field, dep_k, dep_kind)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [r.seq, r.path, r.n, r.dep_event, r.dep_field, r.dep_k, r.dep_kind],
        );
      }
      return;
  }
}

/** What a caller of applyEvents may give besides the events. */
export interface ApplyOptions {
  /**
   * The partitions the caller recomputed for the `write.derived` events among these, by partition
   * ID, on the state those events are applied on: only a live write's derived step gives them
   * (06-derived «Refresh scope and admission of writes»), right after computing its derived writes. Apply takes one
   * in place of recomputing when its table, rule, rule version and key are the event's and the rule
   * reads no derived table (./recomputed.ts).
   */
  readonly recomputed?: ReadonlyMap<string, RecomputedPartition>;
  /**
   * How long dropping a removed slot's tables may wait in all, through the store's `execBounded`,
   * and the lock on its row before that (`lockSlotRow`): only a live `slots.remove` or tombstone
   * gives it (`DROP_WAIT_MS`); a replay or an import gives none, and they then wait as long as it
   * takes.
   */
  readonly dropWaitMs?: number;
  /**
   * A replay's wholly deleted slots (`wholeSlotTombstones`, or an export's manifest): their events
   * are checked on the chain by whoever appended them and not applied, but for each one's own
   * tombstone, which needs nothing but its own metadata (09 §5.9 «Deleting a whole slot»). Only a replay
   * gives it; a live write never meets an event of such a slot after its tombstone.
   */
  readonly deletedSlots?: ReadonlySet<string>;
  /**
   * With `deletedSlots`, a replay's: the stretches of the log over which its base rows are not those
   * its derived writes were made on (./derived-ahead.ts `clearedStretches`), read once for the whole
   * replay by a caller that applies it in parts, or whose log is not all appended yet. Read from
   * the storage where not given.
   */
  readonly clearedStretches?: ClearedStretches;
  /**
   * The rows and entities whose IDs a live write allocated: only the write pipeline gives
   * it, for the events it first appends. A replay, an import, a deletion's or a decision's apply
   * never does, and reads every row in full: what apply makes of the log never depends on it.
   */
  readonly fresh?: FreshRows;
  /**
   * Told of each rebuilt table a replay could not hold to its checksum
   * (./unchecked-rebuilds.ts). Not given: such a table stops the replay, as any other does.
   */
  readonly onUnchecked?: (rebuild: UncheckedRebuild) => void;
  /**
   * With `clearedStretches`, the derived tables the switches replayed so far may have left behind
   * (./left-behind.ts): one for the whole of a replay that applies the log in parts. One of this call
   * where not given.
   */
  readonly leftBehind?: LeftBehind;
  /** Told of each group a replay went past, of a table a switch may have left behind (./left-behind.ts). */
  readonly onPassed?: (group: PassedGroup) => void;
}

/** The row or entity an event's target block names, if any. */
function targetRow(p: Parsed): string | undefined {
  const t = p.present["target"];
  if (t === null || typeof t !== "object" || Array.isArray(t)) return undefined;
  const r = (t as Obj)["row"] ?? (t as Obj)["entity"];
  return typeof r === "string" ? r : undefined;
}

/**
 * The changes of a row's write that do not touch `counts`: `applyEvents` keeps summing count
 * changes across them. Any other change writes the sum first (`applyEvents`).
 */
const COUNT_FREE: ReadonlySet<Change["kind"]> = new Set<Change["kind"]>([
  "rows_insert",
  "rows_replace",
  "cells",
  "base_sources_row",
  "base_sources_reverted",
  "base_sources_given",
  "row_origin",
  "last_ver",
  "entity_key",
  "entity_key_last",
]);

/** Whether a replay leaves `ev` unapplied: an event of a wholly deleted slot but its tombstone. */
function skipped(ev: ApplyEvent, deleted: ReadonlySet<string> | undefined): boolean {
  const slot = ev.header["slot"];
  if (deleted === undefined || typeof slot !== "string" || !deleted.has(slot)) return false;
  if (ev.header["type"] !== "deletion.executed") return true;
  const t = ev.blocks.get("target");
  const v = t?.state === "present" ? t.value : undefined;
  return !(v !== null && typeof v === "object" && !Array.isArray(v) && "upto" in v);
}

const sameRows = (
  given: readonly DerivedRow[],
  r: { readonly rows: readonly DerivedRow[] } | { readonly error: string },
) =>
  "rows" in r &&
  canonicalize(given as unknown as JsonValue) === canonicalize(r.rows as unknown as JsonValue);

/**
 * The fields the `values.resettled` before `seq` list of each row of table `table`: metadata, which no
 * deletion clears. Read once and when first asked for, as `listingsBefore`.
 */
function resettledFields(
  tx: ReadTx,
  table: string,
  seq: Seq,
): () => Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  let read: Promise<ReadonlyMap<string, ReadonlySet<string>>> | undefined;
  const all = async () => {
    const r = await tx.query<{ id: string; fields: string }>(
      // The events first, then the blocks of each by its key, as `listingsBefore` reads them.
      `WITH e AS MATERIALIZED (
         SELECT seq FROM log_events WHERE type = 'values.resettled' AND seq < $2)
       SELECT coalesce(x.b ->> 'row', x.b ->> 'entity') AS id, x.b ->> 'fields' AS fields
       FROM e CROSS JOIN LATERAL (
         SELECT c.body::jsonb AS b FROM log_content c
         WHERE c.seq = e.seq AND c.body IS NOT NULL AND c.path LIKE 'rows/%'
         OFFSET 0) x
       WHERE x.b ->> 'table' = $1`,
      [table, seq],
    );
    const out = new Map<string, Set<string>>();
    for (const x of r.rows) {
      const of = out.get(x.id) ?? new Set<string>();
      for (const f of JSON.parse(x.fields) as string[]) of.add(f);
      out.set(x.id, of);
    }
    return out;
  };
  return () => (read ??= all());
}

/** `present` with every backfill address of `paths` (a cleared block's as `null`). */
function withBackfillAddresses(present: Obj, paths: readonly string[]): Obj {
  const out: Record<string, JsonValue> = { ...present };
  for (const path of paths)
    if (/^backfill(_rows)?\//.test(path) && !(path in out)) out[path] = null;
  return out;
}

/**
 * Applies events in order, in the caller's transaction. Stops at the first event it cannot apply
 * (throws {@link ApplyError}); the caller's transaction then rolls back.
 */
export async function applyEvents(
  tx: Tx,
  events: Iterable<ApplyEvent>,
  given: ApplyOptions = {},
): Promise<void> {
  const left = given.leftBehind ?? new LeftBehind();
  const opts: ApplyOptions = {
    ...given,
    leftBehind: left,
    ...(given.deletedSlots === undefined || given.clearedStretches !== undefined
      ? {}
      : { clearedStretches: await clearedStretches(tx) }),
  };
  // A head read for this call's write.base events is kept for this call only (`headEventOf`).
  heads.delete(tx);
  // Each table's count changes of this call, summed and written once, as the first
  // event that changed it. No statement of the kernel reads `counts.row_count` but `apply`'s own
  // changes: `counts_add` adds to it, `counts_recount` and `counts_init` set it, a slot's removal
  // and purge delete it; nothing else (the reads, the receipt, the derived refresh, the write
  // pipeline) selects from `counts`. So the sum written after the last event gives the row every
  // single addition would have, provided nothing of `apply` that sets or deletes a count runs in
  // between: every change but the few kinds known to leave `counts` alone (`COUNT_FREE`) writes
  // what is summed first.
  const counted = new Map<string, { delta: number; seq: Seq }>();
  const flushCounts = async () => {
    for (const [table_id, { delta, seq }] of counted)
      await write(tx, seq, { kind: "counts_add", table_id, delta }, opts);
    counted.clear();
  };
  const activityWriter = new TableActivityWriter(tx);
  try {
    for (const ev of events) {
      if (skipped(ev, opts.deletedSlots)) continue;
      const p = parsed(ev);
      // A head applied in this call is the one its operation's write.base events ask for: kept as
      // given, so that they do not read back from the log the head this call holds already.
      if (p.type === "write.head") heads.set(tx, { op: ev.seq, head: p, stored: ev });
      if (p.type === "write.head")
        await checkOlderSources(tx, ev.seq, ev.header["slot"] as string | undefined, p.present);
      else if (p.type === "write.base")
        checkCitedOnce(
          ev.seq,
          p.present,
          (await headOf(tx, Number(ev.header["op"] ?? ev.seq)))?.present,
        );
      // A write made on a page (09 §5.6): its sources go together, and only under its `origin`.
      if (p.type === "write.head" && p.present["origin"] !== undefined)
        await checkPageSources(tx, ev.seq, p.present);
      else if (
        p.type === "source.recorded" &&
        (p.present["target"] as Obj)["kind"] === "page_action" &&
        (await headOf(tx, Number(ev.header["op"])))?.present["origin"] === undefined
      )
        throw new ApplyError(
          "invalid",
          ev.seq,
          "invalid event: page_action: not under a write.head with an origin",
        );
      // A fresh row's mark goes at its first event; only a write.base reads nothing then.
      const row = opts.fresh === undefined ? undefined : targetRow(p);
      let fresh = false;
      if (row !== undefined && opts.fresh?.pending(row) === true) {
        opts.fresh.take(row);
        fresh = p.type === "write.base";
      }
      const inputs = await readInputs(tx, ev, p, opts, fresh);
      // What it does to `table_activity`, read once its changes are made (./table-activity.ts).
      const activityEvent: ActivityEvent = {
        type: p.type,
        seq: ev.seq,
        op: (ev.header["op"] as Seq | undefined) ?? ev.seq,
        at: ev.header["at"] as string,
        actor: ev.header["actor"] as string,
        slot: ev.header["slot"] as string | undefined,
        // A switch's backfill blocks by their addresses, cleared ones too, as the step from
        // format 7 reads them (activityBlocksOf).
        present: withBackfillAddresses(p.present, p.paths),
      };
      const slot = ev.header["slot"] as string;
      const fills =
        opts.clearedStretches !== undefined &&
        p.type === "schema.switched" &&
        p.paths.some((x) => x.startsWith("backfill_rows/"));
      const was = fills ? await currentSchema(tx, slot) : undefined;
      for (const c of planEvent(ev, inputs)) {
        if (c.kind === "counts_add") {
          const d = counted.get(c.table_id);
          counted.set(c.table_id, { delta: (d?.delta ?? 0) + c.delta, seq: d?.seq ?? ev.seq });
          continue;
        }
        if (!COUNT_FREE.has(c.kind)) await flushCounts();
        await write(tx, ev.seq, c, opts);
      }
      if (p.type === "deletion.confirmed" && opts.clearedStretches !== undefined)
        for (const c of await refreshAfter(
          tx,
          ev.seq,
          ev.header["slot"] as string,
          opts.clearedStretches,
          left,
          opts.onPassed,
        ))
          await write(tx, ev.seq, c, opts);
      if (was !== undefined)
        for (const t of await leftBySwitch(tx, activityEvent.op, slot, p.paths, was))
          left.left(t, activityEvent.op, ev.seq);
      if (
        opts.clearedStretches !== undefined &&
        (p.type === "schema.switched" || p.type === "values.resettled")
      )
        await noteComputed(tx, activityEvent.op, left);
      await activityWriter.add(activityEvent, await tableActivityOf(tx, activityEvent));
    }
    await flushCounts();
    await activityWriter.flush();
  } finally {
    heads.delete(tx);
  }
}

/**
 * The reads recorded with no slot that covered the slot (02-integrity-and-records "When a whole slot
 * is deleted, only what belongs to it goes"): a catalog of several slots, a list of items or a list
 * or search of sources over several, and an ambiguous `lookup` recorded as `catalog` (of several
 * slots, and before 0.6.0 of one too; 0.6.0 records the slot when every candidate is in one:
 * 07-scope-v1 §7). Their shape holds the opaque IDs of the slots (and, a catalog's, the tables)
 * read, the only part of the record about the slot. Judged by its `slots`: those of this slot only
 * go whole (`whole`); the others keep their shape less this slot's ID and its tables' IDs
 * (`rewritten`, written as JCS, as recorded; `severalShapeWithout`). A list made before its slots
 * were recorded holds none, and is kept.
 */
async function severalSlotShapes(
  tx: Tx,
  slot: string,
  tables: readonly string[],
): Promise<{ whole: string[]; rewritten: { read: string; shape: string }[] }> {
  const r = await tx.query<{ read_id: string; shape: string }>(
    `SELECT read_id, shape FROM read_log
      WHERE slot_id IS NULL AND operation = ANY($1) AND strpos(shape, $2) > 0`,
    [SEVERAL_SHAPE_OPERATIONS, `"${slot}"`] as never,
  );
  const gone = new Set(tables);
  const whole: string[] = [];
  const rewritten: { read: string; shape: string }[] = [];
  for (const x of r.rows) {
    const left = severalShapeWithout(
      x.shape,
      (one) => one === slot,
      (t) => gone.has(t),
    );
    if (left === "whole") whole.push(x.read_id);
    else if (left !== undefined) rewritten.push({ read: x.read_id, shape: left.shape });
  }
  return { whole, rewritten };
}

/**
 * The read records of a wholly deleted slot (09 «Deleting a whole slot»; 03-data-model «Read record»,
 * "When a whole slot is deleted, only what belongs to it goes"): a read of this slot only goes
 * whole, with its rows and its impact query's marks; a read of other slots too keeps all but this
 * slot's rows, and loses its marks on this slot's tables. Last-read entries go by what they name, the
 * slot (`sv`), its rows or entities, or its items, never by the read that gave them: the latest read
 * of another slot's `sv` may be a read of both. Its rows are those its log's headers name, as
 * `row_origins` is without a row whose first write a deletion took. Run first: its items are known
 * from the materialized state still.
 *
 * Which slots a read read is its record's `slot_id`, not its rows: every read that covered one slot
 * only records it, whether the slot was asked for or was all the caller's range held (`pending`'s
 * list, `sources`' list and search, an ambiguous `lookup` all of whose candidates are in one slot;
 * one with a `table_id` records that table's slot too), and one that covered several, a `sql`
 * statement over several slots, a `catalog` or `pending` of several, records none. Its rows cannot
 * tell: a read of another slot whose rows there are none (an empty table, no row matched) has rows
 * of this slot alone.
 */
async function purgeReads(tx: Tx, slot: string, tables: readonly string[]): Promise<void> {
  const lookups = await severalSlotShapes(tx, slot, tables);
  const only = (
    await tx.query<{ read_id: string }>("SELECT read_id FROM read_log WHERE slot_id = $1", [slot])
  ).rows
    .map((x) => x.read_id)
    .concat(lookups.whole);
  for (const x of lookups.rewritten)
    await tx.query("UPDATE read_log SET shape = $2 WHERE read_id = $1", [x.read, x.shape]);
  const t = [...tables];
  const steps: readonly [string, readonly unknown[]][] = [
    ["DELETE FROM affected_marks WHERE read_id = ANY($1) OR table_id = ANY($2)", [only, t]],
    [
      `DELETE FROM last_read WHERE (kind = 'sv' AND target = $1)
         OR (kind = 'ver' AND target IN (SELECT target_row FROM log_events WHERE target_table = ANY($2)))
         OR (kind = 'item' AND target IN (SELECT id FROM pending_items WHERE slot_id = $1))`,
      [slot, t],
    ],
    ["DELETE FROM read_log_rows WHERE read_id = ANY($1) OR table_id = ANY($2)", [only, t]],
    ["DELETE FROM read_log WHERE read_id = ANY($1)", [only]],
  ];
  for (const [sql, args] of steps) await tx.query(sql, args as never);
}

/**
 * Locks the row of a slot about to go, which a read record being written holds until it is committed
 * (audit/reads.ts `withoutDeletedSlots`): live, waiting at most as long as the drop of its tables
 * may (`ApplyOptions.dropWaitMs`), as the tenant's writes queue behind this transaction.
 */
async function lockSlotRow(tx: Tx, slot: string, opts: ApplyOptions): Promise<void> {
  // `execBounded` takes no parameters.
  const lock = `SELECT 1 FROM slots WHERE id = '${slot.replaceAll("'", "''")}' FOR UPDATE`;
  if (opts.dropWaitMs !== undefined && tx.execBounded !== undefined)
    await tx.execBounded([lock], opts.dropWaitMs);
  else await tx.exec(lock);
}

/**
 * A whole slot's tombstone against its deletion's row, where the row is there (a live apply; a
 * replay never applied the confirmation, 09 §5.9 «Deleting a whole slot»): the tombstone names the
 * confirmation's `seq`, `due_at` and `target.upto`, or apply stops. A lower `upto` would leave
 * blocks of the slot uncleared; another `seq` or `due_at` would leave the row as the confirmation
 * set it, where a replay writes the tombstone's, and the two would differ.
 */
async function sameConfirmation(
  tx: Tx,
  seq: Seq,
  c: Extract<Change, { kind: "slot_purge" }>,
): Promise<void> {
  const r = await tx.query<{ confirmed_seq: unknown; due_at: string; slot_id: string | null }>(
    "SELECT confirmed_seq, due_at, slot_id FROM deletions WHERE id = $1",
    [c.deletion],
  );
  const row = r.rows[0];
  if (row === undefined) return;
  if (row.slot_id !== c.slot)
    throw new ApplyError(
      "inconsistent",
      seq,
      `deletion ${c.deletion} is of slot ${String(row.slot_id)}, not ${c.slot}`,
    );
  const confirmed = Number(row.confirmed_seq) as Seq;
  const target = (await readMetaBlocks(tx, [confirmed])).get(confirmed)?.get("target");
  const upto =
    target !== null && typeof target === "object" && !Array.isArray(target)
      ? (target as Obj)["upto"]
      : undefined;
  if (confirmed !== c.confirmed_seq || row.due_at !== c.due_at || upto !== c.upto)
    throw new ApplyError(
      "inconsistent",
      seq,
      `the tombstone of ${c.deletion} does not name its confirmation (seq, due_at, upto)`,
    );
}

/**
 * Deletes everything of a wholly deleted slot from the materialized state (09 §5.9 «Deleting a whole slot»):
 * the rows keyed by its slot ID, by one of its tables (`tables`, every version's, IDs unique in the
 * tenant), or by one of its events (`events.slot`). Its rows in `deletions` stay; the tombstone
 * sets them (`deletion_close`).
 */
async function purgeSlot(tx: Tx, slot: string, tables: readonly string[]): Promise<void> {
  await purgeReads(tx, slot, tables);
  const events = "SELECT seq FROM log_events WHERE slot = $1";
  const items = "SELECT id FROM pending_items WHERE slot_id = $1";
  const bySlot: readonly string[] = [
    `DELETE FROM pending_entries WHERE item_id IN (${items})`,
    "DELETE FROM pending_items WHERE slot_id = $1",
    `DELETE FROM pending_blocks WHERE seq IN (${events}) OR deletion_seq IN (${events})`,
    `DELETE FROM base_sources WHERE event_seq IN (${events})`,
    `DELETE FROM block_deps WHERE seq IN (${events})`,
    `DELETE FROM request_keys WHERE op IN (${events})`,
    `DELETE FROM premise_edges WHERE item_event IN (${events}) OR decl_op IN (${events})`,
    `DELETE FROM premise_decls WHERE op IN (${events})`,
    `DELETE FROM derived_reads WHERE derived_seq IN (${events})`,
    "DELETE FROM sources WHERE slot_id = $1",
    "DELETE FROM catalog WHERE slot_id = $1",
    "DELETE FROM migrations WHERE slot_id = $1",
    "DELETE FROM schema_versions WHERE slot_id = $1",
    "DELETE FROM slots WHERE id = $1",
  ];
  for (const sql of bySlot) await tx.query(sql, [slot]);
  if (tables.length === 0) return;
  const byTable: readonly string[] = [
    "DELETE FROM row_origins WHERE table_id = ANY($1)",
    "DELETE FROM counts WHERE table_id = ANY($1)",
    "DELETE FROM flags WHERE table_id = ANY($1)",
    "DELETE FROM external_keys WHERE table_id = ANY($1)",
    "DELETE FROM field_name_usage WHERE table_id = ANY($1)",
    "DELETE FROM partitions WHERE derived_table_id = ANY($1)",
    "DELETE FROM derived_reads WHERE base_table_id = ANY($1)",
    "DELETE FROM premise_decls WHERE dep_table = ANY($1) OR target_table = ANY($1)",
    // A deletion by source in the slot carried out or confirmed before: its stretches and versions,
    // keyed by table IDs the numbering floor never hands out again (as `slot_remove` drops them).
    "DELETE FROM erased_stretches WHERE table_id = ANY($1)",
    "DELETE FROM deletion_versions WHERE table_id = ANY($1)",
    // The entity key index of its keyed tables, retired ones included (as `slot_remove` drops it).
    "DELETE FROM entity_keys WHERE table_id = ANY($1)",
  ];
  for (const sql of byTable) await tx.query(sql, [[...tables]] as never);
}
