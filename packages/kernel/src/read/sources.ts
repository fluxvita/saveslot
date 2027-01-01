// `sources` (docs/zh-CN/spec/04-contract.md «sources»; 04-contract-types.md §4.6): the source data
// of the visible slots, listed, searched or read one at a time.
//
// - Visible range (03-data-model/04-write-and-read «Visible scope»): every source belongs to one slot;
//   one of a slot the caller cannot see, or of a slot removed, is as one that does not exist
//   (`not_found`, reason `source`, the same bytes either way). A `slot` filter naming no visible
//   slot is `not_found` (`slot`). What a source produced is given only in the tables the caller
//   sees.
// - Order: by `seq`, newest first, and nothing else: the log's order, which a clock set back does
//   not reorder. `from` / `to` filter by the recorded time, `[from, to)`. Pages by `position`, its
//   key the last `seq` given; later pages see the sources of operations up to the first page's.
// - `search`: a substring of the text, a file reference's name and excerpt, and an `api_call`'s
//   request (its JCS text); not the slot's name nor the writer. Both sides NFC, ASCII letters
//   folded (A–Z only, as names are compared), on copies: what is stored is not changed. Scanned
//   in batches by `seq`, at most `SEARCH_SCAN` sources a call: a page may hold fewer than `limit`
//   and still give `next_position`.
// - `total`: a list's is every source the filters take, a source pending deletion too. A search's
//   is every match, given only when every source the filters take fits in one call's scan: then
//   all are looked at on every page, and the total is the same on each. Otherwise none, and
//   `next_position` alone says more may follow.
// - `api_call` has no text: its request block is. `get` gives that block's JCS text as `text`, a
//   list its first 200 characters as `excerpt`.
// - `correction`: the source is a value source of a write whose intent is `correct`
//   (`isCorrection`, as `history`'s timeline marks it).
// - Deletion (04-contract-types `SourceDeletion`): a source pending deletion is listed and got as
//   ever by what is not its content (ID, kind, level, slot, recorded time, actor, `correction`),
//   with `deletion: { state: "pending", item, expires_at }`; its own blocks (`text`, `file`,
//   `request`, `stated_at`) are read through READABLE_CONTENT and so not given, nor what it
//   produced. A search, by those blocks, never finds it. A removed one (a deletion carried out) is
//   given the same way, with `deletion: { state: "removed", at, reason }`: the tombstone that
//   cleared its blocks, its time and its `reason`.
// - A slot the caller sees only in part (some of its tables): none of its sources, in any mode,
//   as if there were none (`get`: `not_found`, as above). A source's text may name any table.
// - Recorded in the read log as `sources`: the mode and the opaque IDs (the slot filtered by, the
//   source read); never the search text (04-write-and-read «What shape a read record keeps»).

import type { ItemId, SlotId, SourceId } from "@fluxvita/saveslot-contract-core";
import { canonicalize, isId, SOURCE_KINDS } from "@fluxvita/saveslot-contract-core";
import type { ReadEntry } from "../audit/index.ts";
import { type CancelLimit, cancelLimits } from "../pending/cancellable-until.ts";
import { actorsNow } from "../pending/index.ts";
import {
  fold,
  get,
  has,
  instantText,
  isObj,
  keysOf,
  type Obj,
  parseDateTime,
} from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf, readableContentOf } from "../store/readable-content.ts";
import { isCorrection } from "./correction.ts";
import { taskOf } from "./history.ts";
import { digest, limitOf, positionOf } from "./page.ts";
import { recordMoment } from "./params.ts";
import { encodePosition, type KeySpec, rangeOf } from "./rows.ts";
import { logPosition, reachOf, restoreCount } from "./select.ts";
import { type Visibility, type VisibleSlot, visibleSlots } from "./slots.ts";
import { type Actor, invalid, ReadError, type ReadWarning } from "./types.ts";

/** At most this many sources are looked at by one `search` call. */
export const SEARCH_SCAN = 2000;
/** How many sources a `search` reads at a time. */
const BATCH = 200;
/** A list's excerpt: the first this many characters (code points). */
const EXCERPT = 200;

type Mode = "list" | "search" | "get";

