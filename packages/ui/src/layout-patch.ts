// Pure display-only RFC 6902 JSON Patch builder for Artifact layout adjustments.
// Per docs/spec/04-contract.md §18 & 13-web-viewer:
// - A web session may only change the display part (title, description, blocks' order, width, title, note, hidden);
//   it MUST NEVER emit patch operations targeting `/queries` or `/params`.
// - Every indexed block change is preceded by a `test` op verifying `/blocks/<idx>/id`.
// - A patch has at most 50 operations (`PATCH_MAX`). The editor never writes the whole Spec back:
//   an edit that would need more is not sent, and the person saves it in parts.
// - It writes only the members it knows (`/title`, `/description`, `/blocks/<n>/<key>`) and moves
//   blocks with `move`: it never writes out an object it read, so members a newer version saved
//   are kept. A member whose value it cannot read (an object where it knows a string, a width it
//   does not know) is left as it is: its control is disabled and no operation touches it.

import type { ArtifactPatchOp, ArtifactSpec } from "@fluxvita/saveslot-contract";

export const LAYOUT_PATCH_MAX = 50;

export type BlockWidth = "full" | "two_thirds" | "half" | "third";

/** A block's display members the editor edits. */
export type BlockDisplayKey = "width" | "title" | "note" | "hidden";

export interface EditableBlockSummary {
  readonly id: string;
  readonly type: string;
  readonly width?: BlockWidth | undefined;
  readonly title?: string | undefined;
  readonly note?: string | undefined;
  readonly hidden?: boolean | undefined;
  /** Members written with a value the editor cannot read: left untouched, their controls disabled. */
  readonly unreadable: readonly BlockDisplayKey[];
}

export interface EditableSpecSummary {
  readonly title: string;
  readonly description?: string | undefined;
  /** The Spec's `title` or `description`, written with a value the editor cannot read. */
  readonly unreadable: readonly ("title" | "description")[];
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
  | { readonly kind: "too_many"; readonly patchCount: number };

function isWidth(v: unknown): v is BlockWidth {
  return v === "full" || v === "two_thirds" || v === "half" || v === "third";
}

/** The keys of `obj` written with a value `readable` rejects; a key not written is readable. */
function unreadableOf<K extends string>(
  obj: Record<string, unknown>,
  checks: Record<K, (v: unknown) => boolean>,
): K[] {
  return (Object.keys(checks) as K[]).filter((k) => obj[k] !== undefined && !checks[k](obj[k]));
}

const isString = (v: unknown) => typeof v === "string";

/**
 * Extracts display-editable metadata from the blocks of a raw Spec, unknown block types included.
 * A block that is not an object with a string `id` and `type` (which a stored Spec does not have)
 * is left out, and the indices after it no longer match: each operation's `test` on the block's
 * `id` then refuses the patch, so nothing is written to the wrong block.
 */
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
      unreadable: unreadableOf<BlockDisplayKey>(obj, {
        width: isWidth,
        title: isString,
        note: isString,
        hidden: (v) => typeof v === "boolean",
      }),
    });
  }
  const unreadable = unreadableOf(rawSpec as Record<string, unknown>, {
    title: isString,
    description: isString,
  });
  return { title, description, unreadable, blocks };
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
  if (!original.unreadable.includes("title") && nextTitle !== "" && nextTitle !== original.title) {
    ops.push({ op: "replace", path: "/title", value: nextTitle });
  }

  const origDesc = original.description ?? "";
  const nextDesc = draft.description;
  if (!original.unreadable.includes("description") && nextDesc !== origDesc) {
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

    const readable = (k: BlockDisplayKey) => !orig.unreadable.includes(k);
    const origWidth: BlockWidth = orig.width ?? "full";
    if (readable("width") && item.width !== origWidth) {
      if (orig.width === undefined) {
        blockOps.push({ op: "add", path: `/blocks/${idx}/width`, value: item.width });
      } else {
        blockOps.push({ op: "replace", path: `/blocks/${idx}/width`, value: item.width });
      }
    }

    const origTitle = orig.title ?? "";
    if (readable("title") && item.title !== origTitle) {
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
    if (readable("note") && item.note !== origNote) {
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
    if (readable("hidden") && item.hidden !== origHidden) {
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
 * Picks what `artifact.update` is sent:
 * - `"none"` when nothing changed;
 * - `"patch"` when the RFC 6902 patch fits within `LAYOUT_PATCH_MAX` (50 ops);
 * - `"too_many"` when it would not: nothing is sent, and the person saves the edit in parts.
 */
export function buildLayoutUpdate(
  original: EditableSpecSummary,
  draft: SpecLayoutDraft,
): LayoutUpdatePayload {
  const patch = buildDisplayPatch(original, draft);
  if (patch.length === 0) return { kind: "none" };
  if (patch.length <= LAYOUT_PATCH_MAX) return { kind: "patch", patch };
  return { kind: "too_many", patchCount: patch.length };
}

/** Why the editor's save is disabled, the first that holds; undefined when it can save. */
export type SaveBlocked = "read_only" | "saving" | "no_changes" | "too_many" | "no_title";

export function saveBlockedBy(
  original: EditableSpecSummary,
  draft: SpecLayoutDraft,
  update: LayoutUpdatePayload,
  o: { readonly readOnly: boolean; readonly saving: boolean },
): SaveBlocked | undefined {
  if (o.readOnly) return "read_only";
  if (o.saving) return "saving";
  if (update.kind === "none") return "no_changes";
  if (update.kind === "too_many") return "too_many";
  // A title the editor cannot read is left as it is, not a missing one.
  if (!original.unreadable.includes("title") && draft.title.trim() === "") return "no_title";
  return undefined;
}
