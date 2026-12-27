// Warnings and notices as sentences (docs/zh-CN/spec/06-cli.md §6.1; the marks as MCP writes them,
// 05-surfaces §4.3 «Warnings and hints»), each notice with the CLI command that shows more. A code the
// contract does not have, or one without a field its sentence needs, is written as its fields
// (`key=value`) by the caller: a sentence is only said of what it can say right.

import type { Notice, Warning } from "@fluxvita/saveslot-client";
import { join, name, num, type Part, t, table, time, untrusted } from "./text.ts";
import {
  arr,
  count,
  fieldOf,
  fieldValue,
  idOf,
  int,
  isObj,
  obj,
  op,
  periodOf,
  targetOf,
} from "./values.ts";

type R = Readonly<Record<string, unknown>>;

/** The names a list shows at most; the rest are counted. */
const NAMED = 10;

/** A slot's name: checked by its shape. */
const slotOf = (x: unknown): Part => name(String(x ?? ""));
/** What an op is called: a record of `record upsert` is "record n", by its index in `records` (05 §6). */
export interface OpUnit {
  readonly one: Part[];
  readonly many: Part[];
}
export const OP: OpUnit = { one: t`op`, many: t`ops` };
export const RECORD: OpUnit = { one: t`record`, many: t`records` };
/** `op 2: `, when the warning is about one op. */
const opPrefix = (w: R, unit: OpUnit): Part[] =>
  int(w["op"]) !== undefined ? t`${unit.one} ${num(int(w["op"]) as number)}: ` : [];
/** `one` or `many` by how many there are: `1 row`, `2 rows`. */
const plural = (x: unknown, one: Part[], many: Part[]): Part[] =>
  (Array.isArray(x) ? x.length : int(x)) === 1 ? one : many;
/** Indexes (ops, evidence segments): `1, 2, 3`. */
const indexes = (x: unknown): Part[] =>
  join(
    arr(x).map((i) => [count(i)]),
    t`, `,
  );
/** `<first ten>` and `and N more`. */
function named(xs: readonly unknown[], one: (x: unknown) => Part[]): Part[] {
  const shown = join(xs.slice(0, NAMED).map(one), t`, `);
  return xs.length > NAMED ? t`${shown} and ${num(xs.length - NAMED)} more` : shown;
}

/** Where a fallback version came from (04-contract-types §7 `FallbackOrigin`). */
function originOf(w: R): Part[] {
  if (w["read"] !== undefined) return t`the one you last read (${idOf(w["read"])})`;
  if (w["from_write"] !== undefined) return t`the one the receipt of ${op(w["from_write"])} gave`;
  return t`the one your own last write gave`;
}

/** How far behind (04-contract-types §7 `clock_behind_log`): seconds, minutes or hours, rounded. */
function behindBy(x: unknown): Part[] {
  const s = int(x);
  if (s === undefined) return [untrusted(String(x))];
  if (s < 60) return t`${num(s)} s`;
  if (s < 2 * 3600) return t`${num(Math.round(s / 60))} min`;
  return t`${num(Math.round(s / 3600))} h`;
}

/** Where a local-time warning is: its field, or the parameter it was given in. */
function localWhere(w: R): Part[] {
  if (w["field"] !== undefined) return t`${fieldOf(w["field"])}: `;
  if (w["param"] !== undefined) return t`${untrusted(String(w["param"]))}: `;
  return [];
}

/**
 * Each warning's sentence, by its code. Written `satisfies Record<code, …>`: a code the contract
 * adds fails to compile here until it has one.
 */
