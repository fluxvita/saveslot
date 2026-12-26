// `saveslot delete` (docs/zh-CN/spec/06-cli.md §4.6, §5.3, §5.4): a privacy deletion by source,
// previewed, shown, and confirmed by typing `delete` with the handle of the preview just shown.
//
// - `delete --source <s_…>…`: `deletion_preview` (`kind: privacy`), the preview on stderr, the
//   question, `delete` with that preview's `dc_`, the receipt. `--yes` is refused: without a
//   terminal a deletion goes only by a handle (`delete apply`), 8.
// - `delete preview --source <s_…>…`: the preview and its `dc_` (10 minutes).
// - `delete apply <dc_…>`: the preview again by that handle (it may be another caller's), shown and
//   asked; with `--yes` neither, `delete` at once: what runs is the scope bound when the handle was
//   made.
// - Asked: a preview that changed under the question (`preview_outdated`) is shown again and asked
//   again with its new handle; an expired handle is previewed again by its sources, when the
//   command has them. Without a terminal, those are errors, 3, with the new handle (06 §6.3).
// - `delete cancel <pi_…>`: `resolve` (`cancel` on the deletion item), within the grace period,
//   asked `y/N` first unless `--yes` (06 §5.3, §5.4); no item version is bound. Its receipt.
// - The deletion's status comes later (07-scope-v1 §7).

import {
  type Client,
  ContractCallError,
  type DeletionPreviewResult,
  type PendingDetailResult,
  type SlotDeleteResult,
  type SlotDeletionPreviewResult,
  type SlotsDeletionStatusResult,
} from "@fluxvita/saveslot-client";
import {
  cancelReceipt,
  deleteReceipt,
  deletionPreview,
  deletionScale,
  slotCancelReceipt,
  slotDeleteReceipt,
  slotDeletionPreview,
  slotDeletionStatus,
} from "./render/deletion.ts";
import { cancelFirstLines, pendingDetail } from "./render/pending.ts";
import { type Line, render, t, words } from "./render/text.ts";
import { TEXTS } from "./texts.ts";
import { Failed, NotDone, UsageError } from "./usage.ts";

export interface DeleteIO {
  readonly stdinIsTTY?: boolean;
  readonly ask?: (prompt: string) => Promise<string | undefined>;
  /** Writes lines to stderr, as the command's boundary has it. */
  readonly say: (lines: Line[]) => void;
  /** Run with a connection's token (`SAVESLOT_TOKEN`), not the user session. */
  readonly connection?: true;
}

/** --limit and --cursor as given, for the preview. */
export interface DeletePage {
  readonly limit?: number;
  readonly cursor?: string;
}

interface Done {
  readonly json: unknown;
  readonly lines: Line[];
}

/** An item's ID, as `pending resolve` takes it: the exact shape, so a mistyped one is a usage error. */
export const ITEM_ID = /^pi_[0-9A-HJKMNP-TV-Z]{16}$/;

/** The sources given with `--source`: at least one, each a source's ID. */
function sourcesOf(given: readonly string[]): `s_${string}`[] {
  if (given.length === 0 || given.some((x) => !/^s_\S+$/.test(x))) {
    throw new UsageError(TEXTS.deleteArgs);
  }
  return [...new Set(given)] as `s_${string}`[];
}

/** `saveslot deletion preview --source <s_…>…`: the preview and its handle. */
export async function deletePreview(
  args: readonly string[],
  given: readonly string[],
  client: () => Promise<Client>,
  page: DeletePage = {},
): Promise<Done> {
  if (args.length > 0) throw new UsageError(TEXTS.deleteArgs);
  const p = await (await client()).deletionPreview({
    kind: "privacy",
    sources: sourcesOf(given),
    ...page,
  });
  return { json: p, lines: deletionPreview(p, { handle: true }) };
}

