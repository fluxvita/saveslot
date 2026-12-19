// The text of `saveslot activity list` and `activity tables` (06-cli §4.7): one line per entry or
// table. A connection's name is its user's text: inside the boundary; table and slot names as
// names, an operation number and a moment as the service gives them.

import type {
  ActivityEntry,
  ActivityFeedResult,
  ActivityPosition,
  ActivityTablesResult,
} from "@fluxvita/saveslot-client";
import { TEXTS } from "../texts.ts";
import { code, id, join, type Line, name, num, t, table, time, words } from "./text.ts";
import { actorOf, op } from "./values.ts";

const KINDS: ReadonlySet<string> = new Set([
  "write",
  "resolve",
  "schema_change",
  "slot",
  "deletion",
  "principal",
  "tenant",
]);
const TABLE_KINDS: ReadonlySet<string> = new Set(["base", "derived"]);

/** A position as `--after` takes it: `<seq>:<restore_count>`. */
export const positionWord = (p: ActivityPosition): string => `${p.seq}:${p.restore_count}`;
const positionOf = (p: ActivityPosition): Line => t`${num(p.seq)}:${num(p.restore_count)}`;

/** One entry: operation, moment, slot, principal, kind, tables touched, items. */
export function activityLine(e: ActivityEntry): Line {
  const slot = e.slot !== undefined ? [name(e.slot)] : [words(TEXTS.activityNoSlot)];
  const tables =
    e.tables.length === 0
      ? [words(TEXTS.activityNoTables)]
      : join(
          e.tables.map((x) => [x.name !== undefined ? table(x.name) : id(x.table_id)]),
          t`,`,
        );
  const items =
    e.item_count !== undefined ? t`  ${num(e.item_count)} ${words(TEXTS.activityItems)}` : [];
  return t`${op(e.seq)} ${time(e.at)}  ${slot}  ${actorOf(e.actor)}  ${code(e.kind, KINDS)}  ${tables}${items}`;
}

/**
 * `activity list`: the entries, then the position to read on from: as `--after` reading forward,
 * as `--before` reading back (`order: desc`, 04-contract §10 `activity`).
 */
export function activityList(r: ActivityFeedResult, order: "asc" | "desc" = "asc"): Line[] {
  const out: Line[] = r.entries.map(activityLine);
  if (r.entries.length === 0) out.push([words(TEXTS.activityNone)]);
  out.push(
    order === "desc"
      ? t`${words(TEXTS.activityReadOn)} --before ${positionOf(r.next_position)}`
      : t`${words(TEXTS.activityReadOn)} --after ${positionOf(r.next_position)}`,
  );
  if (r.has_more) out.push([words(TEXTS.activityMore)]);
  return out;
}

/** `activity tables`: one line per table that changed, then the end seen. */
export function activityTables(r: ActivityTablesResult): Line[] {
  const out: Line[] = r.tables.map(
    (x) =>
      t`${table(x.table)}  ${code(x.kind, TABLE_KINDS)}  ${op(x.last_op)} ${time(x.last_at)}  ${id(x.last_actor)}`,
  );
  if (r.tables.length === 0) out.push([words(TEXTS.activityNoChange)]);
  out.push(
    t`${words(TEXTS.activityEndSeen)} ${positionOf({ seq: r.head_seq, restore_count: r.restore_count })}`,
  );
  return out;
}