/** The parameters each mode takes. */
const KEYS: Readonly<Record<Mode, ReadonlySet<string>>> = {
  list: new Set(["mode", "slot", "kind", "from", "to", "limit", "position", "task"]),
  search: new Set(["mode", "slot", "kind", "from", "to", "q", "limit", "position", "task"]),
  get: new Set(["mode", "id", "task"]),
};
const ALL_KEYS = new Set([...KEYS.list, ...KEYS.search, ...KEYS.get]);

interface FileOut {
  readonly name: string;
  readonly mime: string;
  readonly size: number;
}

export interface SourcesListItem {
  readonly id: SourceId;
  readonly kind: string;
  readonly slot: string;
  readonly recorded_at: string;
  readonly stated_at?: string;
  readonly actor: Actor;
  readonly correction?: true;
  readonly excerpt?: string;
  readonly file?: FileOut;
  readonly deletion?: SourceDeletion;
}

/** 04-contract-types `SourceDeletion`: pending (in the grace period) or removed. */
export type SourceDeletion =
  | ({
      readonly state: "pending";
      readonly item: ItemId;
      readonly expires_at: string;
      readonly overdue?: true;
    } & CancelLimit)
  | {
      readonly state: "removed";
      readonly at: string;
      readonly reason: "expiry" | "restore_backfill" | "import_placeholder";
    };

export interface SourcesListResult {
  readonly mode: "list" | "search";
  /**
   * `list`: every source the filters take, pending deletion or not, as of the first page; always.
   * `search`: every match, when every source the filters take fits in one call's scan; else none.
   */
  readonly total?: number;
  readonly sources: readonly SourcesListItem[];
  /** The next page's position, unsigned (the service layer wraps it as `next_cursor`). */
  readonly next_position?: string;
  /** How `from` and `to` were read: `timezone_assumed` and the like (./params.ts `recordMoment`). */
  readonly warnings?: readonly ReadWarning[];
}

export interface SourcesGetResult {
  readonly mode: "get";
  readonly id: SourceId;
  readonly kind: string;
  readonly level: string;
  readonly slot: string;
  readonly recorded_at: string;
  readonly stated_at?: string;
  readonly actor: Actor;
  readonly correction?: true;
  readonly text?: string;
  readonly file?: FileOut & {
    readonly sha256: string;
    readonly origin?: string;
    readonly excerpt?: string;
  };
  readonly produced?: readonly {
    readonly target: { readonly table: string; readonly row?: string; readonly entity?: string };
    readonly seq: number;
    readonly fields: readonly string[];
    readonly role: "value" | "operation" | "interval";
  }[];
  /** The number of entries `produced` has in all, in the tables the caller sees. */
  readonly produced_total?: number;
  readonly deletion?: SourceDeletion;
}

export type SourcesResult = SourcesListResult | SourcesGetResult;

interface SourceRow {
  readonly seq: number;
  readonly op: number;
  readonly id: string;
  readonly kind: string;
  readonly level: string | null;
  readonly slot: string;
  readonly state: string;
  readonly at: string;
  readonly actor: string;
}

/** The content blocks of these sources, by seq: `text`, `file`, `request`, `stated_at`. */
async function contentOf(
  tx: ReadTx,
  seqs: readonly number[],
): Promise<Map<number, Map<string, string>>> {
  const out = new Map<number, Map<string, string>>();
  if (seqs.length === 0) return out;
  const r = await tx.query<{ seq: unknown; path: string; body: string | null }>(
    `SELECT seq, path, body
     FROM ${readableContentOf("$1", "x.path IN ('text', 'file', 'request', 'stated_at')")} c`,
    [[...seqs]] as never,
  );
  for (const x of r.rows) {
    if (x.body === null) continue;
    const s = Number(x.seq);
    const m = out.get(s) ?? new Map<string, string>();
    m.set(x.path, x.body);
    out.set(s, m);
  }
  return out;
}

/** What a source holds as its text: its text block, or an `api_call`'s or a `page_action`'s request as JCS. */
function textOf(kind: string, blocks: Map<string, string> | undefined): string | undefined {
  if (blocks === undefined) return undefined;
  if (kind === "api_call" || kind === "page_action") return blocks.get("request");
  const t = blocks.get("text");
  if (t === undefined) return undefined;
  const v = (JSON.parse(t) as { text?: unknown }).text;
  return typeof v === "string" ? v : undefined;
}

const fileOf = (blocks: Map<string, string> | undefined): Record<string, unknown> | undefined => {
  const f = blocks?.get("file");
  return f === undefined ? undefined : (JSON.parse(f) as Record<string, unknown>);
};

