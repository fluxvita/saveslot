// Unit tests for display-only RFC 6902 JSON Patch generation:
// verifies the generated patch passes `applyPatch` + `validateSpec` from `@fluxvita/saveslot-artifact`
// and never emits operations touching `/queries` or `/params`.

import { applyPatch, type Block, validateSpec } from "@fluxvita/saveslot-artifact";
import { describe, expect, it } from "vitest";
import { buildDisplayPatch, draftFromSpec } from "./layout-patch.ts";
import { ARTIFACTS } from "./mock/fixtures.ts";

describe("buildDisplayPatch", () => {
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

  it("emits no operations when nothing changed", () => {
    const draft = draftFromSpec(specObj);
    expect(buildDisplayPatch(specObj, draft)).toEqual([]);
  });

  it("applies title, description, reorder, width, hide, and note changes cleanly and never touches queries or params", () => {
    const initial = draftFromSpec(specObj);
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

    const ops = buildDisplayPatch(specObj, {
      title: "Monthly spending overview",
      description: "",
      blocks: editedBlocks,
    });

    expect(ops.length).toBeGreaterThan(0);
    for (const op of ops) {
      expect(op.path.startsWith("/queries")).toBe(false);
      expect(op.path.startsWith("/params")).toBe(false);
      expect(op.from?.startsWith("/queries") ?? false).toBe(false);
      expect(op.from?.startsWith("/params") ?? false).toBe(false);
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
  });
});
