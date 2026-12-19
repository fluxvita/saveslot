// Unit tests for display-only RFC 6902 JSON Patch generation:
// - Verifies generated patches emit `test` ops on `/blocks/<idx>/id` before indexed block changes.
// - Verifies generated patches pass `applyPatch` + `validateSpec` from `@fluxvita/saveslot-artifact`.
// - Verifies an edit of more than 50 operations is not sent at all: never the whole Spec instead.
// - Verifies members the editor does not know are kept: no object it read is written out.

import { applyPatch, type Block, PATCH_MAX, validateSpec } from "@fluxvita/saveslot-artifact";
import {
  buildDisplayPatch,
  buildLayoutUpdate,
  draftFromSpec,
  extractEditableSpec,
  LAYOUT_PATCH_MAX,
  saveBlockedBy,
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
    expect(buildLayoutUpdate(original, draft)).toEqual({ kind: "none" });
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

  it("sends nothing, never the whole Spec, when a large layout edit exceeds 50 patch ops", () => {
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
    const draft = { title: "Reorganized large dashboard", description: "", blocks: reversedEdited };

    const rawPatch = buildDisplayPatch(original, draft);
    expect(rawPatch.length).toBeGreaterThan(PATCH_MAX);
    expect(buildLayoutUpdate(original, draft)).toEqual({
      kind: "too_many",
      patchCount: rawPatch.length,
    });

    // The bound: 25 notes added are 50 operations (a `test` and an `add` each), still a patch;
    // the title changed as well makes 51, and nothing is sent.
    const sections: Record<string, unknown> = {
      spec_version: 1,
      title: "Sections",
      queries: {},
      blocks: Array.from({ length: 25 }, (_, i) => ({ id: `s_${i}`, type: "section" })),
    };
    const sOriginal = extractEditableSpec(sections);
    const noted = draftFromSpec(sOriginal);
    const fifty = { ...noted, blocks: noted.blocks.map((b) => ({ ...b, note: "n" })) };
    const fiftyUpdate = buildLayoutUpdate(sOriginal, fifty);
    expect(fiftyUpdate.kind === "patch" && fiftyUpdate.patch.length).toBe(PATCH_MAX);
    expect(buildLayoutUpdate(sOriginal, { ...fifty, title: "Renamed" })).toEqual({
      kind: "too_many",
      patchCount: PATCH_MAX + 1,
    });
  });

  it("keeps members it does not know: a block moved and resized is never written out whole", () => {
    // A Spec a newer version saved: a block and the Spec carry keys these components do not know.
    const future: Record<string, unknown> = {
      spec_version: 1,
      title: "Spending",
      future_top: { kept: true },
      queries: { q1: { sql: "SELECT 1 AS n" } },
      blocks: [
        { id: "intro", type: "section", title: "Intro" },
        {
          id: "kpis",
          type: "stats",
          query: "q1",
          items: [{ label: "Count", column: "n", future_item: 1 }],
          future_key: { nested: ["a", "b"] },
          width: "third",
        },
        { id: "outro", type: "section", title: "Outro" },
      ],
    };
    const original = extractEditableSpec(future);
    const initial = draftFromSpec(original);
    // Move "kpis" to the top and change its width; change "outro"'s note.
    const kpis = initial.blocks[1];
    const intro = initial.blocks[0];
    const outro = initial.blocks[2];
    if (kpis === undefined || intro === undefined || outro === undefined) throw new Error("blocks");
    const draft = {
      ...initial,
      blocks: [{ ...kpis, width: "half" as const }, intro, { ...outro, note: "Bye" }],
    };
    const ops = buildDisplayPatch(original, draft);

    // No operation writes or copies an object: values are the scalars of known members only,
    // and paths are a block's known member, the Spec's title or description, or a move.
    for (const op of ops) {
      expect(op.op).not.toBe("copy");
      if (op.op === "move") {
        expect(op.from).toMatch(/^\/blocks\/\d+$/);
        expect(op.path).toMatch(/^\/blocks\/\d+$/);
        continue;
      }
      if (op.op === "test") {
        expect(op.path).toMatch(/^\/blocks\/\d+\/id$/);
        continue;
      }
      expect(op.path).toMatch(/^(\/title|\/description|\/blocks\/\d+\/(width|title|note|hidden))$/);
      if ("value" in op) expect(typeof op.value).not.toBe("object");
    }

    const applied = applyPatch(future, ops);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const next = applied.value as Record<string, unknown> & { blocks: Record<string, unknown>[] };
    expect(next["future_top"]).toEqual({ kept: true });
    expect(next.blocks.map((b) => b["id"])).toEqual(["kpis", "intro", "outro"]);
    expect(next.blocks[0]).toEqual({
      id: "kpis",
      type: "stats",
      query: "q1",
      items: [{ label: "Count", column: "n", future_item: 1 }],
      future_key: { nested: ["a", "b"] },
      width: "half",
    });
    expect(next.blocks[2]).toEqual({ id: "outro", type: "section", title: "Outro", note: "Bye" });
  });

  it("leaves a member whose value it cannot read as it is, even when its field is edited", () => {
    // A newer version wrote the title as an object, a width it does not know, a number note.
    const future: Record<string, unknown> = {
      spec_version: 1,
      title: { en: "Spending", zh: "支出" },
      description: 7,
      queries: {},
      blocks: [
        { id: "a", type: "section", title: { en: "Intro" }, width: "quarter", note: 3 },
        { id: "b", type: "section", title: "Outro", hidden: "soon" },
      ],
    };
    const original = extractEditableSpec(future);
    expect(original.unreadable).toEqual(["title", "description"]);
    expect(original.blocks.map((b) => b.unreadable)).toEqual([
      ["width", "title", "note"],
      ["hidden"],
    ]);
    const initial = draftFromSpec(original);
    const [a, b] = initial.blocks;
    if (a === undefined || b === undefined) throw new Error("blocks");
    // Every unreadable field edited as if the control had let it through.
    const draft = {
      title: "Typed over",
      description: "Typed over",
      blocks: [
        { ...a, title: "Intro", width: "half" as const, note: "n" },
        { ...b, hidden: true, title: "Outro 2" },
      ],
    };
    const ops = buildDisplayPatch(original, draft);
    expect(ops).toEqual([
      { op: "test", path: "/blocks/1/id", value: "b" },
      { op: "replace", path: "/blocks/1/title", value: "Outro 2" },
    ]);
    const applied = applyPatch(future, ops);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const next = applied.value as Record<string, unknown> & { blocks: Record<string, unknown>[] };
    expect(next["title"]).toEqual({ en: "Spending", zh: "支出" });
    expect(next["description"]).toBe(7);
    expect(next.blocks[0]).toEqual(
      (future["blocks"] as Record<string, unknown>[])[0] as Record<string, unknown>,
    );
    expect(next.blocks[1]).toEqual({ id: "b", type: "section", title: "Outro 2", hidden: "soon" });
    // A title it cannot read is not a missing title: the save is not held back for it.
    expect(
      saveBlockedBy(original, draftFromSpec(original), buildLayoutUpdate(original, draft), {
        readOnly: false,
        saving: false,
      }),
    ).toBeUndefined();
  });

  it("says why the save is held back: read-only first, then saving, nothing changed, too many, no title", () => {
    const original = extractEditableSpec(spending.spec);
    const same = draftFromSpec(original);
    const edited = { ...same, description: "Changed" };
    const untitled = { ...edited, title: "  " };
    const none = buildLayoutUpdate(original, same);
    const patch = buildLayoutUpdate(original, edited);
    const tooMany = { kind: "too_many", patchCount: PATCH_MAX + 1 } as const;
    const go = { readOnly: false, saving: false };
    expect(saveBlockedBy(original, edited, patch, go)).toBeUndefined();
    expect(saveBlockedBy(original, edited, patch, { ...go, readOnly: true })).toBe("read_only");
    expect(saveBlockedBy(original, edited, tooMany, { readOnly: true, saving: true })).toBe(
      "read_only",
    );
    expect(saveBlockedBy(original, edited, patch, { ...go, saving: true })).toBe("saving");
    expect(saveBlockedBy(original, same, none, go)).toBe("no_changes");
    expect(saveBlockedBy(original, edited, tooMany, go)).toBe("too_many");
    expect(saveBlockedBy(original, untitled, buildLayoutUpdate(original, untitled), go)).toBe(
      "no_title",
    );
  });
});
