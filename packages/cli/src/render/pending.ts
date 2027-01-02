// The text of `saveslot pending` (docs/zh-CN/spec/06-cli.md §4.5, §5.1): the list, oldest first,
// with how long each item has been open; an item's detail with its version, what it proposes or
// what conflicts, what taking effect would change (each overwritten segment, reverted write and
// referencing row, 06 §5.1), how it was closed, and the choices this credential has. Values and
// names given by writers go inside the boundary.

import {
  type AwaitingImpact,
  CANDIDATE_CAUSES,
  CHANGE_CLASSES,
  DECISIONS,
  DELETION_ORIGINS,
  ITEM_CREATED_REASONS,
  ITEM_STATUSES,
  ITEM_TYPES,
  type PendingDetailResult,
  type PendingListResult,
  type ResolveResult,
  SCHEMA_CHANGE_CODES,
  SUPERSEDED_REASONS,
  VERSION_INTENTS,
} from "@fluxvita/saveslot-client";
import { changeTarget, warningsAndNotices } from "./results.ts";
import { code, handle, join, type Line, name, num, type Part, t, time, untrusted } from "./text.ts";
import {
  actorOf,
  arr,
  count,
  fieldOf,
  fieldValue,
  idOf,
  int,
  isObj,
  namedValues,
  obj,
  op,
  periodOf,
  type R,
  rowCount,
  str,
  targetOf,
} from "./values.ts";

const TYPES: ReadonlySet<string> = new Set<string>(ITEM_TYPES);
const CHANGE_CODES: ReadonlySet<string> = new Set<string>(SCHEMA_CHANGE_CODES);
const CLASSES: ReadonlySet<string> = new Set<string>(CHANGE_CLASSES);
const STATUSES: ReadonlySet<string> = new Set<string>(ITEM_STATUSES);
const REASONS: ReadonlySet<string> = new Set<string>([
  ...ITEM_CREATED_REASONS,
  ...DELETION_ORIGINS,
]);
const DECISION: ReadonlySet<string> = new Set<string>(DECISIONS);
const INTENTS: ReadonlySet<string> = new Set<string>(VERSION_INTENTS);
const CAUSES: ReadonlySet<string> = new Set<string>(CANDIDATE_CAUSES);
const SUPERSEDED: ReadonlySet<string> = new Set<string>(SUPERSEDED_REASONS);
const codeOf = (x: unknown, set: ReadonlySet<string>): Part => code(String(x ?? ""), set);
/** 04-contract-types `DeletionState`: its places, states and missing grants. */
const PLACES: ReadonlySet<string> = new Set(["store", "backups", "residue"]);
const PLACE_STATES: ReadonlySet<string> = new Set([
  "logically_deleted",
  "physically_deleted",
  "retained",
  "expired",
]);
const GRANTS: ReadonlySet<string> = new Set([
  "pg_maintain",
  "pg_checkpoint",
  "pg_switch_wal",
  "wal_recycle",
]);

/**
 * Deletions and when each is carried out, in the order given (`cancel_first`, `still_pending`);
 * with what limits cancelling one besides, where given (`CancelLimit`).
 */
export const deletionsDue = (xs: readonly unknown[]): Part[] =>
  join(
    xs.map((v) => {
      const d = obj(v);
      const limit = isObj(d["uncancellable"])
        ? t`, can no longer be cancelled`
        : d["cancellable_until"] !== undefined
          ? t`, can be cancelled only until ${time(String(d["cancellable_until"]))}`
          : [];
      return t`${idOf(d["deletion"])} (due ${time(String(d["expires_at"] ?? ""))}${limit})`;
    }),
    t`, `,
  );

/**
 * Until when a pending deletion can be cancelled, or why it no longer can (04-contract-types
 * `CancelLimit`). `due`: when it is carried out itself.
 */
