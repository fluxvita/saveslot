// Unit tests for ID-only route parsing/building and display label resolution (#639).

import { describe, expect, it } from "vitest";
import { pickDisplayName, shortTableName } from "./labels.ts";
import {
  artifactPath,
  artifactsPath,
  connectionsPath,
  isDeepViewerPath,
  parseRoute,
  pendingItemPath,
  pendingListPath,
  readsPath,
  routeSection,
  rowPath,
  slotPath,
  slotsPath,
  tablePath,
} from "./routes.ts";

describe("parseRoute (ID-only addresses)", () => {
  it("resolves top-level index paths", () => {
    expect(parseRoute("/")).toEqual({ kind: "artifacts" });
    expect(parseRoute("/slots")).toEqual({ kind: "slots" });
    expect(parseRoute("/slots/")).toEqual({ kind: "slots" });
    expect(parseRoute("/pending")).toEqual({ kind: "pending_list" });
    expect(parseRoute("/artifacts")).toEqual({ kind: "artifacts" });
    expect(parseRoute("/reads")).toEqual({ kind: "reads" });
    expect(parseRoute("/connections")).toEqual({ kind: "connections" });
  });

  it("resolves permanent ID-based detail paths", () => {
    expect(parseRoute("/slots/sl_333")).toEqual({ kind: "slot", slotId: "sl_333" });
    expect(parseRoute("/slots/sl_333/tables/t_aaa")).toEqual({
      kind: "table",
      slotId: "sl_333",
      tableId: "t_aaa",
    });
    expect(parseRoute("/slots/sl_333/tables/t_aaa/rows/r_123")).toEqual({
      kind: "row",
      slotId: "sl_333",
      tableId: "t_aaa",
      rowId: "r_123",
    });
    expect(parseRoute("/slots/sl_333/tables/t_aaa/rows/e_999/")).toEqual({
      kind: "row",
      slotId: "sl_333",
      tableId: "t_aaa",
      rowId: "e_999",
    });
    expect(parseRoute("/pending/pi_001")).toEqual({ kind: "pending_item", itemId: "pi_001" });
    expect(parseRoute("/artifacts/ar_AAA")).toEqual({ kind: "artifact", id: "ar_AAA" });
  });

  it("maps unrecognized, extra-segment, and malformed paths to unified not_found", () => {
    for (const bad of [
      "/unknown",
      "/templates",
      "/onboarding",
      "/settings/export",
      "/slots/sl_1/extra",
      "/slots/sl_1/tables",
      "/slots/sl_1/tables/t_1/rows",
      "/slots/sl_1/tables/t_1/rows/r_1/extra",
      "/pending/pi_1/extra",
      "/artifacts/ar_1/extra",
      "/slots/%E0%A4%A",
      "/slots/sl_1%2Fevil",
    ]) {
      expect(parseRoute(bad), bad).toEqual({ kind: "not_found" });
    }
  });

  it("builds round-trippable ID-only URLs", () => {
    expect(parseRoute(slotsPath())).toEqual({ kind: "slots" });
    expect(parseRoute(slotPath("sl_abc"))).toEqual({ kind: "slot", slotId: "sl_abc" });
    expect(parseRoute(tablePath("sl_abc", "t_xyz"))).toEqual({
      kind: "table",
      slotId: "sl_abc",
      tableId: "t_xyz",
    });
    expect(parseRoute(rowPath("sl_abc", "t_xyz", "r_42"))).toEqual({
      kind: "row",
      slotId: "sl_abc",
      tableId: "t_xyz",
      rowId: "r_42",
    });
    expect(parseRoute(pendingListPath())).toEqual({ kind: "pending_list" });
    expect(parseRoute(pendingItemPath("pi_9"))).toEqual({ kind: "pending_item", itemId: "pi_9" });
    expect(parseRoute(artifactsPath())).toEqual({ kind: "artifacts" });
    expect(parseRoute(artifactPath("ar_9"))).toEqual({ kind: "artifact", id: "ar_9" });
    expect(parseRoute(readsPath())).toEqual({ kind: "reads" });
    expect(parseRoute(connectionsPath())).toEqual({ kind: "connections" });
  });

  it("maps routes to active navigation sections and deep-open paths", () => {
    expect(routeSection(parseRoute("/slots/sl_1/tables/t_1"))).toBe("slots");
    expect(routeSection(parseRoute("/pending/pi_1"))).toBe("pending");
    expect(routeSection(parseRoute("/artifacts/ar_1"))).toBe("artifacts");
    expect(parseRoute("/shared")).toEqual({ kind: "shared_list" });
    expect(parseRoute("/shared/sh_1")).toEqual({ kind: "shared_open", share: "sh_1" });
    expect(parseRoute("/shared/open")).toEqual({ kind: "shared_open" });
    expect(routeSection(parseRoute("/shared/sh_1"))).toBe("artifacts");
    expect(routeSection(parseRoute("/reads"))).toBe("reads");
    expect(routeSection(parseRoute("/connections"))).toBe("connections");
    expect(routeSection(parseRoute("/nope"))).toBeUndefined();

    expect(isDeepViewerPath("/slots/sl_1")).toBe(true);
    expect(isDeepViewerPath("/slots/sl_1/tables/t_1")).toBe(true);
    expect(isDeepViewerPath("/pending/pi_1")).toBe(true);
    expect(isDeepViewerPath("/artifacts/ar_1")).toBe(true);
    expect(isDeepViewerPath("/")).toBe(false);
    expect(isDeepViewerPath("/unknown")).toBe(false);
  });
});

describe("display labels", () => {
  it("selects localized labels via pickLabel without crossing languages", () => {
    const label = { en: "Expenses", "zh-CN": "日常支出" };
    expect(pickDisplayName(label, "expenses", "en")).toBe("Expenses");
    expect(pickDisplayName(label, "expenses", "zh-CN")).toBe("日常支出");
    expect(pickDisplayName({ en: "Only English" }, "expenses", "zh-CN")).toBe("expenses");
    expect(pickDisplayName({ "zh-CN": "日常支出" }, "expenses", "en")).toBe("expenses");
    expect(pickDisplayName(undefined, "expenses", "en")).toBe("expenses");
  });

  it("strips the slot qualifier prefix from qualified table names", () => {
    expect(shortTableName("ledger.expenses", "ledger")).toBe("expenses");
    expect(shortTableName("health.workouts")).toBe("workouts");
    expect(shortTableName("expenses")).toBe("expenses");
  });
});
