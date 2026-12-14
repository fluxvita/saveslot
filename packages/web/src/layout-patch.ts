// Pure display-only RFC 6902 JSON Patch builder for Artifact layout adjustments.
// Per docs/spec/04-contract.md §18 & 13-web-viewer, a web session may only change the
// display part (title, description, blocks' order, width, title, note, hidden); it MUST
// NEVER emit patch operations targeting `/queries` or `/params`.

import type { Block } from "@fluxvita/saveslot-artifact";
import type { ArtifactPatchOp } from "@fluxvita/saveslot-contract";

export type BlockWidth = "full" | "two_thirds" | "half" | "third";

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

export function draftFromSpec(spec: {
  title: string;
  description?: string | undefined;
  blocks: readonly Block[];
}): SpecLayoutDraft {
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
 * while preserving every non-display field on every block and leaving `queries` and `params`
 * completely untouched.
 */
export function buildDisplayPatch(
  original: {
    title: string;
    description?: string | undefined;
    blocks: readonly Block[];
  },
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
  const byId = new Map<string, Block>(original.blocks.map((b) => [b.id, b]));

  for (let targetIdx = 0; targetIdx < draft.blocks.length; targetIdx++) {
    const item = draft.blocks[targetIdx];
    if (item === undefined) continue;
    const fromIdx = currentOrder.indexOf(item.id);
    if (fromIdx !== -1 && fromIdx !== targetIdx) {
      ops.push({ op: "move", from: `/blocks/${fromIdx}`, path: `/blocks/${targetIdx}` });
      const [moved] = currentOrder.splice(fromIdx, 1);
      if (moved !== undefined) currentOrder.splice(targetIdx, 0, moved);
    }
  }

  // Now emit per-block display property patches at their final indices.
  for (let idx = 0; idx < draft.blocks.length; idx++) {
    const item = draft.blocks[idx];
    if (item === undefined) continue;
    const orig = byId.get(item.id);
    if (orig === undefined) continue;

    const origWidth: BlockWidth = orig.width ?? "full";
    if (item.width !== origWidth) {
      if (orig.width === undefined) {
        ops.push({ op: "add", path: `/blocks/${idx}/width`, value: item.width });
      } else {
        ops.push({ op: "replace", path: `/blocks/${idx}/width`, value: item.width });
      }
    }

    const origTitle = orig.title ?? "";
    if (item.title !== origTitle) {
      if (item.title === "") {
        if (orig.title !== undefined) ops.push({ op: "remove", path: `/blocks/${idx}/title` });
      } else if (orig.title === undefined) {
        ops.push({ op: "add", path: `/blocks/${idx}/title`, value: item.title });
      } else {
        ops.push({ op: "replace", path: `/blocks/${idx}/title`, value: item.title });
      }
    }

    const origNote = orig.note ?? "";
    if (item.note !== origNote) {
      if (item.note === "") {
        if (orig.note !== undefined) ops.push({ op: "remove", path: `/blocks/${idx}/note` });
      } else if (orig.note === undefined) {
        ops.push({ op: "add", path: `/blocks/${idx}/note`, value: item.note });
      } else {
        ops.push({ op: "replace", path: `/blocks/${idx}/note`, value: item.note });
      }
    }

    const origHidden = orig.hidden === true;
    if (item.hidden !== origHidden) {
      if (!item.hidden) {
        if (orig.hidden !== undefined) ops.push({ op: "remove", path: `/blocks/${idx}/hidden` });
      } else if (orig.hidden === undefined) {
        ops.push({ op: "add", path: `/blocks/${idx}/hidden`, value: true });
      } else {
        ops.push({ op: "replace", path: `/blocks/${idx}/hidden`, value: true });
      }
    }
  }

  return ops;
}
