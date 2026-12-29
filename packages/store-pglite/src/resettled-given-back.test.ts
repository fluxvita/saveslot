// `values.resettled` on logs 0.6.0 wrote (./testing/resettled-sample.fixture.ts): rows it settled
// again, one of their sources then deleted and the deletion cancelled, twice over. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancelDeletion, confirmDeletion, previewDeletion } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import {
  type Any,
  ctx,
  end,
  givenValues,
  load,
  minuteNow,
  nextNow,
  put,
  type Row,
  reads,
  resettle,
  rowNow,
  rowsOf,
  s,
  scratch,
  spare,
  sql,
  useResettledSample,
} from "./testing/resettled-sample.fixture.ts";

useResettledSample();

describe.each(["cancelled", "restated"])("the log %s", (name) => {
  let rows: Row[];
  beforeEach(async () => {
    await load(name);
    rows = await rowsOf();
  });

  // The rows were written before the switch that changed the unit, and the event after it: what it
  // gave is in g, what the writes and the sample's cancellations gave is in kg.
  it.each(["both", "undo", "apart"])(
    "settled again, then deleted by source, then given back: the row %s",
    async (title) => {
      await end("withdrawn");
      const wrong = rows.filter((r) => r.title !== "other");
      await resettle(wrong, await givenValues(wrong));
      const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const remove = async (words: string): Promise<string> => {
          const [x] = await sql(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%"${words}"%`],
          );
          const { binding } = await previewDeletion(s.store, { sources: [x.id] } as never);
          const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
            binding,
            handle: `dc_${words.replaceAll(" ", "_")}_${minuteNow()}`,
          } as never);
          return d.deletion.id;
        };
        const cancel = (id: string) =>
          cancelDeletion(s.store, anchor, ctx(), { id, request: { content: "cancel" } } as never);
        const sound = () => replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
        // In `restated`, the undo gives the value of "mid" back, which is there again.
        const undone = name === "restated" ? "7000 3.4" : "6000 2.3";
        const settled = title === "undo" ? undone : "5000 1.3";
        for (const r of rows.filter((x) => x.title === title)) {
          const at = `${r.kind} ${title}`;
          const all = async (want: string, step: string) => {
            const got = await reads(r);
            expect(got, `${at}: ${step}`).toEqual(got.map(() => want));
          };
          await all(settled, "settled");
          // The writes' own values, converted: the first write's is 6 kg and 2.26 on every row.
          const words = title === "apart" ? `${at} one` : `${at} two`;
          for (const time of ["once", "again"]) {
            const d = await remove(words);
            if (title === "apart")
              expect(await rowNow(r), `${at}: deleted ${time}`).toBeUndefined();
            else await all(title === "undo" ? settled : "6000 2.3", `deleted ${time}`);
            await sound();
            await cancel(d);
            await all(settled, `given back ${time}`);
            await sound();
          }
          // Judged on what was given back, in its own unit.
          const [amount, rate] = settled.split(" ");
          const same = await put(r, { amount: { value: amount, unit: "g" }, rate });
          const given = Object.values(same.ops[0].fields as Record<string, Any>).flat();
          expect(
            given.map((x: Any) => x.result),
            `${at}: the same value`,
          ).toEqual(["noop", "noop"]);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    600_000,
  );
});
