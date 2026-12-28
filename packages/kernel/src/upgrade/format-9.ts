// The step from storage format 8 to 9 (02-architecture §8 «The upgrade mechanism», «The current
// state»).
//
// This is the one step of the release that comes after 0.6: every change that release makes to the
// tenant storage goes into this step, in a file of its own as format 8's parts are (./format-8.ts).
//
// The number itself is needed: a release that writes a source of the kind `page_action`
// (09-event-format «A write made on a page») writes it only for a tenant at this format, which a
// 0.6 process refuses to open. The events' `v` would not stop one: opening a store does not replay
// its log.
//
// It adds members to `principals`, with a connection's issuer (`members8To9`).
//
// What it does, in order:
// - takes the column `corroboration_ends` out of `base_sources`: a corroboration's explicit ends
//   are worked out from the log wherever they are needed (../judge/state.ts), and the copy was read
//   by nothing;
// - creates `affected_marks`, empty: the impact query's marks, one per earlier read and target it
//   reached (03-data-model/02-integrity-and-records.md «Querying the reads a correction affects»);
// - drops `possibly_affected`, the table it replaces, whose shape it cannot take. 0.6 never inserts
//   into it, so the old table is empty in every store and nothing moves.
//
// The step may drop what 0.6 has because this release is a stop-all upgrade (02-architecture.md
// «Steps only add», «The exception: tables a step replaces»: no process of the previous version runs
// any more).
//
// It adds the index of `external_keys` by the row that yielded a key: a write to a table with an
// external key looks entries up by it, once an op, and read the whole table without it. Few rows
// ever yield a key, so the index holds only those.
//
// Format 9 is not settled until the first tag that writes it. Until then a store already at 9 (a
// development build's) does not run this step again and lacks what is added here after it was made:
// such stores are rebuilt, not upgraded, and no sample of format 9 is made.

import { AFFECTED_MARKS_DDL, EXTERNAL_KEYS_YIELDED_DDL } from "../store/format-v1.ts";
import type { UpgradeStep, UpgradeTx } from "../store/upgrade.ts";
import { statements } from "./format-8-activity.ts";

/** The step's change of `base_sources`. */
export async function dropCorroborationEnds8To9(tx: UpgradeTx): Promise<void> {
  await tx.query("ALTER TABLE base_sources DROP COLUMN corroboration_ends");
}

/** The step's change of `external_keys`. */
export async function yieldedIndex8To9(tx: UpgradeTx): Promise<void> {
  await tx.query(EXTERNAL_KEYS_YIELDED_DDL);
}

/**
 * The step's change of `principals`: members are a kind of principal, and a connection has its
 * issuer, which is the `actor` of its registration (09-event-format §5.3). The constraint has the
 * name the database gives it when the table is made.
 */
export async function members8To9(tx: UpgradeTx): Promise<void> {
  await tx.query("ALTER TABLE principals DROP CONSTRAINT principals_kind_check");
  await tx.query(
    `ALTER TABLE principals ADD CONSTRAINT principals_kind_check
       CHECK (kind IN ('user', 'connection', 'member', 'system'))`,
  );
  await tx.query(`ALTER TABLE principals ADD COLUMN issuer TEXT COLLATE "C"`);
  await tx.query(
    `UPDATE principals p SET issuer = e.actor FROM log_events e
      WHERE p.kind = 'connection' AND e.seq = p.registered_seq`,
  );
}

/** The step's change of the impact query's marks: `affected_marks` in place of `possibly_affected`. */
export async function affectedMarks8To9(tx: UpgradeTx): Promise<void> {
  for (const st of statements(AFFECTED_MARKS_DDL)) await tx.query(st);
  await tx.query("DROP TABLE possibly_affected");
}

/** What the step does, as the step itself runs it; a test's store taken back to 8 is brought up with it. */
export async function run8To9(tx: UpgradeTx): Promise<void> {
  await dropCorroborationEnds8To9(tx);
  await yieldedIndex8To9(tx);
  await members8To9(tx);
  await affectedMarks8To9(tx);
}

export const STEP_8_TO_9: UpgradeStep = { from: 8, run: run8To9 };
