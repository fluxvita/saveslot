// Warnings and notices as sentences (docs/zh-CN/spec/06-cli.md §6.1; the marks as MCP writes them,
// 05-surfaces §4.3 «提醒与提示»), each notice with the CLI command that shows more. A code the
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
/** `op 2: `, when the warning is about one op. */
const opPrefix = (w: R): Part[] =>
  int(w["op"]) !== undefined ? t`op ${num(int(w["op"]) as number)}: ` : [];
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

/**
 * Each warning's sentence, by its code. Written `satisfies Record<code, …>`: a code the contract
 * adds fails to compile here until it has one.
 */
const WARNINGS = {
  unit_converted: (w) =>
    t`${opPrefix(w)}${fieldOf(w["field"])} converted to the field's unit: ${fieldValue(w["from"])} → ${fieldValue(w["to"])}`,
  rounded: (w) =>
    t`${opPrefix(w)}${fieldOf(w["field"])} rounded to ${count(w["scale"])} decimal ${plural(w["scale"], t`place`, t`places`)}: ${untrusted(String(w["from"] ?? ""))} → ${untrusted(String(w["to"] ?? ""))}`,
  timezone_assumed: (w) => {
    const where =
      w["field"] !== undefined
        ? t`${fieldOf(w["field"])}: `
        : w["param"] !== undefined
          ? t`${untrusted(String(w["param"]))}: `
          : [];
    return t`${opPrefix(w)}${where}a moment without a time zone was taken in ${untrusted(String(w["timezone"] ?? ""))}`;
  },
  time_truncated: (w) =>
    t`${opPrefix(w)}${untrusted(String(w["param"] ?? ""))}: the table records by day; ${time(String(w["from"] ?? ""))} was taken as ${untrusted(String(w["to"] ?? ""))}`,
  ver_fallback: (w) =>
    t`${opPrefix(w)}no ver was given; ${idOf(w["ver"])} was used, ${originOf(w)}`,
  sv_fallback: (w) => t`no sv was given; schema v${count(w["sv"])} was used, ${originOf(w)}`,
  item_ver_fallback: (w) =>
    t`no item_ver was given; ${idOf(w["item_ver"])} was used, ${originOf(w)}`,
  renamed: (w) =>
    t`${opPrefix(w)}${w["table"] !== undefined ? t`${table(String(w["table"]))}: ` : []}${untrusted(String(w["from"] ?? ""))} was renamed to ${untrusted(String(w["to"] ?? ""))}`,
  multi_segment_unmapped: (w) =>
    t`${opPrefix(w)}the op cites several evidence segments, so ${join(
      arr(w["fields"]).map((f) => fieldOf(f)),
      t`, `,
    )} take them all as their source`,
  evidence_unreferenced: (w) =>
    t`evidence ${plural(w["evidence"], t`segment`, t`segments`)} ${indexes(w["evidence"])} ${plural(w["evidence"], t`is`, t`are`)} cited by no op: stored as source data, but no value comes from ${plural(w["evidence"], t`it`, t`them`)}`,
  overwrote_corroborated: (w) =>
    t`${opPrefix(w)}${fieldOf(w["field"])} (${periodOf(w["valid"])}) was overwritten, though other source data backed it: ${named(arr(w["sources"]), (s) => [idOf(s)])}`,
  pending_deletion_on_target: (w) =>
    t`${opPrefix(w)}the target has a deletion that can still be undone (${idOf(w["item"])}): saveslot pending show ${idOf(w["item"])}`,
  clock_behind_log: (w) =>
    t`the service's clock is ${behindBy(w["behind_seconds"])} behind the log's end; the time recorded is the log's end`,
  premise_ver_fallback: (w) =>
    t`${opPrefix(w)}premise ${count(w["premise"])} has no ver; ${idOf(w["ver"])} was used, ${originOf(w)}`,
  premise_already_changed: (w) =>
    t`${opPrefix(w)}premise ${count(w["premise"])} had changed since it was read (${op(w["since"])}); the row is marked "premise changed"`,
  evidence_not_stored: (w) => {
    const parts: Part[][] = [];
    if (arr(w["evidence"]).length > 0) {
      parts.push(t`${plural(w["evidence"], t`segment`, t`segments`)} ${indexes(w["evidence"])}`);
    }
    for (const e of arr(w["op_evidence"]).map(obj)) {
      parts.push(
        t`op ${count(e["op"])}'s own ${plural(e["evidence"], t`segment`, t`segments`)} ${indexes(e["evidence"])}`,
      );
    }
    return t`evidence not stored, as nothing it backs was recorded${parts.length > 0 ? t`: ${join(parts, t`; `)}` : []}`;
  },
  external_key_skipped: (w) =>
    arr(w["ops"]).length === 1
      ? t`op ${indexes(w["ops"])} was skipped; it says why above`
      : t`ops ${indexes(w["ops"])} were skipped; each says why above`,
  external_key_resync: (w) =>
    t`${count(w["rows_total"])} ${plural(w["rows_total"], t`row loses its`, t`rows lose their`)} source key, so a connector syncing the same record again adds another row: ${named(arr(w["rows"]), targetOf)}`,
  single_field_external_key: (w) =>
    t`${table(String(w["table"] ?? ""))}: the source key has one field, so IDs from several source systems may collide`,
  group_key_free_text: (w) =>
    t`${table(String(w["table"] ?? ""))}: a derived table groups by a free-text field, so deleting it clears the whole group`,
  // The caller's expression and what it was read as (11-restricted-sql «时间»), both inside the
  // boundary: the first is the caller's own text.
  sql_rewritten: (w) =>
    t`${int(w["line"]) !== undefined ? t`line ${count(w["line"])}: ` : []}${untrusted(String(w["from"] ?? ""))} was read as ${untrusted(String(w["to"] ?? ""))}`,
} satisfies Record<Warning["code"], (w: R) => Part[]>;