/** `saveslot delete --source <s_…>…` (06 §5.3): asked on a terminal only. */
export async function deleteBySources(
  args: readonly string[],
  given: readonly string[],
  yes: boolean,
  client: () => Promise<Client>,
  io: DeleteIO,
  page: DeletePage = {},
): Promise<Done> {
  // `delete status <pi_…>` is `deletion status`, not sources.
  if (args[0] === "status") throw new UsageError(TEXTS.deletionStatusArgs);
  if (args.length > 0) throw new UsageError(TEXTS.deleteArgs);
  const sources = sourcesOf(given);
  if (yes) throw new NotDone(TEXTS.deleteYesNeedsApply);
  const preview = async () =>
    (await client()).deletionPreview({ kind: "privacy", sources, ...page });
  const ask = askable(io);
  return confirmed(ask, await preview(), client, io, preview);
}

/** A receipt of `delete`, by its kind: a privacy deletion's or a whole slot's (06 §5.3). */
const receiptLines = (r: unknown) =>
  (r as { kind?: unknown }).kind === "slot"
    ? slotDeleteReceipt(r as SlotDeleteResult)
    : deleteReceipt(r as Parameters<typeof deleteReceipt>[0]);

/**
 * `saveslot deletion apply <dc_…>` (06 §5.3, §5.4), by the kind of the handle's preview: a privacy
 * deletion confirmed by typing `delete`, a whole slot's by typing its name. `--now` (a whole slot's
 * only, `immediate`; the service refuses it for a privacy deletion's handle): no grace period.
 */
export async function deleteApply(
  args: readonly string[],
  yes: boolean,
  client: () => Promise<Client>,
  io: DeleteIO,
  page: DeletePage = {},
  now = false,
): Promise<Done> {
  const [handle, ...extra] = args;
  if (handle === undefined || extra.length > 0 || !/^dc_\S+$/.test(handle)) {
    throw new UsageError(TEXTS.deleteApplyArgs);
  }
  if (yes) {
    if (Object.keys(page).length > 0) throw new UsageError(TEXTS.deleteApplyYesPage);
    const r = await (await client()).delete({
      confirm: handle,
      ...(now ? { immediate: true as const } : {}),
    });
    return { json: r, lines: receiptLines(r) };
  }
  const ask = askable(io);
  let first: DeletionPreviewResult;
  try {
    first = await (await client()).deletionPreview({ confirm: handle, ...page });
  } catch (e) {
    // Changed since the handle was made: the preview as it is now, with its own handle.
    const changed = outdated(e);
    if (changed === undefined) throw e;
    io.say([[words(TEXTS.deleteChanged)]]);
    first = changed;
  }
  if ((first as { kind?: unknown }).kind === "slot")
    return slotConfirmed(ask, first as unknown as SlotDeletionPreviewResult, client, io, now);
  // `--now` with a privacy deletion's handle: refused before asking, its kind known from the preview
  // (with --yes, no preview: sent, for the service to refuse).
  if (now) throw new UsageError(TEXTS.deleteApplyNowPrivacy);
  return confirmed(ask, first, client, io, undefined);
}

/**
 * `saveslot slot delete <slot>` (06 §5.3; 03-deletion «Deleting a whole slot»): the preview, then
 * the person types the slot's name; `--now`, no grace period; `--preview`, the preview and its
 * handle only, for `saveslot deletion apply <dc_…> --yes [--now]`. Takes no `--yes`.
 */
export async function slotDelete(
  slot: { readonly slot_id: string },
  o: { readonly now: boolean; readonly preview: boolean },
  client: () => Promise<Client>,
  io: DeleteIO,
): Promise<Done> {
  const preview = async () =>
    (await (
      await client()
    ).deletionPreview({
      kind: "slot",
      slot_id: slot.slot_id,
    } as never)) as unknown as SlotDeletionPreviewResult;
  if (o.preview) {
    const p = await preview();
    return { json: p, lines: slotDeletionPreview(p, { handle: true, now: o.now }) };
  }
  const ask = askable(io, TEXTS.slotDeleteNoTerminal);
  return slotConfirmed(ask, await preview(), client, io, o.now, preview);
}

