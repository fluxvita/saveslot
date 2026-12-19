// Pure display-only RFC 6902 JSON Patch (and whole-Spec fallback) builder for Artifact layout adjustments.
// Per docs/spec/04-contract.md §18 & 13-web-viewer:
// - A web session may only change the display part (title, description, blocks' order, width, title, note, hidden);
//   it MUST NEVER emit patch operations targeting `/queries` or `/params`.
// - Every indexed block change is preceded by a `test` op verifying `/blocks/<idx>/id`.
// - A patch has at most 50 operations (`PATCH_MAX`); when a larger layout edit would exceed 50 ops,
//   `buildLayoutUpdate` falls back to sending the whole Spec with only the display part changed and
//   `queries` / `params` preserved untouched.

import type { ArtifactPatchOp, ArtifactSpec } from "@fluxvita/saveslot-contract";

export const LAYOUT_PATCH_MAX = 50;

export type BlockWidth = "full" | "two_thirds" | "half" | "third";

export interface EditableBlockSummary {
  readonly id: string;
  readonly type: string;
  readonly width?: BlockWidth | undefined;
  readonly title?: string | undefined;
  readonly note?: string | undefined;
  readonly hidden?: boolean | undefined;
}

export interface EditableSpecSummary {
  readonly title: string;
  readonly description?: string | undefined;
  readonly blocks: readonly EditableBlockSummary[];
}

export interface BlockLayoutDraft {
  readonly id: string;
  readonly type: string;
  readonly width: BlockWidth;
  readonly title: string;
  readonly note: string;
  readonly hidden: boolean;
}

export interface SpecLayoutDraft {
  readonly title: string;
  readonly description: string;
  readonly blocks: readonly BlockLayoutDraft[];
}

export type LayoutUpdatePayload =
  | { readonly kind: "none" }
  | { readonly kind: "patch"; readonly patch: ArtifactPatchOp[] }
  | { readonly kind: "spec"; readonly spec: ArtifactSpec; readonly patchCount: number };

function isWidth(v: unknown): v is BlockWidth {
  return v === "full" || v === "two_thirds" || v === "half" || v === "third";
}

/** Extracts display-editable metadata from all blocks in a raw Spec, preserving indices even for unknown block types. */
export function extractEditableSpec(rawSpec: ArtifactSpec): EditableSpecSummary {
  const title = typeof rawSpec["title"] === "string" ? rawSpec["title"] : "";
  const description =
    typeof rawSpec["description"] === "string" ? rawSpec["description"] : undefined;
  const rawBlocks = Array.isArray(rawSpec["blocks"]) ? rawSpec["blocks"] : [];
  const blocks: EditableBlockSummary[] = [];
  for (const raw of rawBlocks) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const obj = raw as Record<string, unknown>;
    if (typeof obj["id"] !== "string" || typeof obj["type"] !== "string") continue;
    blocks.push({
      id: obj["id"],
      type: obj["type"],
      width: isWidth(obj["width"]) ? obj["width"] : undefined,
      title: typeof obj["title"] === "string" ? obj["title"] : undefined,
      note: typeof obj["note"] === "string" ? obj["note"] : undefined,
      hidden: typeof obj["hidden"] === "boolean" ? obj["hidden"] : undefined,
    });
  }
  return { title, description, blocks };
}

export function draftFromSpec(spec: EditableSpecSummary): SpecLayoutDraft {
  return {
    title: spec.title,
    description: spec.description ?? "",
    blocks: spec.blocks.map((b) => ({
      id: b.id,
      type: b.type,
      width: b.width ?? "full",
      title: b.title ?? "",
      note: b.note ?? "",
      hidden: b.hidden === true,
    })),
  };
}

/**
 * Generates minimal RFC 6902 JSON Patch ops transforming `original` into `draft`
 * while preceding every indexed block operation with a `test` on `/blocks/<idx>/id`,
 * preserving every non-display field on every block, and leaving `queries` and `params`
 * completely untouched.
 */
