import type { ArtifactSummary, SlotId } from "@fluxvita/saveslot-contract";
import { describe, expect, it } from "vitest";
import type { BrowsingCatalogSlot, BrowsingCatalogTable } from "./browsing-contract.ts";
import { WebClient } from "./client.ts";
import {
  mergeArtifactSummaries,
  runSlotArtifactsLoad,
  runSlotDetailLoad,
  runTableDetailLoad,
} from "./detail-loaders.ts";
import { RequestGate } from "./request-gate.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeArtifact(id: string, title: string, slot: SlotId): ArtifactSummary {
  return {
    id,
    title,
    slot,
    health: "ok",
    rev: 1,
    rev_token: "1.0",
    updated_at: "2026-12-14T08:00:00Z",
    updated_by: { kind: "user", id: "u_1", name: "alex" },
  };
}

function makeSlot(slotId: SlotId, slot: string, tableId: `t${number}`): BrowsingCatalogSlot {
  return {
    slot,
    slot_id: slotId,
    sv: 1,
    timezone: "UTC",
    tables: [{ table: `${slot}.items`, table_id: tableId, kind: "base", description: "" }],
  };
}

function makeTable(slot: string, tableId: `t${number}`): BrowsingCatalogTable {
  return {
    table: `${slot}.items`,
    table_id: tableId,
    slot,
    sv: 1,
    timezone: "UTC",
    kind: "base",
    description: `${slot} items`,
    fields: [],
  };
}