const statedOf = (blocks: Map<string, string> | undefined): string | undefined => {
  const s = blocks?.get("stated_at");
  if (s === undefined) return undefined;
  const at = (JSON.parse(s) as { at?: unknown }).at;
  return typeof at === "string" ? at : undefined;
};

/** For `search`: NFC, and A–Z as a–z only. */
export const searchForm = (s: string): string =>
  s.normalize("NFC").replace(/[A-Z]/g, (c) => c.toLowerCase());

/** The first `EXCERPT` code points. */
const excerptOf = (s: string): string => Array.from(s).slice(0, EXCERPT).join("");

/**
 * The tombstone of each of these removed sources: the earliest one that cleared a block of it, its
 * time and `reason`. A removed source none cleared: the store disagrees with itself.
 */
async function removals(
  tx: ReadTx,
  rows: readonly { readonly state: string; readonly seq: number }[],
): Promise<Map<number, { at: string; reason: string }>> {
  const out = new Map<number, { at: string; reason: string }>();
  const seqs = rows.filter((x) => x.state === "removed").map((x) => x.seq);
  if (seqs.length === 0) return out;
  const r = await tx.query<{ seq: unknown; at: string; body: string | null }>(
    `SELECT DISTINCT ON (c.seq) c.seq, e.at, t.body FROM ${rawContentOf("$1", "x.removed_by IS NOT NULL")} c
     JOIN log_events e ON e.seq = c.removed_by
     JOIN log_content t ON t.seq = c.removed_by AND t.path = 'target'
     ORDER BY c.seq, c.removed_by`,
    [seqs] as never,
  );
  for (const x of r.rows) {
    const reason = (JSON.parse(x.body ?? "{}") as { reason?: unknown }).reason;
    if (typeof reason !== "string")
      throw new ReadError("internal", "a removed source's tombstone gives no reason");
    out.set(Number(x.seq), { at: x.at, reason });
  }
  for (const seq of seqs) {
    if (!out.has(seq)) throw new ReadError("internal", "a removed source no tombstone cleared");
  }
  return out;
}

/** A source pending deletion with no deletion listing its blocks: the store disagrees with itself. */
function pendingKnown(
  row: { readonly state: string; readonly seq: number },
  pendingBy: ReadonlyMap<number, unknown>,
): void {
  if (row.state === "pending_deletion" && !pendingBy.has(row.seq)) {
    throw new ReadError("internal", "a source pending deletion that no pending deletion lists");
  }
}

/**
 * The pending deletion of each of these sources pending deletion: the one listing its blocks, the
 * one confirmed first when several do; its ID and when it falls due.
 */
export async function pendingDeletions(
  tx: ReadTx,
  seqs: readonly number[],
): Promise<Map<number, { item: string; expiresAt: string }>> {
  const out = new Map<number, { item: string; expiresAt: string }>();
  if (seqs.length === 0) return out;
  const r = await tx.query<{ seq: unknown; id: string; due_at: string }>(
    `SELECT DISTINCT ON (p.seq) p.seq, d.id, d.due_at FROM pending_blocks p
     JOIN deletions d ON d.confirmed_seq = p.deletion_seq
     WHERE p.seq = ANY($1) ORDER BY p.seq, p.deletion_seq`,
    [[...seqs]] as never,
  );
  for (const x of r.rows) out.set(Number(x.seq), { item: x.id, expiresAt: x.due_at });
  return out;
}

const deletionOf = (
  pendingBy: ReadonlyMap<number, { item: string; expiresAt: string }>,
  limits: ReadonlyMap<string, CancelLimit>,
  removedBy: ReadonlyMap<number, { at: string; reason: string }>,
  seq: number,
  now: string,
): { deletion?: SourceDeletion } => {
  const gone = removedBy.get(seq);
  if (gone !== undefined)
    return { deletion: { state: "removed", at: gone.at, reason: gone.reason as never } };
  const d = pendingBy.get(seq);
  return d === undefined
    ? {}
    : {
        deletion: {
          state: "pending",
          item: d.item as ItemId,
          expires_at: d.expiresAt,
          ...(Date.parse(now) < Date.parse(d.expiresAt) ? {} : { overdue: true as const }),
          ...limits.get(d.item),
        },
      };
};