/**
 * A failed migration's cause, one neutral sentence each (05 §4.3 `migration_failed`): what happened,
 * no guess; `other` points to the service log. Written as MCP writes it.
 */
export const MIGRATION_CAUSES: Readonly<Record<string, Part[]>> = {
  conversion: t`a recorded value does not convert to the new version`,
  constraint: t`an undo, revert, restore or deletion broke a constraint the new version tightens`,
  table_written: t`a table the change counted as never written was written`,
  rule_eval_failed: t`a derived table's new rule failed to evaluate`,
  no_progress: t`the build made no progress 3 times in a row`,
  switch_failed: t`the switch to the new version failed to commit 3 times in a row`,
  other: t`an internal error; the service log has it`,
};

/** `migrating to schema vN failed[: cause]; the old version stays current`. */
export function migrationFailed(targetSv: unknown, cause: unknown): Part[] {
  const why = typeof cause === "string" ? MIGRATION_CAUSES[cause] : undefined;
  return t`migrating to schema v${count(targetSv)} failed${why !== undefined ? t`: ${why}` : []}; the old version stays current`;
}

/** Each notice's sentence and the command that shows more (05 §4.3; here a CLI command). */
const NOTICES = {
  pending_items: (n) =>
    t`${slotOf(n["slot"])} has ${count(n["count"])} pending ${int(n["count"]) === 1 ? t`item` : t`items`}, the oldest opened ${time(String(n["oldest_opened_at"] ?? ""))}: saveslot pending list --slot ${slotOf(n["slot"])}`,
  schema_updated: (n) => {
    const changed = arr(n["changed"]);
    const what =
      changed.length > 0 ? t`; changed: ${named(changed, (c) => [untrusted(String(c))])}` : [];
    return t`the schema of ${slotOf(n["slot"])} was updated from v${count(n["from"])} to v${count(n["to"])}${what}: saveslot slot show ${slotOf(n["slot"])}`;
  },
  migration_progress: (n) =>
    t`${slotOf(n["slot"])} is moving to schema v${count(n["target_sv"])}: ${count(n["done"])} of ${count(n["total"])} done: ${n["item"] !== undefined ? t`saveslot pending show ${idOf(n["item"])}` : t`saveslot pending list --slot ${slotOf(n["slot"])}`}`,
  deletion_overdue: (n) =>
    t`a deletion in ${slotOf(n["slot"])} (${idOf(n["item"])}) is past its time and not carried out yet: saveslot pending show ${idOf(n["item"])}`,
  migration_failed: (n) =>
    t`${slotOf(n["slot"])}: ${migrationFailed(n["target_sv"], n["cause"])}: ${n["item"] !== undefined ? t`saveslot pending show ${idOf(n["item"])}` : t`saveslot slot list`}`,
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
  pending_items: ["slot", "count", "oldest_opened_at"],
  schema_updated: ["slot", "from", "to", "changed"],
  migration_progress: ["slot", "target_sv", "done", "total"],
  deletion_overdue: ["slot", "item"],
  migration_failed: ["slot", "target_sv"],
};

/** A warning's sentence; undefined for a code the contract does not have, or a field missing. */
export const warningText = (w: unknown): Part[] | undefined => sentence(WARNINGS, w);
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