export function cancelWhen(x: R, due: unknown): Part[] {
  if (!isObj(x["uncancellable"]))
    return t`can be cancelled until ${time(String(x["cancellable_until"] ?? due))}, unless a row it changes is written to`;
  const u = x["uncancellable"];
  // A reason of a later version is not known here: said without one.
  const why =
    u["reason"] === "row_erased"
      ? t`: another deletion of the same row (${idOf(u["deletion"])}) was carried out`
      : u["reason"] === "row_written"
        ? t`: ${op(u["op"])} wrote to a row it changes`
        : [];
  return t`can no longer be cancelled${why}; what it deletes is erased at ${time(String(due ?? ""))}`;
}

/** The other deletion that ends it sooner, where one does. */
export function cancelSooner(x: R, indent: Part[] = []): Line[] {
  if (x["cancellable_until"] === undefined) return [];
  return [
    t`${indent}Another deletion of the same row (${idOf(x["cancellable_until_by"])}) is carried out at ${time(String(x["cancellable_until"] ?? ""))}, and this one can no longer be cancelled after it. To keep this content, cancel before that`,
  ];
}

/** The deletions to cancel before this one (04-contract-types `DeletionDetail.cancel_first`). */
export function cancelFirstLines(detail: unknown): Line[] {
  const first = arr(obj(detail)["cancel_first"]);
  if (first.length === 0) return [];
  return [
    t`  deletions of the same or connected rows confirmed after this one: ${deletionsDue(first)}`,
    t`  to have those back too, cancel them first, in this order: cancelling this one first may leave them impossible to cancel, and each is then carried out when it is due`,
  ];
}

/**
 * One place of a deletion's `states` (06-cli §5, `saveslot deletion status`): the place, its state,
 * since when, and as present when the next state is due, overdue, deferred to the next start, not
 * managed by saveslot, the grants missing (as `saveslot doctor` names them), and what is
 * left where the tenant's own database is cleaned up.
 */
export function deletionStateLine(st: unknown): Line {
  const x = obj(st);
  const due = x["due"] !== undefined ? t` · next state due ${time(String(x["due"]))}` : [];
  const overdue = x["overdue"] === true ? t` · overdue` : [];
  const deferred = x["deferred_to_next_start"] === true ? t` · at the next start` : [];
  const managed = x["managed"] === false ? t` · not managed by SaveSlot` : [];
  const missing = arr(x["missing"]);
  const lacks =
    missing.length > 0
      ? t` · missing ${join(
          missing.map((g) => [codeOf(g, GRANTS)]),
          t`, `,
        )}`
      : [];
  const left = arr(x["left"]).includes("write_ahead_log")
    ? t` · cleaned up in the tenant's own database files, not yet in the database server's write-ahead log, which the server overwrites itself in time (its log archives, standbys and backups may keep it longer)`
    : [];
  return t`    ${codeOf(x["place"], PLACES)}: ${codeOf(x["state"], PLACE_STATES)} since ${time(String(x["since"] ?? ""))}${due}${overdue}${deferred}${managed}${lacks}${left}`;
}

/** Why a recorded value does not convert (04-contract-types `MigrationStatus` `failure`). */
const CONVERT_FAILURES: ReadonlySet<string> = new Set(["out_of_range", "unit_dimension"]);

