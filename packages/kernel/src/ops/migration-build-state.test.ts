// The pure judgements on a migration's build state (08-schema-migration «按转换的语义重来，不按程序版本»,
// «重试的上限计的是没有进展的次数»).

import { describe, expect, it } from "vitest";
import { buildVersionVerdict, MARK_COUNT_AFTER_MS, markVerdict } from "./migration-build-state.ts";

describe("buildVersionVerdict", () => {
  const mine = { semantics: 2, tzdb: "2026a" };
  it("the same semantics and time zone database: carried on", () => {
    expect(buildVersionVerdict({ semantics: 2, tzdb: "2026a" }, mine)).toBe("same");
  });
  it("either older, neither newer: thrown away and built again", () => {
    expect(buildVersionVerdict({ semantics: 1, tzdb: "2026a" }, mine)).toBe("older");
    expect(buildVersionVerdict({ semantics: 2, tzdb: "2025c" }, mine)).toBe("older");
  });
  it("either newer: left for a newer process, even with the other older", () => {
    expect(buildVersionVerdict({ semantics: 3, tzdb: "2026a" }, mine)).toBe("newer");
    expect(buildVersionVerdict({ semantics: 1, tzdb: "2026b" }, mine)).toBe("newer");
  });
});

describe("markVerdict", () => {
  const me = { process: "p1", connection: 2 };
  const at = "2026-12-04T10:00:00.000Z";
  const later = (ms: number) => new Date(Date.parse(at) + ms).toISOString();

  it("no mark: nothing to do", () => {
    expect(markVerdict(undefined, me, at)).toBe("none");
  });
  it("its own, under its current connection: counted, or given back as the store's own error ended it", () => {
    const m = { ...me, at };
    expect(markVerdict(m, me, at, "counted")).toBe("count");
    expect(markVerdict(m, me, at)).toBe("count");
    expect(markVerdict(m, me, at, "given_back")).toBe("withdraw");
  });
  it("under another connection, even its own earlier one: noted, waited on, counted after the delay", () => {
    for (const m of [
      { process: "p2", connection: 1, at },
      { process: "p1", connection: 1, at },
      { process: "p1", at },
    ]) {
      expect(markVerdict(m, me, at)).toBe("note");
      const seen = { ...m, seen: at };
      expect(markVerdict(seen, me, later(MARK_COUNT_AFTER_MS - 1))).toBe("wait");
      expect(markVerdict(seen, me, later(MARK_COUNT_AFTER_MS))).toBe("count");
    }
  });
  it("local mode, no connection: its own process's mark is its own", () => {
    expect(markVerdict({ process: "p1", at }, { process: "p1" }, at, "given_back")).toBe(
      "withdraw",
    );
  });
});