export function buildDisplayPatch(
  original: EditableSpecSummary,
  draft: SpecLayoutDraft,
): ArtifactPatchOp[] {
  const ops: ArtifactPatchOp[] = [];

  const nextTitle = draft.title.trim();
  if (nextTitle !== "" && nextTitle !== original.title) {
    ops.push({ op: "replace", path: "/title", value: nextTitle });
  }

  const origDesc = original.description ?? "";
  const nextDesc = draft.description;
  if (nextDesc !== origDesc) {
    if (nextDesc === "") {
      if (original.description !== undefined) {
        ops.push({ op: "remove", path: "/description" });
      }
    } else if (original.description === undefined) {
      ops.push({ op: "add", path: "/description", value: nextDesc });
    } else {
      ops.push({ op: "replace", path: "/description", value: nextDesc });
    }
  }

  // Track block array indices as `move` operations mutate the working order.
  const currentOrder = original.blocks.map((b) => b.id);
  const byId = new Map<string, EditableBlockSummary>(original.blocks.map((b) => [b.id, b]));

  for (let targetIdx = 0; targetIdx < draft.blocks.length; targetIdx++) {
    const item = draft.blocks[targetIdx];
    if (item === undefined) continue;
    const fromIdx = currentOrder.indexOf(item.id);
    if (fromIdx !== -1 && fromIdx !== targetIdx) {
      ops.push({ op: "test", path: `/blocks/${fromIdx}/id`, value: item.id });
      ops.push({ op: "move", from: `/blocks/${fromIdx}`, path: `/blocks/${targetIdx}` });
      const [moved] = currentOrder.splice(fromIdx, 1);
      if (moved !== undefined) currentOrder.splice(targetIdx, 0, moved);
    }
  }

  // Emit per-block display property patches at their final indices, each guarded by a `test` on `id`.
  for (let idx = 0; idx < draft.blocks.length; idx++) {
    const item = draft.blocks[idx];
    if (item === undefined) continue;
    const orig = byId.get(item.id);
    if (orig === undefined) continue;

    const blockOps: ArtifactPatchOp[] = [];

    const origWidth: BlockWidth = orig.width ?? "full";
    if (item.width !== origWidth) {
      if (orig.width === undefined) {
        blockOps.push({ op: "add", path: `/blocks/${idx}/width`, value: item.width });
      } else {
        blockOps.push({ op: "replace", path: `/blocks/${idx}/width`, value: item.width });
      }
    }

    const origTitle = orig.title ?? "";
    if (item.title !== origTitle) {
      if (item.title === "") {
        if (orig.title !== undefined) {
          blockOps.push({ op: "remove", path: `/blocks/${idx}/title` });
        }
      } else if (orig.title === undefined) {
        blockOps.push({ op: "add", path: `/blocks/${idx}/title`, value: item.title });
      } else {
        blockOps.push({ op: "replace", path: `/blocks/${idx}/title`, value: item.title });
      }
    }

    const origNote = orig.note ?? "";
    if (item.note !== origNote) {
      if (item.note === "") {
        if (orig.note !== undefined) {
          blockOps.push({ op: "remove", path: `/blocks/${idx}/note` });
        }
      } else if (orig.note === undefined) {
        blockOps.push({ op: "add", path: `/blocks/${idx}/note`, value: item.note });
      } else {
        blockOps.push({ op: "replace", path: `/blocks/${idx}/note`, value: item.note });
      }
    }

    const origHidden = orig.hidden === true;
    if (item.hidden !== origHidden) {
      if (!item.hidden) {
        if (orig.hidden !== undefined) {
          blockOps.push({ op: "remove", path: `/blocks/${idx}/hidden` });
        }
      } else if (orig.hidden === undefined) {
        blockOps.push({ op: "add", path: `/blocks/${idx}/hidden`, value: true });
      } else {
        blockOps.push({ op: "replace", path: `/blocks/${idx}/hidden`, value: true });
      }
    }

    if (blockOps.length > 0) {
      ops.push({ op: "test", path: `/blocks/${idx}/id`, value: item.id });
      ops.push(...blockOps);
    }
  }

  return ops;
}

/**
 * Builds a complete Spec copy with only the display fields updated from `draft`,
 * keeping `queries`, `params`, and every non-display block field completely untouched.
 */
export function buildDisplaySpec(rawSpec: ArtifactSpec, draft: SpecLayoutDraft): ArtifactSpec {
  const next = structuredClone(rawSpec);
  const nextTitle = draft.title.trim();
  if (nextTitle !== "") {
    next["title"] = nextTitle;
  }
  if (draft.description === "") {
    delete next["description"];
  } else {
    next["description"] = draft.description;
  }

  const rawBlocks = Array.isArray(next["blocks"]) ? next["blocks"] : [];
  const rawById = new Map<string, Record<string, unknown>>();
  for (const b of rawBlocks) {
    if (typeof b === "object" && b !== null && !Array.isArray(b)) {
      const obj = b as Record<string, unknown>;
      if (typeof obj["id"] === "string") rawById.set(obj["id"], obj);
    }
  }

  const nextBlocks: Record<string, unknown>[] = [];
  for (const item of draft.blocks) {
    const orig = rawById.get(item.id);
    if (orig === undefined) continue;
    const copy = structuredClone(orig);

    if (item.width !== (isWidth(orig["width"]) ? orig["width"] : "full")) {
      copy["width"] = item.width;
    }

    if (item.title === "") {
      delete copy["title"];
    } else if (item.title !== (typeof orig["title"] === "string" ? orig["title"] : "")) {
      copy["title"] = item.title;
    }

    if (item.note === "") {
      delete copy["note"];
    } else if (item.note !== (typeof orig["note"] === "string" ? orig["note"] : "")) {
      copy["note"] = item.note;
    }

    if (item.hidden) {
      copy["hidden"] = true;
    } else {
      delete copy["hidden"];
    }

    nextBlocks.push(copy);
  }
  next["blocks"] = nextBlocks;
  return next;
}

/**
 * Picks the wire payload for `PATCH /web/artifacts/{id}`:
 * - `"none"` when nothing changed;
 * - `"patch"` when the RFC 6902 patch fits within `LAYOUT_PATCH_MAX` (50 ops);
 * - `"spec"` (whole Spec with only display fields changed) when the patch would exceed 50 ops.
 */
export function buildLayoutUpdate(
  rawSpec: ArtifactSpec,
  original: EditableSpecSummary,
  draft: SpecLayoutDraft,
): LayoutUpdatePayload {
  const patch = buildDisplayPatch(original, draft);
  if (patch.length === 0) return { kind: "none" };
  if (patch.length <= LAYOUT_PATCH_MAX) return { kind: "patch", patch };
  return {
    kind: "spec",
    spec: buildDisplaySpec(rawSpec, draft),
    patchCount: patch.length,
  };
}