/**
 * A whole slot's deletion shown and confirmed by typing its name (06 §5.3), the preview shown again
 * when it changed before the confirmation, at most three times.
 */
async function slotConfirmed(
  ask: (prompt: string) => Promise<string | undefined>,
  first: SlotDeletionPreviewResult,
  client: () => Promise<Client>,
  io: DeleteIO,
  now: boolean,
  again?: () => Promise<SlotDeletionPreviewResult>,
): Promise<Done> {
  let shown = first;
  for (let round = 0; round < 3; round++) {
    io.say(slotDeletionPreview(shown, { handle: false, now }));
    const name = shown.slot.name;
    // Its name, as it is: what is deleted is a whole slot, and typing its name says which.
    if ((await ask(TEXTS.slotDeletePrompt))?.trim() !== name) throw new NotDone(TEXTS.declined);
    try {
      const r = await (await client()).delete({
        confirm: shown.confirm,
        ...(now ? { immediate: true as const } : {}),
      });
      return { json: r, lines: receiptLines(r) };
    } catch (e) {
      const changed = outdated(e);
      if (changed !== undefined) {
        io.say([[words(TEXTS.deleteChanged)]]);
        shown = changed as unknown as SlotDeletionPreviewResult;
        continue;
      }
      // The handle past its validity while the person read: the preview again, by the slot.
      const expired =
        e instanceof ContractCallError &&
        e.code === "handle_expired" &&
        e.body["reason"] === "expired";
      if (!expired || again === undefined) throw e;
      io.say([[words(TEXTS.deleteExpired)]]);
      shown = await again();
    }
  }
  throw new NotDone(TEXTS.deleteKeptChanging);
}

/**
 * `saveslot deletion cancel <pi_…>` (06 §5.3, §5.4), by the kind of the deletion: the user session
 * looks the ID up first (`GET /v1/deletions/{id}`), since a privacy deletion's ID and a whole slot's
 * are alike; a connection's token cancels a privacy deletion only, so it reads nothing first. A
 * whole slot's goes to `slots.cancel_deletion`, the question naming the slot and its ID; a privacy
 * deletion's to `resolve` (`cancel`), as the cancellation judges again the writes made on what it
 * changed. Asked `y/N` on a terminal, after the deletions to cancel before it when the lookup gives
 * any; `--yes` asks nothing.
 */
export async function deleteCancel(
  args: readonly string[],
  yes: boolean,
  client: () => Promise<Client>,
  io: DeleteIO,
): Promise<Done> {
  const [id, ...extra] = args;
  if (id === undefined || extra.length > 0 || !ITEM_ID.test(id)) {
    throw new UsageError(TEXTS.deleteCancelArgs);
  }
  // No terminal to ask on, whatever the kind: not run, nothing sent.
  if (!yes && (io.stdinIsTTY !== true || io.ask === undefined)) {
    throw new NotDone(TEXTS.deleteCancelNoTerminal);
  }
  const ask = io.ask as (prompt: string) => Promise<string | undefined>;
  const c = await client();
  // A connection cancels no whole slot's deletion, and may hold no saveslot.read to look one up:
  // with its token, a privacy deletion's cancellation as before, nothing read first.
  const found = io.connection === true ? undefined : await c.deletion({ id });
  if ((found as { kind?: unknown } | undefined)?.kind === "slot") {
    const st = found as SlotsDeletionStatusResult;
    if (!yes) {
      const slot = st.name !== undefined ? `${st.name} (${st.slot_id})` : st.slot_id;
      const answer = await ask(`${TEXTS.deleteCancelSlotAsk} ${slot}, deletion ${id}? [y/N] `);
      if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
    }
    const r = await c.slots.cancelDeletion({ deletion: id as `pi_${string}` });
    return { json: r, lines: slotCancelReceipt(r) };
  }
  if (!yes) {
    // Said before the question: the order matters only until this one is cancelled.
    const first = cancelFirstLines(found);
    if (first.length > 0) io.say(first);
    const answer = await ask(`${TEXTS.deleteCancelAsk} ${id}? [y/N] `);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  }
  const r = await c.resolve({ id: id as `pi_${string}`, decision: "cancel" });
  return { json: r, lines: cancelReceipt(r) };
}