describe("detail page loaders: route-switch race protection, 403/404 handling, and Artifact paging", () => {
  it("drops slow slot A and artifact A responses when switching to slot B before A finishes", async () => {
    const slotADeferred = deferred<Response>();
    const artifactsADeferred = deferred<Response>();
    const signals = new Map<string, AbortSignal | undefined>();

    const client = new WebClient({
      fetch: async (input, init) => {
        const raw = String(input);
        signals.set(raw, init?.signal ?? undefined);
        if (raw.includes("/web/slots/sl_A")) {
          // Intentionally resolve even after abort to verify both abort and stale-scope dropping.
          return slotADeferred.promise;
        }
        if (raw.includes("/web/slots/sl_B")) {
          return jsonResponse({
            level: "list",
            total: 1,
            slots: [makeSlot("sl_B", "slot_b", "t2")],
            caller: { actor: "u_1", kind: "user", scopes: ["saveslot.read"], slots: "all" },
          });
        }
        if (raw.includes("/web/artifacts?slot=sl_A")) {
          return artifactsADeferred.promise;
        }
        if (raw.includes("/web/artifacts?slot=sl_B")) {
          return jsonResponse({
            artifacts: [makeArtifact("ar_B1", "Slot B Overview", "sl_B")],
            total: 1,
          });
        }
        return jsonResponse({ error: { code: "not_found", message: "not_found" } }, 404);
      },
    });

    const slotGate = new RequestGate();
    const artifactsGate = new RequestGate();
    const view = {
      slot: null as BrowsingCatalogSlot | null,
      artifacts: [] as ArtifactSummary[],
      loading: false,
    };

    // Start loading slot A + its artifacts (both held back).
    const loadA = runSlotDetailLoad(slotGate, client, "sl_A", {
      onStart: () => {
        view.loading = true;
      },
      onSuccess: (s) => {
        view.slot = s;
      },
      onNotFound: () => {
        view.slot = null;
      },
      onUnauthorized: () => {},
      onError: () => {},
      onFinally: () => {
        view.loading = false;
      },
    });
    const loadArtA = runSlotArtifactsLoad(
      artifactsGate,
      client,
      "sl_A",
      {},
      {
        onStart: () => {},
        onSuccess: ({ artifacts }) => {
          view.artifacts = [...artifacts];
        },
        onEmpty: () => {
          view.artifacts = [];
        },
        onUnauthorized: () => {},
        onError: () => {},
        onFinally: () => {},
      },
    );

    // Switch to slot B before slot A answers.
    slotGate.setScope("sl_B");
    artifactsGate.setScope("sl_B");
    await runSlotDetailLoad(slotGate, client, "sl_B", {
      onStart: () => {
        view.loading = true;
      },
      onSuccess: (s) => {
        view.slot = s;
      },
      onNotFound: () => {
        view.slot = null;
      },
      onUnauthorized: () => {},
      onError: () => {},
      onFinally: () => {
        view.loading = false;
      },
    });
    await runSlotArtifactsLoad(
      artifactsGate,
      client,
      "sl_B",
      {},
      {
        onStart: () => {},
        onSuccess: ({ artifacts }) => {
          view.artifacts = [...artifacts];
        },
        onEmpty: () => {
          view.artifacts = [];
        },
        onUnauthorized: () => {},
        onError: () => {},
        onFinally: () => {},
      },
    );

    expect(view.slot?.slot_id).toBe("sl_B");
    expect(view.artifacts.map((a) => a.id)).toEqual(["ar_B1"]);
    expect(view.loading).toBe(false);

    // Signals for slot A must already be aborted.
    const slotASignal = [...signals.entries()].find(([u]) => u.includes("/web/slots/sl_A"))?.[1];
    const artASignal = [...signals.entries()].find(([u]) => u.includes("slot=sl_A"))?.[1];
    expect(slotASignal?.aborted).toBe(true);
    expect(artASignal?.aborted).toBe(true);

    // Release slow slot A answers AFTER slot B is on screen — must not overwrite slot B.
    slotADeferred.resolve(
      jsonResponse({
        level: "list",
        total: 1,
        slots: [makeSlot("sl_A", "slot_a", "t1")],
        caller: { actor: "u_1", kind: "user", scopes: ["saveslot.read"], slots: "all" },
      }),
    );
    artifactsADeferred.resolve(
      jsonResponse({
        artifacts: [makeArtifact("ar_A1", "Slot A Stale", "sl_A")],
        total: 1,
      }),
    );
    await Promise.all([loadA, loadArtA]);

    expect(view.slot?.slot_id).toBe("sl_B");
    expect(view.artifacts.map((a) => a.id)).toEqual(["ar_B1"]);
  });

  it("drops a slow second-step getTable response for table A when switching to table B", async () => {
    const tableAGetStarted = deferred<void>();
    const tableAGetDeferred = deferred<Response>();
    let tableASignal: AbortSignal | undefined;

    const client = new WebClient({
      fetch: async (input, init) => {
        const raw = String(input);
        if (raw.startsWith("/web/slots/sl_1?")) {
          return jsonResponse({
            level: "list",
            total: 1,
            slots: [
              {
                slot: "ledger",
                slot_id: "sl_1",
                sv: 1,
                timezone: "UTC",
                tables: [
                  { table: "ledger.alpha", table_id: "t1", kind: "base", description: "" },
                  { table: "ledger.beta", table_id: "t2", kind: "base", description: "" },
                ],
              },
            ],
            caller: { actor: "u_1", kind: "user", scopes: ["saveslot.read"], slots: "all" },
          });
        }
        if (raw.includes("/tables/ledger.alpha")) {
          tableASignal = init?.signal ?? undefined;
          tableAGetStarted.resolve();
          return tableAGetDeferred.promise;
        }
        if (raw.includes("/tables/ledger.beta")) {
          return jsonResponse({
            level: "table",
            tables: [{ ...makeTable("ledger", "t2"), table: "ledger.beta" }],
          });
        }
        return jsonResponse({ error: { code: "not_found", message: "not_found" } }, 404);
      },
    });

    const gate = new RequestGate();
    const view = { table: null as BrowsingCatalogTable | null };

    // Start table A and wait until step 2 (`getTable`) is actively in flight.
    const loadA = runTableDetailLoad(gate, client, "sl_1", "t1", {
      onStart: () => {},
      onSuccess: ({ table }) => {
        view.table = table;
      },
      onNotFound: () => {
        view.table = null;
      },
      onUnauthorized: () => {},
      onError: () => {},
      onFinally: () => {},
    });
    await tableAGetStarted.promise;

    // Switch to table B and complete both steps while table A's getTable is still pending.
    gate.setScope("sl_1/t2");
    await runTableDetailLoad(gate, client, "sl_1", "t2", {
      onStart: () => {},
      onSuccess: ({ table }) => {
        view.table = table;
      },
      onNotFound: () => {
        view.table = null;
      },
      onUnauthorized: () => {},
      onError: () => {},
      onFinally: () => {},
    });
    expect(view.table?.table_id).toBe("t2");
    expect(tableASignal?.aborted).toBe(true);

    // Late answer from table A arrives — must not overwrite table B.
    tableAGetDeferred.resolve(
      jsonResponse({
        level: "table",
        tables: [{ ...makeTable("ledger", "t1"), table: "ledger.alpha" }],
      }),
    );
    await loadA;
    expect(view.table?.table_id).toBe("t2");
  });

  it("treats only 404 as Not found and surfaces 403 insufficient_scope as an error on slot and table pages", async () => {
    const clientFor = (status: number, code: string) =>
      new WebClient({
        fetch: async () => jsonResponse({ error: { code, message: code } }, status),
      });

    // Slot 404 -> NotFound
    let slotNotFound = false;
    let slotErr: string | null = null;
    await runSlotDetailLoad(new RequestGate(), clientFor(404, "not_found"), "sl_missing", {
      onStart: () => {},
      onSuccess: () => {},
      onNotFound: () => {
        slotNotFound = true;
      },
      onUnauthorized: () => {},
      onError: (msg) => {
        slotErr = msg;
      },
      onFinally: () => {},
    });
    expect(slotNotFound).toBe(true);
    expect(slotErr).toBeNull();

    // Slot 403 -> Error banner (NOT NotFound)
    slotNotFound = false;
    slotErr = null;
    await runSlotDetailLoad(new RequestGate(), clientFor(403, "insufficient_scope"), "sl_scope", {
      onStart: () => {},
      onSuccess: () => {},
      onNotFound: () => {
        slotNotFound = true;
      },
      onUnauthorized: () => {},
      onError: (msg) => {
        slotErr = msg;
      },
      onFinally: () => {},
    });
    expect(slotNotFound).toBe(false);
    expect(slotErr).toContain("insufficient_scope");

    // Table 403 -> Error banner (NOT NotFound)
    let tableNotFound = false;
    let tableErr: string | null = null;
    await runTableDetailLoad(
      new RequestGate(),
      clientFor(403, "insufficient_scope"),
      "sl_scope",
      "t_1",
      {
        onStart: () => {},
        onSuccess: () => {},
        onNotFound: () => {
          tableNotFound = true;
        },
        onUnauthorized: () => {},
        onError: (msg) => {
          tableErr = msg;
        },
        onFinally: () => {},
      },
    );
    expect(tableNotFound).toBe(false);
    expect(tableErr).toContain("insufficient_scope");

    // Table 404 -> NotFound
    tableNotFound = false;
    tableErr = null;
    await runTableDetailLoad(new RequestGate(), clientFor(404, "not_found"), "sl_missing", "t_1", {
      onStart: () => {},
      onSuccess: () => {},
      onNotFound: () => {
        tableNotFound = true;
      },
      onUnauthorized: () => {},
      onError: (msg) => {
        tableErr = msg;
      },
      onFinally: () => {},
    });
    expect(tableNotFound).toBe(true);
    expect(tableErr).toBeNull();
  });

  it("paginates slot Artifacts via next_cursor and deduplicates merged pages", async () => {
    const urls: string[] = [];
    const client = new WebClient({
      fetch: async (input) => {
        const raw = String(input);
        urls.push(raw);
        if (!raw.includes("cursor=cur_2")) {
          return jsonResponse({
            artifacts: [
              makeArtifact("ar_1", "First", "sl_1"),
              makeArtifact("ar_2", "Second", "sl_1"),
            ],
            total: 3,
            next_cursor: "cur_2",
          });
        }
        return jsonResponse({
          artifacts: [
            makeArtifact("ar_2", "Second", "sl_1"),
            makeArtifact("ar_3", "Third", "sl_1"),
          ],
          total: 3,
        });
      },
    });

    const gate = new RequestGate();
    let list: ArtifactSummary[] = [];
    let nextCursor: string | undefined;
    let total = 0;

    await runSlotArtifactsLoad(
      gate,
      client,
      "sl_1",
      {},
      {
        onStart: () => {},
        onSuccess: (res) => {
          list = [...res.artifacts];
          nextCursor = res.nextCursor;
          total = res.total;
        },
        onEmpty: () => {},
        onUnauthorized: () => {},
        onError: () => {},
        onFinally: () => {},
      },
    );
    expect(list.map((a) => a.id)).toEqual(["ar_1", "ar_2"]);
    expect(nextCursor).toBe("cur_2");
    expect(total).toBe(3);

    await runSlotArtifactsLoad(
      gate,
      client,
      "sl_1",
      { cursor: nextCursor },
      {
        onStart: () => {},
        onSuccess: (res) => {
          list = res.append ? mergeArtifactSummaries(list, res.artifacts) : [...res.artifacts];
          nextCursor = res.nextCursor;
          total = res.total;
        },
        onEmpty: () => {},
        onUnauthorized: () => {},
        onError: () => {},
        onFinally: () => {},
      },
    );
    expect(urls).toEqual(["/web/artifacts?slot=sl_1", "/web/artifacts?slot=sl_1&cursor=cur_2"]);
    expect(list.map((a) => a.id)).toEqual(["ar_1", "ar_2", "ar_3"]);
    expect(nextCursor).toBeUndefined();
    expect(total).toBe(3);
  });
});
