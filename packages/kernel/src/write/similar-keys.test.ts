// `similarKeys` over a stubbed store (10-types-and-units «相近的键 · 比较范围»: "only the 5,000
// most recently written are compared"): the 5,000th most recently written entity is compared, the
// 5,001st is not; what is read of the store is read once a request (`KeyCache`). The store's
// reads are answered by their SQL: the entity key index by pages (`entity_keys`), which key
// blocks are readable (`log_content` through `READABLE_CONTENT`), the entities with a value.

import type { CompiledBaseTable, EntityId, FieldId } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { ReadTx } from "../store/ports.ts";
import { createKeyCache, SIMILAR_SCOPE, similarKeys } from "./keys.ts";

const TABLE = {
  id: "t2",
  name: "budgets",
  kind: "base",
  description: "budgets",
  time: { type: "state", granularity: "date" },
  physical: { table: "t_t2_v1" },
  fields: [{ id: "f1", name: "category", type: "text", required: true, description: "category" }],
  entity_key: ["f1"],
} as unknown as CompiledBaseTable;

/** A store of entities with keys, the first written the oldest; the count of reads it answered. */
function stubStore(keys: readonly string[]) {
  const id = (i: number) => `e_${String(i).padStart(26, "0")}`;
  // The index's rows, the latest written first (`last_rec_from DESC, entity_id`).
  const rows = keys
    .map((k, i) => ({
      entity_id: id(i),
      origin_seq: i + 1,
      key_values: JSON.stringify({ f1: k }),
      last_rec_from: i + 1,
    }))
    .reverse();
  const reads = { n: 0 };
  const tx = {
    query: async (sql: string, params: readonly unknown[] = []) => {
      reads.n++;
      if (sql.includes("FROM entity_keys") && sql.includes("ORDER BY last_rec_from DESC")) {
        const [, limit, at, entity] = params as [string, number, number?, string?];
        const after =
          at === undefined
            ? rows
            : rows.filter(
                (r) =>
                  r.last_rec_from < at || (r.last_rec_from === at && r.entity_id > (entity ?? "")),
              );
        return { rows: after.slice(0, limit) };
      }
      if (sql.includes("unnest"))
        return {
          rows: (params[0] as number[]).map((seq) => ({ seq, path: "fields/f1/0" })),
        };
      if (sql.includes("SELECT DISTINCT entity_id"))
        return { rows: (params[0] as string[]).map((x) => ({ id: x })) };
      throw new Error(`not stubbed: ${sql}`);
    },
  } as unknown as ReadTx;
  return { tx, reads };
}

const fresh = { f1: "q4 推广" } as Record<FieldId, string>;
const others = (n: number) => Array.from({ length: n }, (_, i) => `#${String(i).padStart(6, "0")}`);

describe("similarKeys: the scope and the cache", () => {
  it("the 5,000th most recently written is compared; one written after it puts it beyond", async () => {
    expect(SIMILAR_SCOPE).toBe(5000);
    const at = stubStore(["Q4推广", ...others(SIMILAR_SCOPE - 1)]);
    expect(await similarKeys(at.tx, TABLE, fresh, [], createKeyCache())).toEqual([
      { key: "Q4推广", match: "fold" },
    ]);
    const beyond = stubStore(["Q4推广", ...others(SIMILAR_SCOPE)]);
    expect(await similarKeys(beyond.tx, TABLE, fresh, [], createKeyCache())).toEqual([]);
  });

  it("this request's entities come first and push the oldest stored one out", async () => {
    const st = stubStore(["Q4推广", ...others(SIMILAR_SCOPE - 1)]);
    const here = [
      {
        entity: "e_x" as EntityId,
        key: { f1: "#here" } as Record<FieldId, string>,
        revoked: false,
      },
    ];
    expect(await similarKeys(st.tx, TABLE, fresh, here, createKeyCache())).toEqual([]);
  });

  it("the store is read once a request: a second comparison reads nothing", async () => {
    const st = stubStore(["Q4推广", "办公用品"]);
    const cache = createKeyCache();
    await similarKeys(st.tx, TABLE, fresh, [], cache);
    const first = st.reads.n;
    expect(await similarKeys(st.tx, TABLE, { f1: "办公 用品" } as never, [], cache)).toEqual([
      { key: "办公用品", match: "fold" },
    ]);
    expect(st.reads.n).toBe(first);
  });
});
