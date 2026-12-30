// A live tenant replayed from empty, and exported then imported, gives the tables it has
// (02-architecture K12; 04-contract §17 `import`): after deletions carried out, while others are
// still pending (the export then holds placeholders, and the import adds their tombstones).
// Shared by the deletion and restore properties and their fixed samples.

import {
  appendImportEvent,
  importIntoStaging,
  type ReconcileMismatch,
  reconcileLog,
  type UncheckedRebuild,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { expect } from "vitest";
import type { PgliteTenantStore } from "../backend.ts";
import { activityFilled, stepGivesTheSame } from "./activity-step.fixture.ts";
import { bodyOf, replicated } from "./export-file.fixture.ts";
import type { ReusableStore } from "./reusable-store.fixture.ts";

const IMPORTER = `u_${"2".repeat(26)}`;
const TARGET = `tn_${"8".repeat(26)}`;

/**
 * `live` replayed from empty into `a`, then exported and imported into `a` (with a held file's
 * tombstones and the imported log replayed from empty into `b`): each agrees with `live` table by
 * table. `outsideLog` are the `sources` rows (by `seq`) a fixture put into `live` by hand, which no
 * event gives: those rows alone are left out of the comparison, every other mismatch fails.
 * Every rebuilt table is held to its switch's checksum (09-event-format §5.5): a deletion of this
 * version that left one out fails here. A log an earlier release wrote so gives `unchecked`, told
 * of each table not held.
 */
export async function replaysAsLive(
  live: PgliteTenantStore,
  a: ReusableStore,
  b: ReusableStore,
  o: {
    readonly outsideLog?: readonly number[];
    readonly exportedAt: string;
    readonly unchecked?: (rebuild: UncheckedRebuild) => void;
  },
): Promise<void> {
  const left: UncheckedRebuild[] = [];
  const onUnchecked = (x: UncheckedRebuild) => (o.unchecked ?? ((y) => left.push(y)))(x);
  await compared(live, a, b, { ...o, onUnchecked });
  expect(left, "a deletion lists the checksum of every rebuild it changes").toEqual([]);
}

/** For a comparison of a log this version wrote made without `replaysAsLive`. */
export const everyRebuildChecked = (x: UncheckedRebuild): never => {
  throw new Error(`a deletion left out the checksum of a rebuild: ${JSON.stringify(x)}`);
};

async function compared(
  live: PgliteTenantStore,
  a: ReusableStore,
  b: ReusableStore,
  o: {
    readonly outsideLog?: readonly number[];
    readonly exportedAt: string;
    readonly onUnchecked: (rebuild: UncheckedRebuild) => void;
  },
): Promise<void> {
  const { onUnchecked } = o;
  const byHand = new Set(
    (o.outsideLog ?? []).flatMap((s) => [String(s), `s_${String(s).padStart(16, "0")}`]),
  );
  const putByHand = (m: ReconcileMismatch) =>
    m.table === "sources" && m.row !== undefined && byHand.has(m.row);
  const agrees = (step: string, r: Awaited<ReturnType<typeof reconcileLog>>) => {
    const left = r.mismatches.filter((m) => !putByHand(m));
    expect({
      step,
      mismatches: left,
      // The places not listed (past the cap) count too: none may be left.
      unlisted: r.mismatches_total - r.mismatches.length,
    }).toEqual({ step, mismatches: [], unlisted: 0 });
  };
  await a.reset();
  agrees("replayed from empty", await reconcileLog({ live, scratch: a.store, onUnchecked }));
  // The replay taken back to format 7 and given the step's activity part: what it fills from the
  // log (table_activity, principals.scope_seq) is what apply kept live.
  // Not of a tenant with members: there were none at format 7, whose table refuses them.
  const members = await live.read((tx) =>
    tx.query("SELECT 1 FROM principals WHERE kind = 'member' LIMIT 1"),
  );
  if (members.rows.length === 0) await stepGivesTheSame(a.store, await activityFilled(live));

  const lines: string[] = [];
  await live.read((tx) =>
    writeExport(tx, { exportedAt: o.exportedAt as never }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  await a.reset();
  const staged = await importIntoStaging({ staging: a.store, body: bodyOf(lines), onUnchecked });
  if (staged.placeholders.length === 0) {
    // Nothing held: the import gives the live tables, the rows put in by hand apart.
    const strip = (r: Record<string, string[]>) => ({
      ...r,
      sources: (r["sources"] ?? []).filter(
        (x) => !byHand.has(String((JSON.parse(x) as { seq: unknown }).seq)),
      ),
    });
    expect(strip(await a.store.read(replicated))).toEqual(strip(await live.read(replicated)));
    return;
  }
  // Held content: the import adds a tombstone for each deletion held (as its execution at the
  // source would), and the log it leaves replays from empty to the same tables.
  await appendImportEvent(a.store, {
    user: IMPORTER as never,
    tenant: TARGET as never,
    manifest: staged.manifest,
    placeholders: staged.placeholders,
    now: o.exportedAt as never,
  });
  await b.reset();
  agrees(
    "imported, then replayed from empty",
    await reconcileLog({ live: a.store, scratch: b.store, onUnchecked }),
  );
}
