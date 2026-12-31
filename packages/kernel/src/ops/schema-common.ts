// What both paths of `schema_draft` share (docs/zh-CN/spec/04-contract.md §10 `schema_draft`):
// its error, the change record by names (../schema/changes-by-name.ts), the parameters, the request key, the tenant's numbering.

import { createHash } from "node:crypto";
import type {
  CompiledBaseTable,
  CompiledDerivedTable,
  CompiledSchema,
  DraftId,
  KernelErrorCode,
  KernelErrorDetail,
  KernelErrorReason,
  PartitionId,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import { baseTableDdl } from "../apply/index.ts";
import { type DerivedWrite, derivedWrites, filledBySwitch, fillWrites } from "../derive/index.ts";
import type { NewEvent } from "../log/index.ts";
import { computedAtRead, type RecomputedPartition, RuleEvaluationError } from "../rules/index.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { fillsFollowed } from "./filled-rows.ts";
import { randomCrockford } from "./ids.ts";

/** An error of `schema_draft`, by contract error code (04-contract-types §9). */
export class SchemaDraftError<C extends KernelErrorCode = KernelErrorCode> extends Error {
  override readonly name = "SchemaDraftError";
  readonly code: C;
  readonly detail: KernelErrorDetail<C>;
  constructor(code: C, message: string, detail: KernelErrorDetail<C> = {}) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

export type { SchemaChange } from "../schema/index.ts";

export const PARAM_KEYS = new Set(["document", "task", "idempotency_key"]);
const MAX_TAG_CHARS = 256;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

export const own = (o: object, k: string) => Object.hasOwn(o, k);
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const invalid = (
  reason: KernelErrorReason<"invalid_argument">,
  param: string,
  extra: Record<string, unknown> = {},
) => new SchemaDraftError("invalid_argument", `${param}: ${reason}`, { ...extra, reason, param });

/** `task` / `idempotency_key`: as the write takes them (at most 256 characters, no control characters). */
export function tag(params: Record<string, unknown>, key: string): string | undefined {
  if (!own(params, key)) return undefined;
  const v = params[key];
  if (
    typeof v !== "string" ||
    v.length === 0 ||
    !v.isWellFormed() ||
    [...v].length > MAX_TAG_CHARS ||
    CONTROL.test(v)
  )
    throw invalid("malformed", key);
  return v;
}

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
export const newSlotId = (): `sl_${string}` => `sl_${randomCrockford(16)}`;
export const newDraftId = (): DraftId => `d_${randomCrockford(16)}`;

/**
 * A slot ID never used in the tenant: not a slot's now, nor a removed slot's (its versions stay,
 * process/decisions/remove-empty-slot.md §4), nor a wholly deleted slot's (`deleted_slot_ids`,
 * 09-event-format «Deleting a whole slot»), so that the log's events of a slot always mean it.
 */
export async function unusedSlotId(tx: ReadTx): Promise<`sl_${string}`> {
  for (;;) {
    const id = newSlotId();
    const r = await tx.query(
      `SELECT 1 FROM slots WHERE id = $1 UNION ALL SELECT 1 FROM schema_versions WHERE slot_id = $1
       UNION ALL SELECT 1 FROM deleted_slot_ids WHERE slot_id = $1`,
      [id],
    );
    if (r.rows.length === 0) return id;
  }
}

/** The highest number of an ID like `t12` / `r3` among `ids`. */
export const highest = (ids: readonly string[], prefix: string) =>
  Math.max(
    0,
    ...ids.filter((x) => x.startsWith(prefix)).map((x) => Number(x.slice(prefix.length))),
  );

/**
 * The slot names in use, and the next free table and rule numbers of the tenant (any version): above
 * every number a compiled version holds, and above the numbering floor, the highest numbers the
 * wholly deleted slots used (`deleted_slot_ids`; their compiled versions are cleared with them;
 * 09-event-format «Deleting a whole slot»). Numbers compare by their numeric part (`highest`).
 */
export async function numbering(tx: ReadTx) {
  const names = await tx.query<{ name: string }>("SELECT name FROM slots");
  const compiled = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'`,
  );
  const tables: string[] = [];
  const rules: string[] = [];
  // Each table's field IDs in every version compiled, given-up ones included: a field ID a
  // rejected draft took is in its `schema.compiled` and is never used again either.
  const fields = new Map<string, string[]>();
  for (const x of compiled.rows) {
    if (x.body === null) continue;
    const c = JSON.parse(x.body) as CompiledSchema;
    for (const t of c.tables) {
      tables.push(t.id);
      if (t.kind === "derived") rules.push(t.rule.id);
      fields.set(t.id, [...(fields.get(t.id) ?? []), ...t.fields.map((f) => f.id)]);
    }
  }
  const floor = await tx.query<{ max_table: string | null; max_rule: string | null }>(
    "SELECT max_table, max_rule FROM deleted_slot_ids",
  );
  for (const x of floor.rows) {
    if (x.max_table !== null) tables.push(x.max_table);
    if (x.max_rule !== null) rules.push(x.max_rule);
  }
  return {
    existingSlotNames: names.rows.map((x) => x.name),
    nextTableNumber: highest(tables, "t") + 1,
    nextRuleNumber: highest(rules, "r") + 1,
    nextFieldNumber: (table: string) => highest(fields.get(table) ?? [], "f") + 1,
  };
}

// Which tables a switch builds: with the check of their values (schema/migration-failure.ts).
export { tablesToBuild, writtenTables } from "../schema/migration-failure.ts";

/** A rule of a derived table a switch fills failed on the data (RuleEvaluationError). */
export class FillFailed extends Error {
  override readonly name = "FillFailed";
  readonly table: CompiledDerivedTable;
  constructor(table: CompiledDerivedTable) {
    super(`derived table ${table.id}: its rule failed on the data`);
    this.table = table;
  }
}

/**
 * The `write.derived` events with which a switch from `from` to `to` fills derived tables
 * (06-derived «How they are filled at a schema switch»; 09 §4.5 «Derived tables at a switch»): appended right after the
 * `schema.switched` whose `seq` is `switchedSeq`, in the same operation. Computed before anything is
 * appended, on the base data as it is (the switch keeps the base tables they read). Throws
 * FillFailed when a rule fails on the data: the caller's to report. `recomputed` is each partition
 * as computed here, for applyEvents to take in place of evaluating it again: nothing the operation
 * appends before these writes changes a base table, so apply would compute the same rows.
 *
 * A base table new in `to` has no rows, and no physical table until the switch is applied: a rule
 * reading it reads it empty, from its physical tables made under a savepoint for the fill and
 * rolled back after it (a migration's trial has applied the switch already, and has them).
 */
/**
 * The mappings the derived tables a switch from `from` to `to` fills held before it, by table ID:
 * group key (JCS) → partition ID. Only a derived table of the slot whose rule changed holds any; a
 * group of the same key keeps its partition ID (06-derived «When the rule changes»). Read before the switch is
 * applied, which no longer holds them (09 §5.5).
 */
export async function heldMappings(
  tx: ReadTx,
  from: CompiledSchema,
  to: CompiledSchema,
): Promise<Map<string, Map<string, PartitionId>>> {
  const held = new Map<string, Map<string, PartitionId>>();
  for (const t of filledBySwitch(from, to)) {
    if (!from.tables.some((x) => x.id === t.id && x.kind === "derived")) continue;
    const r = await tx.query<{ group_key: string | null; partition_id: string }>(
      "SELECT group_key, partition_id FROM partitions WHERE derived_table_id = $1",
      [t.id],
    );
    const m = new Map<string, PartitionId>();
    for (const x of r.rows)
      if (x.group_key !== null) m.set(x.group_key, x.partition_id as PartitionId);
    if (m.size > 0) held.set(t.id, m);
  }
  return held;
}

export async function switchFill(
  tx: Tx,
  from: CompiledSchema,
  to: CompiledSchema,
  switchedSeq: number,
  /** The mappings held before the switch, when read before it was applied (a migration's trial). */
  given?: Map<string, Map<string, PartitionId>>,
): Promise<{ events: NewEvent[]; recomputed: Map<PartitionId, RecomputedPartition> }> {
  const filled = filledBySwitch(from, to);
  const held = given ?? (await heldMappings(tx, from, to));
  const absent: CompiledBaseTable[] = [];
  if (filled.length > 0)
    for (const t of to.tables) {
      if (t.kind !== "base") continue;
      // The catalog read with this statement's snapshot, not `to_regclass`: that answers from the
      // connection's catalog cache, which can still say "absent" after another process made it.
      const r = await tx.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relname = $1
         ) AS ok`,
        [t.physical.table],
      );
      if (r.rows[0]?.ok !== true) absent.push(t);
    }
  if (absent.length === 0) return fillOf(tx, filled, to, switchedSeq, held);
  await tx.query("SAVEPOINT switch_fill");
  try {
    await tx.exec(absent.map((t) => baseTableDdl(t)).join("\n"));
    return await fillOf(tx, filled, to, switchedSeq, held);
  } finally {
    await tx.query("ROLLBACK TO SAVEPOINT switch_fill");
    await tx.query("RELEASE SAVEPOINT switch_fill");
  }
}

async function fillOf(
  tx: ReadTx,
  filled: readonly CompiledDerivedTable[],
  to: CompiledSchema,
  switchedSeq: number,
  held: ReadonlyMap<string, ReadonlyMap<string, PartitionId>>,
): Promise<{ events: NewEvent[]; recomputed: Map<PartitionId, RecomputedPartition> }> {
  const out: NewEvent[] = [];
  const recomputed = new Map<PartitionId, RecomputedPartition>();
  for (const t of filled) {
    let writes: Awaited<ReturnType<typeof fillWrites>>;
    try {
      writes = await fillWrites({
        query: async (sql, params) => tx.query<Record<string, unknown>>(sql, params as never),
        schema: to,
        tables: [t],
        newPartitionId: () => `p_${randomCrockford(16)}` as PartitionId,
        held,
        readPos: switchedSeq as Seq,
        recomputed,
      });
    } catch (e) {
      if (e instanceof RuleEvaluationError) throw new FillFailed(t);
      throw e;
    }
    out.push(...writes.map((w) => derivedEvent(to, w)));
  }
  return { events: out, recomputed };
}

const derivedEvent = (to: CompiledSchema, w: DerivedWrite): NewEvent => ({
  type: "write.derived",
  slot: to.slot,
  blocks: {
    target: w.target as never,
    ...(w.key !== undefined ? { key: w.key as never } : {}),
    ...(w.checksum !== undefined ? { checksum: w.checksum as never } : {}),
  },
});

/**
 * The derived writes of a switch from `from` to `to` for the stored derived tables whose rule it
 * leaves as it is and reads a field the switch gave a constant (`filled`, by table; 09 §4.5): each
 * computed whole on the base tables as the switch leaves them, a write for each partition whose row
 * changes. Call it with the switch applied. Throws `FillFailed` where a rule fails on them.
 */
export async function switchFollow(
  tx: ReadTx,
  from: CompiledSchema,
  to: CompiledSchema,
  filled: ReadonlyMap<string, ReadonlySet<string>>,
  switchedSeq: number,
  recomputed: Map<PartitionId, RecomputedPartition>,
): Promise<NewEvent[]> {
  const out: NewEvent[] = [];
  if (!fillsFollowed()) return out;
  const anew = new Set(filledBySwitch(from, to).map((t) => t.id));
  for (const t of to.tables) {
    if (t.kind !== "derived" || computedAtRead(t) || anew.has(t.id)) continue;
    if (!t.rule.depends_on.some((d) => filled.get(d.table)?.has(d.field) === true)) continue;
    let writes: DerivedWrite[];
    try {
      writes = await derivedWrites({
        query: (sql, params) => tx.query<Record<string, unknown>>(sql, params as never),
        schema: to,
        tables: new Set([t.id]),
        // The base tables it reads as changed, no group named: recomputed whole.
        changes: t.rule.depends_on.map((d) => ({ table: d.table, row: "", fields: [] })),
        newPartitionId: () => `p_${randomCrockford(16)}` as PartitionId,
        readPos: switchedSeq as Seq,
        recomputed,
      });
    } catch (e) {
      if (e instanceof RuleEvaluationError) throw new FillFailed(t);
      throw e;
    }
    out.push(...writes.map((w) => derivedEvent(to, w)));
  }
  return out;
}