/** Which of these sources a write whose intent is `correct` took a value from. */
async function corrections(tx: ReadTx, seqs: readonly number[]): Promise<Set<number>> {
  const out = new Set<number>();
  if (seqs.length === 0) return out;
  const r = await tx.query<{ source_seq: unknown; body: string | null }>(
    `SELECT DISTINCT b.source_seq, c.body FROM base_sources b
     JOIN log_content c ON c.seq = b.event_seq AND c.path = 'target'
     WHERE b.source_kind = 'value' AND b.source_seq = ANY($1)`,
    [[...seqs]] as never,
  );
  for (const x of r.rows) {
    if (x.body !== null && isCorrection(JSON.parse(x.body))) out.add(Number(x.source_seq));
  }
  return out;
}

/** Whether `visibility` gives the caller every table of `slot`. */
export function seesWhole(visibility: Visibility, slot: string): boolean {
  if (visibility.kind === "all") return true;
  return visibility.slots.some((x) => x.slot === slot && x.tables === undefined);
}

/**
 * Whether a caller with `visibility` sees privacy deletion `id` (04-contract `resolve` step 1, and the type the service judges a decision's scope by): a
 * privacy deletion, in a slot the caller sees whole that is there and not frozen. A whole slot's
 * deletion is no item (03-deletion «Deleting a whole slot»: cancelled through
 * `slots.cancel_deletion`, not through `resolve`); in a slot a whole slot's deletion froze, nothing
 * exists for any caller in the grace period, its privacy deletions included, as in a slot deleted
 * whole: either is answered as an ID no deletion has.
 */
export async function privacyDeletionSeen(
  tx: ReadTx,
  visibility: Visibility,
  id: string,
): Promise<boolean> {
  const r = await tx.query<{ slot: string }>(
    `SELECT e.slot FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq
     JOIN slots s ON s.id = e.slot AND s.frozen_by IS NULL
     WHERE d.id = $1 AND d.kind = 'privacy'`,
    [id],
  );
  const slot = r.rows[0]?.slot;
  return slot !== undefined && seesWhole(visibility, slot);
}

