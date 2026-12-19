// Unit tests for display-only RFC 6902 JSON Patch generation and >50-op whole-Spec fallback:
// - Verifies generated patches emit `test` ops on `/blocks/<idx>/id` before indexed block changes.
// - Verifies generated patches pass `applyPatch` + `validateSpec` from `@fluxvita/saveslot-artifact`.
// - Verifies `> 50` operations cleanly fall back to a display-only whole Spec leaving `queries` and `params` untouched.

import { applyPatch, type Block, PATCH_MAX, validateSpec } from "@fluxvita/saveslot-artifact";
import {
  buildDisplayPatch,
  buildLayoutUpdate,
  draftFromSpec,
  extractEditableSpec,
  LAYOUT_PATCH_MAX,
} from "@fluxvita/saveslot-ui/layout-patch";
import { describe, expect, it } from "vitest";
import { ARTIFACTS } from "./mock/fixtures.ts";

describe("buildDisplayPatch & buildLayoutUpdate", () => {
  const spending = ARTIFACTS[0];
  if (spending === undefined) throw new Error("missing spending fixture");
  const specObj = spending.spec as {
    spec_version: 1;
    title: string;
    description?: string;
    params?: Record<string, unknown>;
    queries: Record<string, unknown>;
    blocks: Block[];
  };

  it("matches PATCH_MAX from @fluxvita/saveslot-artifact", () => {
    expect(LAYOUT_PATCH_MAX).toBe(PATCH_MAX);
  });

  it("emits no operations when nothing changed", () => {
    const original = extractEditableSpec(spending.spec);
    const draft = draftFromSpec(original);
    expect(buildDisplayPatch(original, draft)).toEqual([]);
    expect(buildLayoutUpdate(spending.spec, original, draft)).toEqual({ kind: "none" });
  });

  it("emits `test` ops before every indexed block move and property edit, and never touches queries or params", () => {
    const original = extractEditableSpec(spending.spec);
    const initial = draftFromSpec(original);
    const reordered = [...initial.blocks];
    const [first] = reordered.splice(0, 1);
    if (first === undefined) throw new Error("empty blocks");
    reordered.splice(2, 0, first);

    const editedBlocks = reordered.map((b) => {
      if (b.id === "daily_trend") {
        return { ...b, width: "half" as const, title: "Spending by day", note: "Updated note" };
      }
      if (b.id === "summary_note") {
        return { ...b, hidden: true };
      }
      return b;
    });

    const draft = {
      title: "Monthly spending overview",
      description: "",
      blocks: editedBlocks,
    };
    const ops = buildDisplayPatch(original, draft);

    expect(ops.length).toBeGreaterThan(0);
    expect(ops.length).toBeLessThanOrEqual(PATCH_MAX);

    for (const op of ops) {
      expect(op.path.startsWith("/queries")).toBe(false);
      expect(op.path.startsWith("/params")).toBe(false);
      expect(op.from?.startsWith("/queries") ?? false).toBe(false);
      expect(op.from?.startsWith("/params") ?? false).toBe(false);
    }

    // Every `move` must be immediately preceded by a `test` on `<from>/id`.
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (op?.op === "move") {
        const prev = ops[i - 1];
        expect(prev?.op).toBe("test");
        expect(prev?.path).toBe(`${op.from}/id`);
      }
    }

    // Every block property edit must be preceded by a `test` on `/blocks/<idx>/id`.
    const testedBlocks = new Set<string>();
    for (const op of ops) {
      const testMatch = /^\/blocks\/(\d+)\/id$/.exec(op.path);
      if (op.op === "test" && testMatch?.[1] !== undefined) {
        testedBlocks.add(testMatch[1]);
        continue;
      }
      const propMatch = /^\/blocks\/(\d+)\/(width|title|note|hidden)$/.exec(op.path);
      if (propMatch?.[1] !== undefined) {
        expect(testedBlocks.has(propMatch[1])).toBe(true);
      }
    }

    const applied = applyPatch(specObj, ops);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const validated = validateSpec(applied.value);
    expect(validated.ok, JSON.stringify(validated.ok ? [] : validated.details)).toBe(true);

    const next = applied.value as typeof specObj;
    expect(next.title).toBe("Monthly spending overview");
    expect(next.description).toBeUndefined();
    expect(next.queries).toEqual(specObj.queries);
    expect(next.params).toEqual(specObj.params);
    expect(next.blocks[2]?.id).toBe("kpis");
    expect(next.blocks.find((b) => b.id === "daily_trend")).toMatchObject({
      width: "half",
      title: "Spending by day",
      note: "Updated note",
    });
    expect(next.blocks.find((b) => b.id === "summary_note")?.hidden).toBe(true);

    // Confirm the `test` guard actually catches a mismatched block index.
    const swappedSpec = structuredClone(specObj);
    const b0 = swappedSpec.blocks[0];
    const b1 = swappedSpec.blocks[1];
    if (b0 !== undefined && b1 !== undefined) {
      swappedSpec.blocks[0] = b1;
      swappedSpec.blocks[1] = b0;
      const failed = applyPatch(swappedSpec, ops);
      expect(failed.ok).toBe(false);
    }
  });

  it("falls back to whole Spec (display part only) when a large layout edit exceeds 50 patch ops", () => {
    const manyBlocks = Array.from({ length: 18 }, (_, i) => ({
      id: `sec_${i}`,
      type: "section" as const,
      title: `Section ${i}`,
    }));
    const largeSpec: Record<string, unknown> = {
      spec_version: 1,
      title: "Large dashboard",
      description: "Initial description",
      params: {
        period: { kind: "date_range", label: "Period", default: "this_month" },
      },
      queries: {
        q1: { sql: "SELECT 1 AS n" },
      },
      blocks: [
        { id: "kpi_one", type: "stats", query: "q1", items: [{ label: "Count", column: "n" }] },
        ...manyBlocks,
      ],
    };

    const original = extractEditableSpec(largeSpec);
    const initial = draftFromSpec(original);
    // Reverse block order and edit width, title, note, and hidden on every block -> well over 50 ops.
    const reversedEdited = [...initial.blocks].reverse().map((b, i) => ({
      ...b,
      width: "half" as const,
      title: `Updated ${i}`,
      note: `Note ${i}`,
      hidden: i % 2 === 0,
    }));

    const draft = {
      title: "Reorganized large dashboard",
      description: "",
      blocks: reversedEdited,
    };

    const rawPatch = buildDisplayPatch(original, draft);
    expect(rawPatch.length).toBeGreaterThan(PATCH_MAX);

    const payload = buildLayoutUpdate(largeSpec, original, draft);
    expect(payload.kind).toBe("spec");
    if (payload.kind !== "spec") return;

    expect(payload.patchCount).toBe(rawPatch.length);
    expect(payload.spec["title"]).toBe("Reorganized large dashboard");
    expect(payload.spec["description"]).toBeUndefined();
    expect(payload.spec["queries"]).toEqual(largeSpec["queries"]);
    expect(payload.spec["params"]).toEqual(largeSpec["params"]);

    const validated = validateSpec(payload.spec);
    expect(validated.ok, JSON.stringify(validated.ok ? [] : validated.details)).toBe(true);

    const outBlocks = payload.spec["blocks"] as Array<Record<string, unknown>>;
    expect(outBlocks).toHaveLength(19);
    expect(outBlocks[0]?.["id"]).toBe("sec_17");
    expect(outBlocks[18]?.["id"]).toBe("kpi_one");
    expect(outBlocks[18]?.["query"]).toBe("q1");
  });
});