const warningsFor = (unit: OpUnit) =>
  ({
    unit_converted: (w) =>
      t`${opPrefix(w, unit)}${fieldOf(w["field"])} converted to the field's unit: ${fieldValue(w["from"])} → ${fieldValue(w["to"])}`,
    rounded: (w) =>
      t`${opPrefix(w, unit)}${fieldOf(w["field"])} rounded to ${count(w["scale"])} decimal ${plural(w["scale"], t`place`, t`places`)}: ${untrusted(String(w["from"] ?? ""))} → ${untrusted(String(w["to"] ?? ""))}`,
    timezone_assumed: (w) => {
      const where =
        w["field"] !== undefined
          ? t`${fieldOf(w["field"])}: `
          : w["param"] !== undefined
            ? t`${untrusted(String(w["param"]))}: `
            : [];
      return t`${opPrefix(w, unit)}${where}a moment without a time zone was taken in ${untrusted(String(w["timezone"] ?? ""))}${w["to"] !== undefined ? t`: ${untrusted(String(w["to"]))}` : []}`;
    },
    time_truncated: (w) =>
      t`${opPrefix(w, unit)}${untrusted(String(w["param"] ?? ""))}: the table records by day; ${time(String(w["from"] ?? ""))} was taken as ${untrusted(String(w["to"] ?? ""))}`,
    // A local time its zone skips or shows twice (04-contract-types §1.3): the caller's
    // text and what it was taken as, both inside the boundary.
    local_time_shifted: (w) =>
      t`${opPrefix(w, unit)}${localWhere(w)}${untrusted(String(w["from"] ?? ""))} does not exist in its time zone (the clock skips it); taken as ${untrusted(String(w["to"] ?? ""))}`,
    local_time_ambiguous: (w) =>
      t`${opPrefix(w, unit)}${localWhere(w)}${untrusted(String(w["from"] ?? ""))} occurs twice in its time zone (the clock goes back); the earlier was taken: ${untrusted(String(w["to"] ?? ""))}`,
    ver_fallback: (w) =>
      t`${opPrefix(w, unit)}no ver was given; ${idOf(w["ver"])} was used, ${originOf(w)}`,
    sv_fallback: (w) => t`no sv was given; schema v${count(w["sv"])} was used, ${originOf(w)}`,
    item_ver_fallback: (w) =>
      t`no item_ver was given; ${idOf(w["item_ver"])} was used, ${originOf(w)}`,
    renamed: (w) =>
      t`${opPrefix(w, unit)}${w["table"] !== undefined ? t`${table(String(w["table"]))}: ` : []}${untrusted(String(w["from"] ?? ""))} was renamed to ${untrusted(String(w["to"] ?? ""))}`,
    multi_segment_unmapped: (w) =>
      t`${opPrefix(w, unit)}the ${unit.one} cites several evidence segments, so ${join(
        arr(w["fields"]).map((f) => fieldOf(f)),
        t`, `,
      )} take them all as their source`,
    evidence_unreferenced: (w) =>
      t`evidence ${plural(w["evidence"], t`segment`, t`segments`)} ${indexes(w["evidence"])} ${plural(w["evidence"], t`is`, t`are`)} cited by no ${unit.one}: stored as source data, but no value comes from ${plural(w["evidence"], t`it`, t`them`)}`,
    overwrote_corroborated: (w) =>
      t`${opPrefix(w, unit)}${fieldOf(w["field"])} (${periodOf(w["valid"])}) was overwritten, though other source data backed it: ${named(arr(w["sources"]), (s) => [idOf(s)])}`,
    pending_deletion_on_target: (w) =>
      t`${opPrefix(w, unit)}a row written to or named as a premise is affected by a deletion in its grace period (${idOf(w["item"])}${w["expires_at"] !== undefined ? t`, due ${time(String(w["expires_at"]))}` : []}): after this write, that deletion can no longer be cancelled; saveslot deletion status ${idOf(w["item"])}`,
    clock_behind_log: (w) =>
      t`the service's clock is ${behindBy(w["behind_seconds"])} behind the log's end; the time recorded is the log's end`,
    premise_ver_fallback: (w) =>
      t`${opPrefix(w, unit)}premise ${count(w["premise"])} has no ver; ${idOf(w["ver"])} was used, ${originOf(w)}`,
    premise_already_changed: (w) =>
      t`${opPrefix(w, unit)}premise ${count(w["premise"])} had changed since it was read (${op(w["since"])}); the row is marked "premise changed"`,
    evidence_not_stored: (w) => {
      const parts: Part[][] = [];
      if (arr(w["evidence"]).length > 0) {
        parts.push(t`${plural(w["evidence"], t`segment`, t`segments`)} ${indexes(w["evidence"])}`);
      }
      for (const e of arr(w["op_evidence"]).map(obj)) {
        parts.push(
          t`${unit.one} ${count(e["op"])}'s own ${plural(e["evidence"], t`segment`, t`segments`)} ${indexes(e["evidence"])}`,
        );
      }
      return t`evidence not stored, as nothing it backs was recorded${parts.length > 0 ? t`: ${join(parts, t`; `)}` : []}`;
    },
    external_key_skipped: (w) =>
      arr(w["ops"]).length === 1
        ? t`${unit.one} ${indexes(w["ops"])} was skipped; it says why above`
        : t`${unit.many} ${indexes(w["ops"])} were skipped; each says why above`,
    external_key_resync: (w) =>
      t`${count(w["rows_total"])} ${plural(w["rows_total"], t`row loses its`, t`rows lose their`)} source key, so a connector syncing the same record again adds another row: ${named(arr(w["rows"]), targetOf)}`,
    single_field_external_key: (w) =>
      t`${table(String(w["table"] ?? ""))}: the source key has one field, so IDs from several source systems may collide`,
    group_key_free_text: (w) =>
      t`${table(String(w["table"] ?? ""))}: a derived table groups by a free-text field, so deleting it clears the whole group`,
    // The caller's expression and what it was read as (11-restricted-sql «Time»), both inside the
    // boundary: the first is the caller's own text.
    sql_rewritten: (w) =>
      t`${int(w["line"]) !== undefined ? t`line ${count(w["line"])}: ` : []}${untrusted(String(w["from"] ?? ""))} was read as ${untrusted(String(w["to"] ?? ""))}`,
    // Saving an Artifact (12-artifacts/01-spec-format «Warnings»): where in the Spec, as a pointer.
    query_empty: (w) =>
      t`${untrusted(String(w["path"] ?? ""))}: the query returned no rows in the trial run`,
    scalar_missing: (w) =>
      t`${untrusted(String(w["path"] ?? ""))}: the value is null in the trial run`,
    query_unused: (w) => t`${untrusted(String(w["path"] ?? ""))}: no block uses this query`,
    derived_candidate: (w) =>
      t`${untrusted(String(w["path"] ?? ""))}: the aggregate matches a derived table${w["table"] !== undefined ? t` (${table(String(w["table"]))})` : []}, or recurs in other Artifacts of the slot: a derived table can hold it`,
    insight_literal_number: (w) =>
      t`${untrusted(String(w["path"] ?? ""))}: a number outside {{…}}; refer to it as {{query.column}} instead`,
    period_not_applied: (w) =>
      t`${table(String(w["table"] ?? ""))} has no date, so the period was not applied: all of it is given`,
    group_by_unavailable: (w) =>
      t`${table(String(w["table"] ?? ""))} cannot be grouped by period in this version: only the summary is given`,
  }) satisfies Record<Warning["code"], (w: R) => Part[]>;