/** `sources`: list, search or get, as `actor` with `visibility`. */
export async function sourcesInTx(
  tx: ReadTx,
  input: {
    readonly actor: string;
    readonly task: string | null;
    readonly now: string;
    readonly visibility: Visibility;
    readonly params: unknown;
    readonly read: string;
    /** Tests: how many sources a search looks at (`SEARCH_SCAN` otherwise). */
    readonly scanLimit?: number;
  },
): Promise<{ readonly result: SourcesResult; readonly entry: ReadEntry }> {
  const scanLimit = input.scanLimit ?? SEARCH_SCAN;
  const params = input.params;
  if (!isObj(params)) throw invalid("malformed", "");
  const modeIn = has(params, "mode") ? get(params, "mode") : "list";
  if (modeIn !== "list" && modeIn !== "search" && modeIn !== "get") {
    throw invalid("malformed", "mode");
  }
  const mode: Mode = modeIn;
  for (const k of keysOf(params)) {
    if (KEYS[mode].has(k)) continue;
    throw invalid(ALL_KEYS.has(k) ? "mode_mismatch" : "malformed", k);
  }
  // `task` is a common parameter (04-contract-types `CommonParams`), as on the other reads.
  const task = taskOf(params, input.task);
  const slots = await visibleSlots(tx, input.visibility);
  // Only the slots the caller sees whole: a source belongs to a slot, and its text (an evidence
  // text, an `api_call`'s request) may name any table of it, so in this version a slot seen only
  // in part has no sources for the caller (08-open-questions).
  const whole = slots.filter((s) => seesWhole(input.visibility, s.slot));
  const bySlot = new Map<string, VisibleSlot>(whole.map((s) => [s.slot, s]));
  const latest = await logPosition(tx);
  // The slot a read covered when one only: asked for, or the only slot the caller sees whole
  // (03-data-model «Read record»: a whole slot's deletion takes a read of that slot only, by its
  // record's slot). The shape keeps what was asked.
  const onlyOne = whole.length === 1 ? (whole[0]?.slot as SlotId) : undefined;
  const entryOf = (o: { pos: number; slot?: SlotId; source?: SourceId }): ReadEntry => ({
    read: input.read as never,
    actor: input.actor as never,
    task,
    at: input.now as never,
    pos: o.pos as never,
    operation: "sources",
    ...((o.slot ?? onlyOne) !== undefined ? { slot: (o.slot ?? onlyOne) as SlotId } : {}),
    ...(o.source !== undefined ? { source: o.source } : {}),
    // The mode and the opaque IDs; never the search text.
    shape: canonicalize({
      mode,
      ...(o.slot !== undefined ? { slot: o.slot as string } : {}),
      ...(o.source !== undefined ? { source: o.source as string } : {}),
      // A list or search of several: which, as the record has no slot of its own.
      ...((o.slot ?? onlyOne) === undefined && mode !== "get" && whole.length > 0
        ? { slots: whole.map((s) => s.slot) }
        : {}),
    }),
    rows: [],
    coarse: [],
    lastRead: [],
  });

  if (mode === "get") return getOne(tx, params, bySlot, latest, entryOf, input.now);

  // --- list and search ---
  const text = (k: string) => {
    if (!has(params, k)) return undefined;
    const v = get(params, k);
    if (typeof v !== "string" || v === "") throw invalid("malformed", k);
    return v;
  };
  const slotName = text("slot");
  const slot =
    slotName === undefined
      ? undefined
      : // A string of the shape of a slot ID is one, never a name (04-contract «slot»).
        isId("slot", slotName)
        ? slots.find((s) => s.slot === slotName)
        : slots.find((s) => fold(s.name) === fold(slotName));
  if (slotName !== undefined && slot === undefined) {
    throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
  }
  const kind = text("kind");
  if (kind !== undefined && !(SOURCE_KINDS as readonly string[]).includes(kind)) {
    throw invalid("malformed", "kind", { allowed_values: [...SOURCE_KINDS] });
  }
  // A moment without an offset is read in the slot's time zone, as writes read one; with no slot
  // there is no zone to read it in, and it is refused.
  const warnings: ReadWarning[] = [];
  const instant = (k: string) => {
    const v = text(k);
    if (v === undefined) return undefined;
    if (slot === undefined) {
      const p = parseDateTime(v, "UTC", false);
      if (!p.ok || p.assumed) throw invalid("malformed", k);
      return instantText(p.epochMs);
    }
    return instantText(recordMoment(v, k, slot.timezone, warnings));
  };
  const from = instant("from");
  const to = instant("to");
  let needle: string | undefined;
  if (mode === "search") {
    if (!has(params, "q")) throw invalid("missing", "q");
    const q = get(params, "q");
    if (typeof q !== "string" || q === "" || q.normalize("NFC") === "") {
      throw invalid("malformed", "q");
    }
    needle = searchForm(q);
  }
  const limit = limitOf(params);
  const restore = await restoreCount(tx);
  const specs: KeySpec[] = [{ type: "count", dir: "desc" }];
  const identity = digest({
    op: "sources",
    mode,
    slot: slot?.slot ?? null,
    kind: kind ?? null,
    from: from ?? null,
    to: to ?? null,
    // The search text stays out of the position: only that it is the same text.
    q: needle === undefined ? null : digest(needle),
  });
  const position = await positionOf(tx, params, {
    identity,
    specs,
    restoreCount: restore,
    range: rangeOf(input.visibility),
    latest,
    // Without a slot filter it could cover any slot of the range (04-contract §15).
    reach: reachOf(input.visibility, slot === undefined ? undefined : [slot.slot]),
  });
  const upTo = position?.seq ?? latest;
  const at = position?.at ?? input.now;
  const after = position?.keys[0] as number | undefined;
  // A slot seen only in part: named, it is there, and none of its sources are.
  const slotIds =
    slot !== undefined ? (bySlot.has(slot.slot) ? [slot.slot] : []) : whole.map((s) => s.slot);

  /** The filters as SQL, and the sources after `before` when given. */
  const filtered = (before: number | undefined) => {
    const args: unknown[] = [slotIds, upTo];
    const where = ["s.slot_id = ANY($1)", "e.op <= $2"];
    if (before !== undefined) {
      args.push(before);
      where.push(`s.seq < $${args.length}`);
    }
    if (kind !== undefined) {
      args.push(kind);
      where.push(`s.kind = $${args.length}`);
    }
    if (from !== undefined) {
      args.push(from);
      where.push(`e.at >= $${args.length}`);
    }
    if (to !== undefined) {
      args.push(to);
      where.push(`e.at < $${args.length}`);
    }
    return { args, where: where.join(" AND ") };
  };
  /** The sources after `before`, newest first, `n` of them, as the filters say. */
  const batch = async (before: number | undefined, n: number): Promise<SourceRow[]> => {
    const { args, where } = filtered(before);
    args.push(n);
    const r = await tx.query<Record<string, unknown>>(
      `SELECT s.seq, e.op, s.source_id, s.kind, s.level, s.slot_id, s.deletion_state, e.at, e.actor
       FROM sources s JOIN log_events e ON e.seq = s.seq
       WHERE ${where} ORDER BY s.seq DESC LIMIT $${args.length}`,
      args as never,
    );
    return r.rows.map((x) => ({
      seq: Number(x["seq"]),
      op: Number(x["op"]),
      id: String(x["source_id"]),
      kind: String(x["kind"]),
      level: (x["level"] as string | null) ?? null,
      slot: String(x["slot_id"]),
      state: String(x["deletion_state"]),
      at: String(x["at"]),
      actor: String(x["actor"]),
    }));
  };

  // One more than the page, to know whether another follows; a search, in batches, up to its scan.
  const taken: { row: SourceRow; blocks: Map<string, string> | undefined }[] = [];
  let scannedTo: number | undefined = after;
  let more = false;
  let total: number | undefined;
  // Every source the filters take, pending deletion or not, as of the first page's operation.
  const { args: countArgs, where: countWhere } = filtered(undefined);
  const counted = await tx.query<{ n: unknown }>(
    `SELECT count(*) AS n FROM sources s JOIN log_events e ON e.seq = s.seq WHERE ${countWhere}`,
    countArgs as never,
  );
  const candidates = Number(counted.rows[0]?.n ?? 0);
  /** Whether a source matches the search: by its own blocks, only while it is present. */
  const matches = (row: SourceRow, b: Map<string, string> | undefined): boolean => {
    if (row.state !== "present") return false;
    const f = fileOf(b);
    const haystacks = [
      textOf(row.kind, b),
      typeof f?.["name"] === "string" ? f["name"] : undefined,
      typeof f?.["excerpt"] === "string" ? f["excerpt"] : undefined,
    ];
    return haystacks.some((h) => h !== undefined && searchForm(h).includes(needle as string));
  };
  if (needle === undefined) {
    const rows = await batch(after, limit + 1);
    const blocks = await contentOf(
      tx,
      rows.map((x) => x.seq),
    );
    for (const row of rows) {
      taken.push({ row, blocks: row.state === "present" ? blocks.get(row.seq) : undefined });
    }
    more = taken.length > limit;
    taken.splice(limit);
    total = candidates;
  } else if (candidates <= scanLimit) {
    // Every source the filters take fits in one scan: all of them looked at, from the newest, so
    // the total is every match, the same on every page; the page is the matches after `after`.
    const found: { row: SourceRow; blocks: Map<string, string> | undefined }[] = [];
    let before: number | undefined;
    for (;;) {
      const rows = await batch(before, BATCH);
      if (rows.length === 0) break;
      const blocks = await contentOf(
        tx,
        rows.map((x) => x.seq),
      );
      for (const row of rows) {
        const b = row.state === "present" ? blocks.get(row.seq) : undefined;
        if (matches(row, b)) found.push({ row, blocks: b });
      }
      before = (rows.at(-1) as SourceRow).seq;
      if (rows.length < BATCH) break;
    }
    total = found.length;
    const rest = after === undefined ? found : found.filter((x) => x.row.seq < after);
    taken.push(...rest.slice(0, limit));
    more = rest.length > limit;
  } else {
    let scanned = 0;
    for (;;) {
      const rows = await batch(scannedTo, Math.min(BATCH, scanLimit - scanned));
      if (rows.length === 0) break;
      const blocks = await contentOf(
        tx,
        rows.map((x) => x.seq),
      );
      let full = false;
      for (const row of rows) {
        // A source not present is never searched by its content, whatever its blocks say.
        const b = row.state === "present" ? blocks.get(row.seq) : undefined;
        if (matches(row, b)) {
          if (taken.length === limit) {
            // One more match: the page is full, and the next one starts after the last given.
            more = true;
            full = true;
            break;
          }
          taken.push({ row, blocks: b });
        }
        scannedTo = row.seq;
        scanned += 1;
      }
      if (full) break;
      if (scanned >= scanLimit) {
        // The scan ends here: whether more match is not known, so a next page is given from it.
        more = (await batch(scannedTo, 1)).length > 0;
        break;
      }
      if (rows.length < BATCH) break;
    }
  }

  const removedBy = await removals(
    tx,
    taken.map((x) => x.row),
  );
  const pendingBy = await pendingDeletions(
    tx,
    taken.map((x) => x.row.seq),
  );
  for (const { row } of taken) pendingKnown(row, pendingBy);
  const limits = await cancelLimits(
    tx,
    [...pendingBy.values()].map((x) => x.item),
    input.now,
  );
  const fixes = await corrections(
    tx,
    taken.map((x) => x.row.seq),
  );
  const who = await actorsNow(
    tx,
    taken.map((x) => x.row.actor),
  );
  const sources: SourcesListItem[] = taken.map(({ row, blocks }) => {
    const t = textOf(row.kind, blocks);
    const f = fileOf(blocks);
    const stated = statedOf(blocks);
    return {
      id: row.id as SourceId,
      kind: row.kind,
      slot: bySlot.get(row.slot)?.name ?? "",
      recorded_at: row.at,
      ...(stated !== undefined ? { stated_at: stated } : {}),
      actor: who.get(row.actor) as Actor,
      ...(fixes.has(row.seq) ? { correction: true as const } : {}),
      ...(t !== undefined ? { excerpt: excerptOf(t) } : {}),
      ...(f !== undefined
        ? { file: { name: String(f["name"]), mime: String(f["mime"]), size: Number(f["size"]) } }
        : {}),
      ...deletionOf(pendingBy, limits, removedBy, row.seq, input.now),
    };
  });
  // The next page starts after the last given; a search cut by its scan, after the last looked at.
  const lastKey = needle !== undefined && taken.length < limit ? scannedTo : taken.at(-1)?.row.seq;
  const next =
    more && lastKey !== undefined
      ? encodePosition(identity, {
          range: rangeOf(input.visibility),
          seq: upTo,
          at,
          restoreCount: restore,
          keys: [lastKey],
        })
      : undefined;
  return {
    result: {
      mode,
      ...(total !== undefined ? { total } : {}),
      sources,
      ...(next !== undefined ? { next_position: next } : {}),
      // Said on the first page, as `changes` says it: a later page reads the same `from` / `to`.
      ...(position === undefined && warnings.length > 0 ? { warnings } : {}),
    },
    entry: entryOf({ pos: upTo, ...(slot !== undefined ? { slot: slot.slot } : {}) }),
  };
}