/** How long since `opened` (06 §5.1 "opened 3 h ago"): minutes, hours or days, whole. */
export function openFor(opened: unknown, now: Date): Part[] {
  const at = typeof opened === "string" ? Date.parse(opened) : Number.NaN;
  if (Number.isNaN(at)) return [untrusted(String(opened))];
  const minutes = Math.max(0, Math.floor((now.getTime() - at) / 60_000));
  if (minutes < 60) return t`${num(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t`${num(hours)} h`;
  return t`${num(Math.floor(hours / 24))} d`;
}

/** An item's target: its table and row or entity, or its slot when it has none. */
const itemTarget = (target: unknown, slot: unknown): Part[] =>
  isObj(target) ? targetOf(target) : t`slot ${name(String(slot ?? ""))}`;

/**
 * A target deletions still pending affect (06 §5.1, §5.3; 04-contract «目标受一项仍待执行的删除影响的
 * 事项»): which deletions, when the last of them is due, and that a decision waits until they have
 * run, or cancelling them with `saveslot deletion cancel`.
 */
export function blockedBy(subject: Part[], deletions: unknown, expiresAt: unknown): Part[] {
  const ids = arr(deletions);
  if (ids.length === 0)
    return t`${subject} is affected by a deletion still pending: decide after it has run`;
  const one = ids.length === 1;
  const cancel = t`; cancelling ${one ? t`it` : t`them`} (${join(
    ids.map((x) => t`saveslot deletion cancel ${idOf(x)}`),
    t`, `,
  )}) brings back what ${one ? t`it` : t`they`} removed`;
  return t`${subject} is affected by ${one ? t`a deletion` : t`deletions`} still pending (${join(
    ids.map((x) => [idOf(x)]),
    t`, `,
  )}; due ${one ? [] : t`at the latest `}${time(String(expiresAt ?? ""))}): decide after ${one ? t`it has run` : t`they have all run`}${cancel}`;
}

/**
 * A draft whose switch a deletion still pending holds up (06 §5.1): it would rebuild
 * a table the deletion affects, which could then not be cancelled. The draft stays as it is.
 */
export function switchBlockedBy(deletions: unknown, expiresAt: unknown): Line {
  const ids = arr(deletions);
  const one = ids.length <= 1;
  const all = (x: (id: unknown) => Part[]) => join(ids.map(x), t`, `);
  return t`cannot be confirmed for now: its switch rebuilds a table ${one ? t`a deletion still pending affects` : t`deletions still pending affect`} (${all((x) => [idOf(x)])}; due ${one ? [] : t`at the latest `}${time(String(expiresAt ?? ""))}), and ${one ? t`it` : t`they`} could not be cancelled after that: confirm this same draft after ${one ? t`it has run` : t`they have all run`}; cancelling ${one ? t`it` : t`them`} (${all((x) => t`saveslot deletion cancel ${idOf(x)}`)}) brings back what ${one ? t`it` : t`they`} removed`;
}

/** `saveslot pending` (06 §4.5, §5.1): oldest first, each with how long it has been open. */
export function pendingList(r: PendingListResult, now: Date): Line[] {
  // Its status (06 §5.1, `--status all`): an open item for how long; a closed one says so, and
  // when it was opened (what was decided is in `pending show`).
  const state = (x: R): Part[] =>
    x["status"] === "open" || x["status"] === undefined
      ? t`open ${openFor(x["opened_at"], now)}`
      : t`${codeOf(x["status"], STATUSES)} · opened ${time(String(x["opened_at"] ?? ""))}`;
  const items = [...arr((r as unknown as R)["items"])].map(obj);
  // Oldest first within the page (06 §5.1); a moment it cannot read goes last.
  const at = (x: R) => {
    const v = typeof x["opened_at"] === "string" ? Date.parse(x["opened_at"]) : Number.NaN;
    return Number.isNaN(v) ? Number.POSITIVE_INFINITY : v;
  };
  items.sort((a, b) => at(a) - at(b));
  const out: Line[] = [t`${num(items.length)} pending items`];
  for (const x of items) {
    out.push(
      t`${idOf(x["id"])} ${codeOf(x["type"], TYPES)} · ${itemTarget(x["target"], x["slot"])} · ${codeOf(x["reason"], REASONS)} · ${state(x)}${x["overdue"] === true ? t` · overdue: past its time, not yet deleted` : []}${x["blocked"] !== true ? [] : x["type"] === "schema_change" ? t` · cannot be confirmed for now: its switch rebuilds a table a deletion still pending affects (pending show says which)` : t` · no decision for now: a deletion still pending affects its target (pending show says which)`}`,
    );
  }
  const next = str((r as unknown as R)["next_cursor"]);
  if (next !== undefined) out.push(t`next page: the same command with --cursor ${handle(next)}`);
  return [...out, ...warningsAndNotices(r)];
}

/** The decisions nobody can take on the item now, each with why. */
const refusedNow = (x: R): R[] => arr(x["decisions_refused"]).map(obj);

/** An undo that waited, of what a deletion made the first creation since (04-contract `decisions_refused`). */
const creationNotUndone = (): Line =>
  t`cannot be confirmed: after a deletion, what it would undo is the write that creates this row or entity, which cannot be undone. Reject it; to change a value, write it, and to have the row or entity gone, revoke it`;

/** Which fields, where the item says (`decisions_refused.fields`). */
const leftEmpty = (d: R): Line => {
  const fields = arr(d["fields"]);
  return fields.length === 0 ? [] : t` (${join(fields.map(fieldOf), t`, `)})`;
};

/** Why a decision cannot be taken now, and what to do instead; none for a pair not known here. */
function whyRefused(d: R): Line | undefined {
  const { decision, reason } = d;
  if (decision !== "confirm" && decision !== "take_previous") return undefined;
  if (decision === "confirm" && reason === "first_creation") return creationNotUndone();
  const what =
    reason === "row_left_absent"
      ? t`it would leave the entity without a value on any day`
      : reason === "required_left_empty"
        ? t`it would leave a required field without a value${leftEmpty(d)}`
        : undefined;
  if (what === undefined) return undefined;
  return decision === "confirm"
    ? t`cannot be confirmed: ${what}. Reject it; to change a value, write it, and to have the row or entity gone, revoke it`
    : t`cannot go back to before (take_previous): ${what}. Choose another decision`;
}

/**
 * What taking effect would change (06 §5.1): one line per overwritten segment, filled gap,
 * reverted write and referencing row; `deep` indents them under a candidate.
 */
export function impactOf(x: unknown, deep: boolean): Line[] {
  const i = obj(x) as Partial<Record<keyof AwaitingImpact, unknown>>;
  const pre = deep ? t`      ` : t`    `;
  const out: Line[] = [];
  for (const o of arr(i.overwritten)) {
    const s = obj(o);
    const period = isObj(s["valid"]) ? t` ${periodOf(s["valid"])}` : [];
    out.push(
      t`${pre}overwritten: ${fieldOf(s["field"])}${period} ${fieldValue(s["value"])} (${op(s["seq"])}, ${actorOf(s["actor"])})`,
    );
  }
  for (const g of arr(i.filled_gaps)) {
    const s = obj(g);
    const period = isObj(s["valid"]) ? t` ${periodOf(s["valid"])}` : [];
    const by = s["revoked_by"] !== undefined ? t` (no value since ${op(s["revoked_by"])})` : [];
    // One per field and stretch (04-contract-types `AwaitingImpact.filled_gaps`): named as overwritten is.
    const field = s["field"] !== undefined ? t` ${fieldOf(s["field"])}` : [];
    out.push(t`${pre}a gap filled:${field}${period}${by}`);
  }
  for (const w of arr(i.reverted)) {
    const s = obj(w);
    out.push(
      t`${pre}reverted: ${op(s["seq"])} (${actorOf(s["actor"])}) ${join(arr(s["fields"]).map(fieldOf), t`, `)}`,
    );
  }
  for (const ref of arr(i.referrers)) out.push(t`${pre}still referenced by ${targetOf(ref)}`);
  return out;
}

/** A side part of which a deletion has since removed (`partially_deleted`): not "no value then". */
const sideDeleted = (x: R): Part[] =>
  x["partially_deleted"] === true ? t`; part of it has since been deleted and is left out` : [];

/**
 * A side's values over its spans, or its values. On a state table a stretch without a value is all
 * there is to a revoke (05-time): `no value` there, never `no row`. `no row` when an event or
 * timeless table's row does not exist.
 */
function sideOf(x: R): Part[] {
  const spans = arr(x["spans"]);
  if (x["exists"] === false && spans.length === 0) return t`no row`;
  if (spans.length > 0) {
    return join(
      spans.map((sp) => {
        const s = obj(sp);
        return t`${periodOf(s)} ${s["values"] === null ? t`no value` : namedValues(s["values"])}`;
      }),
      t`; `,
    );
  }
  return namedValues(x["values"]);
}

/** The fields a revert does not write back, dropped from the schema since (`dropped_fields`). */
export function droppedLines(x: R, what: Part[]): Line[] {
  const fields = arr(x["dropped_fields"]);
  return fields.length === 0
    ? []
    : [t`${what}: ${join(fields.map(fieldOf), t`, `)} (dropped from the schema since)`];
}

/** `saveslot pending show <pi_…>` (06 §5.1). */
export function pendingDetail(r: PendingDetailResult, now: Date): Line[] {
  const x = r as unknown as R;
  const type = x["type"];
  const out: Line[] = [
    t`${idOf(x["id"])} ${codeOf(type, TYPES)} · ${itemTarget(x["target"], x["slot"])} · ${codeOf(x["status"], STATUSES)} · opened ${openFor(x["opened_at"], now)} ago · version ${idOf(x["item_ver"])}`,
    t`  opened by ${actorOf(x["opened_by"])}, ${time(String(x["opened_at"] ?? ""))} · reason ${codeOf(x["reason"], REASONS)}`,
  ];
  if (type === "awaiting_confirmation") {
    const p = obj(x["proposal"]);
    const what = isObj(p["revert"])
      ? t`undo ${op(p["revert"]["undo"])}${p["revert"]["include_later"] === true ? t` and what came after` : []}`
      : p["set"] === null
        ? t`revoke`
        : namedValues(p["set"]);
    const period = isObj(p["valid"]) ? t` (${periodOf(p["valid"])})` : [];
    out.push(
      t`  proposed: ${codeOf(p["intent"], INTENTS)} ${what}${period} (${op(p["seq"])}, ${actorOf(p["actor"])})`,
    );
    out.push(...droppedLines(obj(p["revert"]), t`  would not write back`));
    const current = obj(x["current"]);
    out.push(t`  in effect now: ${sideOf(current)}${sideDeleted(current)}`);
    const impact = impactOf(x["impact"], false);
    if (impact.length > 0) out.push(t`  what taking effect would change:`, ...impact);
    if (x["status"] === "open" && !refusedNow(x).some((d) => d["decision"] === "confirm"))
      out.push(t`  the value in effect does not change until it is confirmed`);
  }
  if (type === "conflict") {
    const e = obj(x["effective"]);
    const by = e["seq"] !== undefined ? t` (${op(e["seq"])}, ${actorOf(e["actor"])})` : [];
    out.push(t`  in effect: ${sideOf(e)}${by}${sideDeleted(e)}`);
    const impacts = obj(x["candidate_impact"]);
    for (const c of arr(x["candidates"])) {
      const cd = obj(c);
      const vals = cd["values"] !== undefined ? namedValues(cd["values"]) : t`no values`;
      const period = isObj(cd["valid"]) ? t` (${periodOf(cd["valid"])})` : [];
      out.push(
        t`  candidate ${count(cd["index"])}: ${codeOf(cd["intent"], INTENTS)} ${vals}${period} (${op(cd["seq"])}, ${actorOf(cd["actor"])}, ${codeOf(cd["cause"], CAUSES)})`,
      );
      const key = String(cd["index"]);
      if (Object.hasOwn(impacts, key)) {
        const lines = impactOf(impacts[key], true);
        if (lines.length > 0) out.push(t`    taking it would change:`, ...lines);
      }
    }
    const prev = obj(x["previous"]);
    out.push(t`  before both: ${sideOf(prev)} (${op(prev["seq"])})`);
    // Part of the merge base a deletion has since removed: not "no value then".
    if (prev["partially_deleted"] === true)
      out.push(
        t`    part of it has since been deleted and is left out; take_previous writes back what is there after the deletion`,
      );
    const reverted = arr(x["reverted_by_previous"]);
    if (reverted.length > 0) {
      out.push(t`  take_previous would undo: ${join(reverted.map(revertedWrite), t`; `)}`);
    }
    out.push(...droppedLines(x, t`  take_previous would not write back`));
  }
  if (type === "flagged") {
    out.push(
      t`  matched on: ${join(arr(x["keys"]).map(fieldOf), t`, `)}${isObj(x["matched_values"]) ? t` (${namedValues(x["matched_values"])})` : []}${sideDeleted(x)}`,
    );
    for (const rel of arr(x["related"])) out.push(t`  may duplicate ${targetOf(rel)}`);
  }
  if (type === "schema_change") {
    out.push(
      t`  draft ${idOf(x["draft"])} · to schema v${count(x["target_sv"])} · ${num(arr(x["changes"]).length)} changes`,
    );
    // Each change as `saveslot slot change` and MCP give it, not as JSON (#1142).
    const open = x["status"] === "open";
    for (const c of arr(x["changes"])) {
      const ch = obj(c);
      const old =
        ch["compatible_with_old_writes"] === true
          ? t`writes in the earlier version still taken`
          : t`writes in the earlier version refused`;
      const loses = ch["destructive"] === true ? t`loses data` : t`loses no data`;
      const waits = open && ch["auto"] !== true ? t` · waits for confirmation` : [];
      out.push(
        t`    ${changeTarget(ch["target"], ch["from"])}: ${code(String(ch["change"] ?? ""), CHANGE_CODES)} (${code(String(ch["class"] ?? ""), CLASSES)}) · ${old} · ${loses}${waits}`,
      );
    }
    const impact = obj(x["impact"]);
    const derived = arr(impact["derived_changed"]).map((y) => {
      const d = obj(y);
      return t`${name(String(d["table"] ?? ""))} ${rowCount(d["rows"])}`;
    });
    out.push(
      t`  impact (an estimate made when the draft was submitted): ${rowCount(impact["rows_affected"])} to change${derived.length > 0 ? t`; derived values change in ${join(derived, t`, `)}` : []}`,
    );
    // A migration's pause (08 «Building and switching (one write transaction)»): reads and writes of the tenant wait for it.
    const seconds = obj(x["impact"])["estimated_seconds"];
    if (typeof seconds === "number")
      out.push(
        t`  confirming pauses SaveSlot for about ${num(seconds)} s while the tables are rebuilt (estimated on the data when the draft was submitted)`,
      );
    const lost = arr(obj(x["impact"])["source_deletion_lost"]);
    if (lost.length > 0)
      out.push(
        t`  once confirmed, a source that recorded something in ${join(
          lost.map((n) => [name(String(n))]),
          t`, `,
        )} until then can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records there: if something is to go, delete it first and wait until that deletion has run`,
      );
    // A failed build: the first value that does not convert, as of now (04-contract-types
    // `MigrationStatus`), never the value.
    const m = obj(x["migration"]);
    if (m["state"] === "failed") {
      const f = obj(m["failure"]);
      out.push(
        f["table"] === undefined
          ? t`  the migration to schema v${count(m["target_sv"])} failed; the slot stays as it is. If saveslot verify lists values of its tables that differ from what the log gives, put them right first (saveslot verify --repair), then submit the change again`
          : t`  the migration to schema v${count(m["target_sv"])} failed; the slot stays as it is: ${name(String(f["table"]))}.${name(String(f["field"]))} in row ${idOf(f["row"])} does not convert (${codeOf(f["reason"], CONVERT_FAILURES)}; the first such value as of now)`,
      );
    }
  }
  if (type === "deletion") {
    const totals = obj(x["totals"]);
    const until = time(String(x["expires_at"] ?? ""));
    const resolution = obj(x["resolution"]);
    // Until when it can be cancelled while it still can (open, not overdue: whatever this
    // credential may decide); past that, said as it is, not "until" a moment gone. A cancelled one
    // says nothing of it (how it ended follows).
    const when =
      x["status"] === "open"
        ? x["overdue"] === true
          ? t` · its grace period ended ${until}; not carried out yet`
          : t` · ${cancelWhen(x, x["expires_at"])}`
        : resolution["decision"] === "cancel"
          ? []
          : t` · its grace period ended ${until}`;
    out.push(
      t`  deletes ${count(totals["sources"])} sources, ${rowCount(totals["rows"])}, ${count(totals["derived"])} derived values${when}`,
    );
    for (const st of arr(x["states"])) out.push(deletionStateLine(st));
    if (x["status"] === "open") out.push(...cancelSooner(x, t`  `));
    out.push(...cancelFirstLines(x));
  }
  out.push(...closedLines(x));
  // Blocked: no decision for now, whatever the credential may decide (06 §5.1).
  if (x["status"] === "open" && isObj(x["blocked"])) {
    const b = obj(x["blocked"]);
    out.push(
      x["type"] === "schema_change"
        ? t`  ${switchBlockedBy(b["deletions"], b["expires_at"])}`
        : t`  no decision for now: ${blockedBy(t`its target`, b["deletions"], b["expires_at"])}`,
    );
  }
  // Each with its reason; of one not known here, only that it cannot be done now (04-contract §6).
  if (x["status"] === "open")
    for (const d of refusedNow(x))
      out.push(t`  ${whyRefused(d) ?? t`cannot be done now: ${codeOf(d["decision"], DECISION)}`}`);
  const decisions = arr(x["decisions"]).map((d) => [codeOf(d, DECISION)]);
  if (decisions.length > 0) out.push(t`  choices: ${join(decisions, t` / `)}`);
  return [...out, ...warningsAndNotices(r)];
}

/**
 * How a closed item ended (04-contract-types §4.8 ItemResolution): resolved by whom, with which
 * decision, the candidate taken (its index, as --candidate names it) and the note the decision was
 * given (the caller's text, inside the boundary); or executed; or superseded. In an item's details
 * and in the `item_closed` error, whose `resolution` and `superseded` have the same shape.
 */
export function closedLines(x: R): Line[] {
  const out: Line[] = [];
  const res = x["resolution"];
  if (isObj(res)) {
    if (res["executed"] === true) {
      out.push(t`  executed at ${op(res["seq"])}, ${time(String(res["at"] ?? ""))}`);
    } else {
      const note = res["note"] !== undefined ? t` · note ${untrusted(String(res["note"]))}` : [];
      const n = int(res["candidate"]);
      const cand = n !== undefined ? t`, candidate ${num(n)}` : [];
      out.push(
        t`  resolved: ${codeOf(res["decision"], DECISION)}${cand} (${op(res["seq"])}, ${actorOf(res["actor"])})${note}`,
      );
    }
  }
  const sup = x["superseded"];
  if (isObj(sup)) {
    out.push(
      t`  superseded: ${codeOf(sup["reason"], SUPERSEDED)}${sup["by"] !== undefined ? t` by ${op(sup["by"])}` : []}`,
    );
  }
  return out;
}

/** A write take_previous takes back or hides: its operation, its writer and the fields it loses. */
const revertedWrite = (w: unknown): Part[] => {
  const x = obj(w);
  const fields = arr(x["fields"]);
  return t`${op(x["seq"])} (${actorOf(x["actor"])})${fields.length > 0 ? t` ${join(fields.map(fieldOf), t`, `)}` : []}`;
};

/** A verb agreeing with a count: its singular form for 1. */
const one = (n: number, singular: Part[], plural: Part[]): Part[] => (n === 1 ? singular : plural);

/**
 * The rows whose premises a write marked or unmarked (05 §6; 04-contract-types §5.1
 * `PremiseAffected`): those now marked, each once however many of its declarations, the ones not
 * listed (beyond the list, or in tables this credential cannot see) counted; then those whose
 * premises are back to the values declared.
 */
export function premiseAffectedLines(w: R): Line[] {
  if (!isObj(w["premise_affected"])) return [];
  const a = w["premise_affected"];
  const out: Line[] = [];
  const marked = int(a["count"]) ?? 0;
  if (marked > 0) {
    const seen = new Set<string>();
    const listed: Part[][] = [];
    for (const e of arr(a["rows"])) {
      const target = obj(obj(e)["target"]);
      const key = `${String(target["table"])} ${String(target["row"] ?? target["entity"])}`;
      if (seen.has(key)) continue;
      seen.add(key);
      listed.push(targetOf(target));
    }
    const more =
      marked > listed.length ? t` (and ${rowCount(marked - listed.length)} not listed)` : [];
    out.push(
      t`  ${rowCount(marked)} ${one(marked, t`rests`, t`rest`)} on what this changed and now ${one(marked, t`carries`, t`carry`)} "premise changed"${listed.length > 0 ? t`: ${join(listed, t`, `)}` : []}${more}`,
    );
  }
  const matched = int(a["matched"]) ?? 0;
  if (matched > 0) {
    out.push(
      t`  ${rowCount(matched)} ${one(matched, t`rests`, t`rest`)} on premises back to the values declared and no longer ${one(matched, t`carries`, t`carry`)} "premise changed"`,
    );
  }
  return out;
}

/**
 * `saveslot pending resolve` (06 §5.2): the decision and the item's new version; what the write it
 * triggered did (its operation, the derived values that changed, the items it opened or
 * superseded). A replay says that nothing new was recorded.
 */
export function resolveResult(r: ResolveResult): Line[] {
  const x = r as unknown as R;
  // The item's kind after its ID, as MCP writes it (05 §6 `pending_resolve`).
  const kind = x["type"] !== undefined ? t` ${codeOf(x["type"], TYPES)}` : [];
  if (x["replayed"] === true) {
    return [
      t`${idOf(x["id"])}${kind} was already resolved as ${codeOf(x["decision"], DECISION)}; nothing new was recorded`,
      ...warningsAndNotices(r),
    ];
  }
  const out: Line[] = [
    t`${idOf(x["id"])}${kind} resolved: ${codeOf(x["decision"], DECISION)} · version ${idOf(x["item_ver"])}`,
  ];
  const w = obj(x["write"]);
  if (w["seq"] !== undefined) {
    out.push(t`  written as ${op(w["seq"])} (${num(arr(w["ops"]).length)} ops)`);
    const derived = arr(w["derived"]);
    if (derived.length > 0)
      out.push(t`  derived values changed: ${num(int(w["derived_total"]) ?? derived.length)}`);
    out.push(...premiseAffectedLines(w));
    for (const p of arr(w["pending"]))
      out.push(t`  opened ${idOf(obj(p)["item"] ?? obj(p)["id"])}`);
    for (const sup of arr(w["superseded"])) {
      const q = obj(sup);
      out.push(t`  superseded ${idOf(q["item"])} (${codeOf(q["reason"], SUPERSEDED)})`);
    }
  }
  // take_previous: the writes it took back or hid, as the item's details listed them.
  const reverted = arr(x["reverted_by_previous"]);
  if (reverted.length > 0) {
    out.push(t`  undid: ${join(reverted.map(revertedWrite), t`; `)}`);
  }
  out.push(...droppedLines(x, t`  not written back`));
  // A schema decision: the version switched to, and the slot's new name when it was renamed.
  if (isObj(x["schema"])) {
    const sc = obj(x["schema"]);
    if (sc["switched"] === true) {
      out.push(t`  switched to schema v${count(sc["sv"])}`);
      if (sc["slot"] !== undefined) out.push(t`  slot renamed to ${name(String(sc["slot"]))}`);
      const lost = arr(sc["source_deletion_lost"]);
      if (lost.length > 0)
        out.push(
          t`  a source that recorded something in ${join(
            lost.map((n) => [name(String(n))]),
            t`, `,
          )} until now can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes the records already there; records added from now on can be deleted by their source`,
        );
    } else if (obj(sc["migration"])["state"] === "failed")
      out.push(
        t`  not switched: the migration to schema v${count(obj(sc["migration"])["target_sv"])} failed; the slot stays as it is`,
      );
    else if (obj(sc["migration"])["state"] === "building")
      out.push(
        t`  not switched yet: the migration to schema v${count(obj(sc["migration"])["target_sv"])} is building`,
      );
    else out.push(t`  not switched: the slot stays as it is`);
  }
  return [...out, ...warningsAndNotices(r)];
}
