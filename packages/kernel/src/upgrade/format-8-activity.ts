// The activity part of the step from storage format 7 to 8 (02-architecture §8 «The current state»,
// «The index columns of `log_events`»; contract section 10 `activity`), called by ./format-8.ts.
// Only adds, and reads only what format 7 has:
// - `table_activity`, filled from the log: each event of the log, in order, does to it what `apply`
//   does (../apply/table-activity.ts), so the step gives the table replay gives;
// - `activity_last_seen`, empty: no one has called `activity` before this format;
// - `principals.scope_seq`, each connection's latest `principal.scope_changed`, from the log;
// - the head events' partial indexes of `log_events`, built from the log alone.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import {
  ACTIVITY_LAST_SEEN_DDL,
  LOG_EVENTS_HEAD_INDEXES,
  TABLE_ACTIVITY_DDL,
} from "../store/format-v1.ts";
import {
  type ActivityEvent,
  activityBlocksOf,
  TableActivityWriter,
  tableActivityOf,
} from "../store/table-activity.ts";
import type { UpgradeTx } from "../store/upgrade.ts";

/** The event types that set or remove a row of `table_activity`. */
const ACTIVITY_TYPES = [
  "write.base",
  "write.derived",
  "item.resolved",
  "schema.switched",
  "deletion.confirmed",
  "deletion.cancelled",
  "deletion.executed",
  "slot.removed",
] as const;

/** The statements of a DDL text, one each (a step sends one statement a query). */
const statements = (ddl: string): string[] =>
  ddl
    .split(/;\n/)
    .map((s) => s.trim().replace(/;$/, ""))
    .filter((s) => s !== "");

export async function activity7To8(tx: UpgradeTx): Promise<void> {
  for (const st of [
    ...statements(TABLE_ACTIVITY_DDL),
    ...statements(ACTIVITY_LAST_SEEN_DDL),
    ...LOG_EVENTS_HEAD_INDEXES.map((s) => s.replace(/;$/, "")),
  ])
    await tx.query(st);
  await tx.query("ALTER TABLE principals ADD COLUMN scope_seq BIGINT");
  await tx.query(
    `UPDATE principals p SET scope_seq = x.seq
       FROM (SELECT c.body::jsonb ->> 'principal' AS id, max(e.seq) AS seq
               FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'principal'
              WHERE e.type = 'principal.scope_changed' GROUP BY 1) x
      WHERE p.id = x.id`,
  );
  const events = await tx.query<{
    seq: string | number;
    type: string;
    op: string | number;
    at: string;
    actor: string;
    slot: string | null;
  }>(`SELECT seq, type, op, at, actor, slot FROM log_events WHERE type = ANY($1) ORDER BY seq`, [
    [...ACTIVITY_TYPES],
  ] as never);
  const writer = new TableActivityWriter(tx);
  for (const e of events.rows) {
    const ev: ActivityEvent = {
      type: e.type,
      seq: Number(e.seq) as Seq,
      op: Number(e.op) as Seq,
      at: e.at,
      actor: e.actor,
      slot: e.slot ?? undefined,
      present: await activityBlocksOf(tx, Number(e.seq) as Seq),
    };
    await writer.add(ev, await tableActivityOf(tx, ev));
  }
  await writer.flush();
}