/** At most this many entries in `get`'s `produced` (04-contract-types `SourcesGetResult`). */
const PRODUCED_LIMIT = 50;

/** `get`: one source, visible, present; what it produced in the tables the caller sees. */
async function getOne(
  tx: ReadTx,
  params: Obj,
  bySlot: ReadonlyMap<string, VisibleSlot>,
  latest: number,
  entryOf: (o: { pos: number; slot?: SlotId; source?: SourceId }) => ReadEntry,
  now: string,
): Promise<{ readonly result: SourcesGetResult; readonly entry: ReadEntry }> {
  if (!has(params, "id")) throw invalid("missing", "id");
  const id = get(params, "id");
  // Not of a source ID's shape: malformed, as any other ID (04-contract «sources»); never one there.
  if (typeof id !== "string" || !isId("source", id)) throw invalid("malformed", "id");
  // Not there, or in a slot the caller cannot see: the same error, the same bytes.
  const notFound = () =>
    new ReadError("not_found", "no such source", { reason: "source", param: "id" });
  const r = await tx.query<Record<string, unknown>>(
    `SELECT s.seq, e.op, s.source_id, s.kind, s.level, s.slot_id, s.deletion_state, e.at, e.actor
     FROM sources s JOIN log_events e ON e.seq = s.seq WHERE s.source_id = $1`,
    [id] as never,
  );
  const x = r.rows[0];
  if (x === undefined) throw notFound();
  const row: SourceRow = {
    seq: Number(x["seq"]),
    op: Number(x["op"]),
    id: String(x["source_id"]),
    kind: String(x["kind"]),
    level: (x["level"] as string | null) ?? null,
    slot: String(x["slot_id"]),
    state: String(x["deletion_state"]),
    at: String(x["at"]),
    actor: String(x["actor"]),
  };
  const slot = bySlot.get(row.slot);
  if (slot === undefined) throw notFound();
  const removedBy = await removals(tx, [row]);
  const pendingBy = await pendingDeletions(tx, [row.seq]);
  pendingKnown(row, pendingBy);
  const limits = await cancelLimits(
    tx,
    [...pendingBy.values()].map((x) => x.item),
    now,
  );
  // A source not present gives none of its own blocks, whatever they say.
  const blocks =
    row.state === "present" ? (await contentOf(tx, [row.seq])).get(row.seq) : undefined;
  const t = textOf(row.kind, blocks);
  const f = fileOf(blocks);
  const stated = statedOf(blocks);
  const fixes = await corrections(tx, [row.seq]);
  const who = await actorsNow(tx, [row.actor]);

  // What it produced: by operation, target and role, its fields; in the tables the caller sees.
  // An item has a row for each kind of source it has (02-architecture §8 `base_sources`): a source
  // that is a value source of an item and also its operation's or its interval's is listed once,
  // as `value`; a source only of an item's interval is listed as `interval`. Ordered by the row's
  // place in the table (item, then position), so the order does not depend on the backend.
  const tables = new Map(slot.tables.map((tb) => [tb.id as string, tb]));
  const p = await tx.query<Record<string, unknown>>(
    `SELECT e.op, e.target_table, b.row_id, b.field_id, b.source_kind
     FROM base_sources b JOIN log_events e ON e.seq = b.event_seq
     WHERE b.source_seq = $1 AND b.source_kind IN ('value', 'operation', 'interval')
       AND NOT (b.source_kind IN ('operation', 'interval') AND EXISTS (
         SELECT 1 FROM base_sources v
         WHERE v.event_seq = b.event_seq AND v.row_id = b.row_id AND v.field_id = b.field_id
           AND v.k = b.k AND v.source_seq = b.source_seq AND v.source_kind = 'value'))
     ORDER BY e.op, b.row_id COLLATE "C", b.field_id COLLATE "C", b.k, b.n`,
    [row.seq] as never,
  );
  const groups = new Map<
    string,
    {
      target: { table: string; row?: string; entity?: string };
      seq: number;
      fields: string[];
      role: "value" | "operation" | "interval";
    }
  >();
  for (const y of p.rows) {
    const table = tables.get(String(y["target_table"]));
    if (table === undefined) continue;
    const target = String(y["row_id"]);
    const role =
      y["source_kind"] === "value"
        ? "value"
        : y["source_kind"] === "interval"
          ? "interval"
          : "operation";
    const op = Number(y["op"]);
    const key = JSON.stringify([op, table.id, target, role]);
    const g = groups.get(key) ?? {
      target: {
        table: `${slot.name}.${table.name}`,
        ...(target.startsWith("e_") ? { entity: target } : { row: target }),
      },
      seq: op,
      fields: [],
      role,
    };
    const field = table.fields.find((fd) => (fd.id as string) === y["field_id"]);
    if (field !== undefined && !g.fields.includes(field.name)) g.fields.push(field.name);
    groups.set(key, g);
  }
  const result: SourcesGetResult = {
    mode: "get",
    id: row.id as SourceId,
    kind: row.kind,
    level: row.level ?? "",
    slot: slot.name,
    recorded_at: row.at,
    ...(stated !== undefined ? { stated_at: stated } : {}),
    actor: who.get(row.actor) as Actor,
    ...(fixes.has(row.seq) ? { correction: true as const } : {}),
    ...(t !== undefined ? { text: t } : {}),
    ...(f !== undefined
      ? {
          file: {
            name: String(f["name"]),
            mime: String(f["mime"]),
            size: Number(f["size"]),
            sha256: String(f["sha256"] ?? ""),
            ...(typeof f["origin"] === "string" ? { origin: f["origin"] } : {}),
            ...(typeof f["excerpt"] === "string" ? { excerpt: f["excerpt"] } : {}),
          },
        }
      : {}),
    // A source pending deletion or removed: what it produced is not given either
    // (04-contract-types). The first entries by operation, at most `PRODUCED_LIMIT`, with the
    // number of them all; no paging.
    ...(groups.size > 0 && row.state === "present"
      ? { produced: [...groups.values()].slice(0, PRODUCED_LIMIT), produced_total: groups.size }
      : {}),
    ...deletionOf(pendingBy, limits, removedBy, row.seq, now),
  };
  return { result, entry: entryOf({ pos: latest, slot: slot.slot, source: row.id as SourceId }) };
}