const WARNINGS_OF = new Map([
  [OP, warningsFor(OP)],
  [RECORD, warningsFor(RECORD)],
]);

/** Each notice's sentence and the command that shows more (05 §4.3; here a CLI command). */
const NOTICES = {
  pending_items: (n) =>
    t`${slotOf(n["slot"])} has ${count(n["count"])} pending ${int(n["count"]) === 1 ? t`item` : t`items`}, the oldest opened ${time(String(n["oldest_opened_at"] ?? ""))}: saveslot pending list --slot ${slotOf(n["slot"])}`,
  schema_updated: (n) => {
    const changed = arr(n["changed"]);
    const what =
      changed.length > 0 ? t`; changed: ${named(changed, (c) => [untrusted(String(c))])}` : [];
    return t`the schema of ${slotOf(n["slot"])} was updated from v${count(n["from"])} to v${count(n["to"])}${what}: saveslot slot describe ${slotOf(n["slot"])}`;
  },
  migration_progress: (n) =>
    t`${slotOf(n["slot"])} is moving to schema v${count(n["target_sv"])}: ${count(n["done"])} of ${count(n["total"])} done: ${n["item"] !== undefined ? t`saveslot pending show ${idOf(n["item"])}` : t`saveslot pending list --slot ${slotOf(n["slot"])}`}`,
  deletion_overdue: (n) =>
    t`a deletion in ${slotOf(n["slot"])} (${idOf(n["item"])}) is past its time and not carried out yet: saveslot pending show ${idOf(n["item"])}`,
} satisfies Record<Notice["code"], (n: R) => Part[]>;

