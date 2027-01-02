// What limits cancelling a deletion (kernel pending/cancellable-until.ts `cancelLimits`) is found by
// index, however long the log: no read of it scans the log's events or their content. Fictional
// data; the filler's events are stand-ins that no read here decodes.

import { cancelLimits } from "@fluxvita/saveslot-kernel/testing";
import { expect, it } from "vitest";
import {
  type Any,
  BACK,
  ctx,
  remove,
  requests,
  row,
  store,
  useStores,
  wait,
} from "./testing/carried-value.fixture.ts";

useStores();
const FILLER = 40_000;

it("scans neither the log's events nor its content", async () => {
  const r = await row("none");
  await r.set("quince");
  const a = requests();
  // It gives back what the first one deletes, and stays: what limits the second.
  await BACK.undo(r);
  await r.set("medlar");
  const b = requests();
  const one = await remove(a);
  wait(3600);
  const two = await remove(b);
  // Events since, on other rows; one in fifty is an item's.
  await store().write(async (tx) => {
    const tail = Number(
      ((await tx.query("SELECT max(seq) AS at FROM log_events")).rows[0] as Any).at,
    );
    await tx.query(
      `INSERT INTO log_events (seq, header, header_hash, type, actor, at, op, target_table, target_row)
       SELECT $1::bigint + g, '{}', decode(repeat('00', 32), 'hex'),
         CASE WHEN g % 50 = 0 THEN 'item.merged' ELSE 'write.base' END, 'x', '2026-11-10',
         $1::bigint + g, 'filler', 'r' || g FROM generate_series(1, $2::int) g`,
      [tail, FILLER] as never,
    );
    await tx.query(
      `INSERT INTO log_content (seq, path, body, checksum_text)
       SELECT $1::bigint + g, p, '{}', 'h' FROM generate_series(1, $2::int) g, unnest(ARRAY['head', 'target']) p
       ORDER BY md5(g::text || p)`,
      [tail, FILLER] as never,
    );
    await tx.query("ANALYZE log_events");
    await tx.query("ANALYZE log_content");
  });
  const sent: { sql: string; params: unknown[] }[] = [];
  const limits = await store().read((tx) =>
    cancelLimits(
      {
        ...tx,
        query: (sql: string, params: unknown[] = []) => {
          sent.push({ sql, params });
          return tx.query(sql, params as never);
        },
      } as never,
      [one, two],
      ctx().now,
    ),
  );
  expect([...limits.keys()]).toEqual([two]);
  expect(limits.get(two)).toMatchObject({ cancellable_until_by: one });
  const onLog = sent.filter((x) => /log_events|log_content/.test(x.sql));
  expect(onLog.length).toBeGreaterThanOrEqual(5);
  for (const { sql, params } of onLog) {
    const plan = await store().read(async (tx) => {
      // As on a large store: the tables do not fit in the cache the planner assumes.
      await tx.query("SET LOCAL effective_cache_size = '64kB'");
      const found = await tx.query(`EXPLAIN ${sql}`, params as never);
      return found.rows.map((x) => Object.values(x as Any)[0]).join("\n");
    });
    expect(plan, sql).not.toMatch(/Seq Scan on log_(events|content)/);
  }
}, 240_000);
