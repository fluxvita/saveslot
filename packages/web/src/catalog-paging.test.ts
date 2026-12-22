import { describe, expect, it } from "vitest";
import type { BrowsingCatalogSlot } from "./browsing-contract.ts";
import { fetchFullSlot, mergeCatalogSlots } from "./catalog-paging.ts";
import { WebClient } from "./client.ts";

/** A table's ID as the contract types it (`t` and a number). */
type TableId = BrowsingCatalogSlot["tables"][number]["table_id"];

function makeSlot(
  slotId: `sl_${string}`,
  slot: string,
  tableIds: readonly TableId[],
  counts?: { rows: number; pending: number },
): BrowsingCatalogSlot {
  return {
    slot,
    slot_id: slotId,
    sv: 1,
    timezone: "UTC",
    ...(counts !== undefined ? { counts } : {}),
    tables: tableIds.map((id) => ({
      table: `${slot}.${id}`,
      table_id: id,
      kind: "base" as const,
      description: "",
    })),
  };
}

describe("catalog paging helpers", () => {
  it("merges straddling slots by slot_id and deduplicates tables without duplicating cards", () => {
    const page1 = [
      makeSlot("sl_0001", "ledger", ["t1", "t2"], { rows: 100, pending: 2 }),
      makeSlot("sl_0002", "health", ["t3"]),
    ];
    const page2 = [
      makeSlot("sl_0002", "health", ["t3", "t4", "t5"], { rows: 40, pending: 0 }),
      makeSlot("sl_0003", "reading", ["t6"]),
    ];

    const merged = mergeCatalogSlots(page1, page2);
    expect(merged.map((s) => s.slot_id)).toEqual(["sl_0001", "sl_0002", "sl_0003"]);
    expect(merged[1]?.tables.map((t) => t.table_id)).toEqual(["t3", "t4", "t5"]);
    expect(merged[1]?.counts).toEqual({ rows: 40, pending: 0 });
  });

  it("fetchFullSlot walks cursor pages until next_cursor ends and merges >50 tables", async () => {
    const urls: string[] = [];
    const client = new WebClient({
      fetch: async (input) => {
        const raw = String(input);
        urls.push(raw);
        const url = new URL(raw, "http://localhost");
        const cursor = url.searchParams.get("cursor");
        const body =
          cursor === null
            ? {
                level: "list",
                next_cursor: "cur_2",
                total: 2,
                slots: [
                  makeSlot(
                    "sl_big",
                    "big",
                    Array.from({ length: 50 }, (_, i): TableId => `t${i + 1}`),
                    { rows: 500, pending: 1 },
                  ),
                ],
                caller: { actor: "u_1", kind: "user", scopes: ["saveslot.read"], slots: "all" },
              }
            : {
                level: "list",
                total: 2,
                slots: [makeSlot("sl_big", "big", ["t51", "t52"])],
                caller: { actor: "u_1", kind: "user", scopes: ["saveslot.read"], slots: "all" },
              };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const full = await fetchFullSlot(client, "sl_big");
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("limit=200");
    expect(urls[0]).toContain("counts=true");
    expect(urls[0]).toContain("include_profiles=true");
    expect(urls[1]).toContain("cursor=cur_2");
    expect(full?.tables).toHaveLength(52);
    expect(full?.counts).toEqual({ rows: 500, pending: 1 });
  });

  it("fetchFullSlot returns undefined on 404 and propagates 403 insufficient_scope", async () => {
    const client404 = new WebClient({
      fetch: async () =>
        new Response(JSON.stringify({ error: { code: "not_found", message: "not_found" } }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
    });
    expect(await fetchFullSlot(client404, "sl_missing")).toBeUndefined();

    const client403 = new WebClient({
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: { code: "insufficient_scope", message: "insufficient_scope" },
          }),
          { status: 403, headers: { "content-type": "application/json" } },
        ),
    });
    const err = await fetchFullSlot(client403, "sl_denied").catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 403, code: "insufficient_scope" });
  });
});