/**
 * The fields each code's sentence needs (04-contract-types §7, the ones not optional). Missing one,
 * the warning or notice is written as its fields instead, so that no sentence says an empty value.
 */
const NEEDS: Readonly<Record<Warning["code"] | Notice["code"], readonly string[]>> = {
  unit_converted: ["op", "field", "from", "to"],
  rounded: ["op", "field", "from", "to", "scale"],
  timezone_assumed: ["timezone"],
  time_truncated: ["param", "from", "to"],
  local_time_shifted: ["from", "to"],
  local_time_ambiguous: ["from", "to"],
  ver_fallback: ["op", "ver"],
  sv_fallback: ["sv"],
  item_ver_fallback: ["item_ver"],
  renamed: ["from", "to"],
  multi_segment_unmapped: ["op", "fields"],
  evidence_unreferenced: ["evidence"],
  overwrote_corroborated: ["op", "field", "valid", "sources"],
  pending_deletion_on_target: ["item"],
  clock_behind_log: ["behind_seconds"],
  premise_ver_fallback: ["op", "premise", "ver"],
  premise_already_changed: ["op", "premise", "since"],
  evidence_not_stored: ["evidence"],
  external_key_skipped: ["ops"],
  external_key_resync: ["rows", "rows_total"],
  single_field_external_key: ["table"],
  group_key_free_text: ["table"],
  sql_rewritten: ["from", "to"],
  query_empty: ["path"],
  scalar_missing: ["path"],
  query_unused: ["path"],
  derived_candidate: ["path"],
  insight_literal_number: ["path"],
  period_not_applied: ["table"],
  group_by_unavailable: ["table"],
  pending_items: ["slot", "count", "oldest_opened_at"],
  schema_updated: ["slot", "from", "to", "changed"],
  migration_progress: ["slot", "target_sv", "done", "total"],
  deletion_overdue: ["slot", "item"],
};

/** A warning's sentence; undefined for a code the contract does not have, or a field missing. */
export const warningText = (w: unknown, unit: OpUnit = OP): Part[] | undefined =>
  sentence(WARNINGS_OF.get(unit) ?? warningsFor(unit), w);
/** A notice's sentence; undefined for a code the contract does not have, or a field missing. */
export const noticeText = (n: unknown): Part[] | undefined => sentence(NOTICES, n);

function sentence(
  texts: Readonly<Record<string, (x: R) => Part[]>>,
  x: unknown,
): Part[] | undefined {
  if (!isObj(x) || typeof x["code"] !== "string" || !Object.hasOwn(texts, x["code"])) {
    return undefined;
  }
  const needs = NEEDS[x["code"] as keyof typeof NEEDS];
  if (needs.some((k) => x[k] === undefined || x[k] === null)) return undefined;
  return (texts[x["code"]] as (x: R) => Part[])(x);
}