/**
 * `saveslot deletion status <pi_…>` (06 §5), by the kind of the deletion: a whole slot's status
 * (`kind: "slot"`), or a privacy deletion item's detail, each place's state on a line of its own;
 * an ID that is no deletion is not found (4).
 */
export async function deletionStatus(
  args: readonly string[],
  client: () => Promise<Client>,
): Promise<Done> {
  const [id, ...extra] = args;
  if (id === undefined || extra.length > 0 || !ITEM_ID.test(id)) {
    throw new UsageError(TEXTS.deletionStatusArgs);
  }
  // Asked for as a deletion: another kind of item is not found (4), and not read.
  const r = await (await client()).deletion({ id });
  if ((r as { kind?: unknown }).kind === "slot") {
    return { json: r, lines: slotDeletionStatus(r as SlotsDeletionStatusResult) };
  }
  if ((r as { type?: unknown }).type !== "deletion") throw new Failed(TEXTS.notADeletion, 4);
  return { json: r, lines: pendingDetail(r as PendingDetailResult, new Date()) };
}

/** The question, when stdin is a terminal to ask on; not done (8) otherwise. */
function askable(
  io: DeleteIO,
  none: Parameters<typeof words>[0] = TEXTS.deleteNoTerminal,
): (prompt: string) => Promise<string | undefined> {
  if (io.stdinIsTTY !== true || io.ask === undefined) throw new NotDone(none);
  return io.ask;
}

/** The new preview a `preview_outdated` carries, with its new handle; undefined for any other error. */
function outdated(e: unknown): DeletionPreviewResult | undefined {
  if (!(e instanceof ContractCallError) || e.code !== "preview_outdated") return undefined;
  const preview = e.body["preview"];
  const confirm = e.body["confirm"];
  if (typeof preview !== "object" || preview === null || typeof confirm !== "string")
    return undefined;
  return {
    ...(preview as DeletionPreviewResult),
    confirm,
    confirm_expires_at: String(e.body["confirm_expires_at"] ?? ""),
  };
}

/**
 * Shows the preview, asks for `delete`, and confirms with that preview's handle (06 §5.3). A
 * preview that changed meanwhile is shown and asked again; an expired handle is previewed again by
 * `again` when there is one. A few times, then not done (8).
 */
async function confirmed(
  ask: (prompt: string) => Promise<string | undefined>,
  first: DeletionPreviewResult,
  client: () => Promise<Client>,
  io: DeleteIO,
  again: (() => Promise<DeletionPreviewResult>) | undefined,
): Promise<Done> {
  let shown = first;
  for (let round = 0; round < 3; round++) {
    const lines = deletionPreview(shown, { handle: false });
    io.say(lines);
    const scale = deletionScale(shown, lines.length);
    const prompt =
      scale.length > 0
        ? `${render([t`${scale}. `], { kind: "plain" })}${TEXTS.deletePrompt}`
        : TEXTS.deletePrompt;
    // The whole word: a single key is not taken (06 §5.3). Spaces around it are let through on
    // purpose; a different case (`Delete`) is not.
    if ((await ask(prompt))?.trim() !== "delete") throw new NotDone(TEXTS.declined);
    try {
      const r = await (await client()).delete({ confirm: shown.confirm });
      return { json: r, lines: deleteReceipt(r) };
    } catch (e) {
      const now = outdated(e);
      if (now !== undefined) {
        io.say([[words(TEXTS.deleteChanged)]]);
        shown = now;
        continue;
      }
      const expired =
        e instanceof ContractCallError &&
        e.code === "handle_expired" &&
        e.body["reason"] === "expired";
      if (!expired || again === undefined) throw e;
      io.say([[words(TEXTS.deleteExpired)]]);
      shown = await again();
    }
  }
  throw new NotDone(TEXTS.deleteKeptChanging);
}
