// The check of an export file as an import reads it (docs/zh-CN/spec/02-architecture.md §8
// «Format versions, export, import and restore» step ①; 09-event-format §3.3, §8; 04-contract-types §9
// `import_rejected`). The same checks as `log.verify`, on the file instead of the stored log, line
// by line as the file comes in: the first problem stops the import.
//
// The file is NDJSON. Each segment is a manifest followed by its events; segments cut by `after`
// follow one another in the same body, each continuing where the one before ended. What is checked:
// - each line is its own JCS text (§8: every line is JCS): no other spacing, line end or key order,
//   no key twice;
// - the manifest: export format 1 or 2 and an event format version this kernel knows in every
//   segment, each segment its own (another is `unsupported_format`, of kind `newer_version` when
//   above), the keys of their types; format 2 and only it with `slot_deletions`; the first segment
//   starts at the beginning (no
//   `after`) and holds at least the genesis event; each later one continues at the previous
//   segment's `upto`, of the first's tenant ID and a restore count not below the previous one's;
// - a `target` block's event positions, where numbers, are counts: they go into an index column;
// - each event header is one of the format (§2.1: its fields, their types, its type's rules)
//   before anything is computed from it; one a newer kernel wrote (§1.6: a known type at a `v`
//   above its versions, an unknown type at a `v` above the highest event format version) is
//   `unsupported_format` of kind `newer_version`; an event's event format version is not above
//   its segment's manifest's (§8 `event_format`: a file contradicting itself is `unrecognized`);
// - the header chain across all segments (`HeaderChain`, shared with verify): the first event is
//   the genesis event, every `prev_hash` is the hash of the previous header's JCS bytes, a `seq`
//   gap is explained by the `tenant.restored` after it;
// - each block in one of the three states (§3.3); a present block's checksum matches the JCS bytes
//   of its content; a removed block is listed by the tombstone it names, a placeholder by the
//   `deletion.confirmed` it names, each coming after it in the file; every block the event's type
//   always has is there;
// - each segment holds as many events as its manifest says, ending at its `upto`, the header there
//   hashing to its `upto_hash` (the last header has no next `prev_hash` to check it);
// - a whole slot's deletion (09 §5.9 «Deleting a whole slot»; §8 `slot_deletions`): a block its tombstone
//   cleared, or a placeholder of its confirmation, is a data block of an event of its slot up to
//   its `upto` (it lists no positions); at the end of each segment, what its manifest lists matches
//   the file up to there (`incomplete` otherwise): each entry's confirmation, slot and `upto`, an
//   executed one's tombstone, a pending one's placeholders in the segment; every whole-slot
//   tombstone of the segment listed, and every slot the segment writes placeholders of whose
//   whole-slot deletion is pending.
// Problems are reported by position only (`seq`, and `path` when it is a path of the event type's
// vocabulary), never by content: the messages are fixed texts.

import {
  canonicalize,
  EVENT_FORMAT,
  type ExportManifest,
  eventFormatVersion,
  headerCheck,
  type JcsValue,
  type JsonValue,
  matchPath,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { sha256Hex } from "./encode.ts";
import { HeaderChain, isMetaBlock, requiredPaths, tombstonePositions } from "./verify.ts";

/** 04-contract-types §9: the reasons of `import_rejected`. */
export type ImportRejection =
  | "unsupported_format"
  | "not_from_start"
  | "segment_order"
  | "chain_broken"
  | "checksum_mismatch"
  | "incomplete"
  | "replay_failed";

/**
 * 04-contract-types §9: what `unsupported_format` found. `newer_version`: a format version above
 * every one this program knows (the export format, the event format, an event type's `v`, a
 * version string an event records), a file a newer saveslot wrote; `unrecognized`: anything else.
 */
export type UnsupportedFormatKind = "newer_version" | "unrecognized";

/**
 * 04-contract-types §9: what `replay_failed` found, when it is a shape this version knows it
 * refuses. `pending_deletion_placeholder`: the file holds placeholders of a deletion it later
 * cancels (the content they stand for is not in it).
 */
export type ReplayFailedKind = "pending_deletion_placeholder";

export class ImportRejected extends Error {
  readonly reason: ImportRejection;
  readonly seq: Seq | undefined;
  readonly path: string | undefined;
  /**
   * With `unsupported_format`, always (`UnsupportedFormatKind`); with `replay_failed`, when it is
   * a shape this version refuses (`ReplayFailedKind`); never otherwise.
   */
  readonly kind: UnsupportedFormatKind | ReplayFailedKind | undefined;
  constructor(
    reason: ImportRejection,
    message: string,
    at: {
      readonly seq?: Seq;
      readonly path?: string;
      readonly kind?: UnsupportedFormatKind | ReplayFailedKind;
    } = {},
  ) {
    super(message);
    this.name = "ImportRejected";
    this.reason = reason;
    this.seq = at.seq;
    this.path = at.path;
    this.kind =
      reason === "unsupported_format"
        ? at.kind === "newer_version"
          ? "newer_version"
          : "unrecognized"
        : reason === "replay_failed" && at.kind === "pending_deletion_placeholder"
          ? at.kind
          : undefined;
  }
}

/** A block of an event line in one of its three states (09 §3.3). */
export type ExportedBlock =
  | {
      readonly path: string;
      readonly state: "present";
      readonly value: JsonValue;
      readonly sum: string;
    }
  | { readonly path: string; readonly state: "removed"; readonly by: Seq }
  | { readonly path: string; readonly state: "placeholder"; readonly of: Seq };

/** One event of the file, checked, with its header's JCS text and hash. */
export interface ExportedEvent {
  readonly seq: Seq;
  readonly header: Readonly<Record<string, JsonValue>>;
  /** The header's JCS text: the bytes the chain hashes. */
  readonly text: string;
  readonly hash: string;
  readonly blocks: readonly ExportedBlock[];
}

/** What the whole file held, once its end is reached and checked. */
export interface ExportFileSummary {
  /**
   * The first segment's manifest, but its end (`upto`, `upto_hash`) and restore count the last
   * segment's: where the file ends, and the count when the last segment was exported (§8). The
   * export time and the pending deletions are the first's (which deletions are placeholders is
   * {@link ExportFileSummary.placeholders}), and so is `events`, which nothing reads
   * (the whole file's count is {@link ExportFileSummary.events}). So is `event_format`, which
   * nothing reads either: after a resumed export it can be below a later segment's, each segment
   * having been checked against its own manifest as it was read.
   */
  readonly manifest: ExportManifest;
  /** The last event's `seq`. */
  readonly upto: Seq;
  readonly events: number;
  readonly segments: number;
  /**
   * The `deletion.confirmed` whose content the file holds as placeholders and that need a tombstone
   * the import adds, ascending: judged by the blocks, not by the manifest's `pending_deletions`
   * (§5.2), which only the first segment's gives. Not those of a slot the file has a whole-slot
   * tombstone for, every placeholder up to its `upto` (the slot is gone and the content with it);
   * a whole slot's deletion a manifest lists as pending, neither executed nor cancelled in the
   * file, is among them.
   */
  readonly placeholders: readonly Seq[];
  /**
   * The slots deleted whole (§8 `slot_deletions`, the union over the segments): a replay applies
   * none of their events but their tombstones (§5.9 «Deleting a whole slot»).
   */
  readonly deletedSlots: ReadonlySet<string>;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isSeq = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;

/** A SHA-256 as the format writes it: 64 lowercase hex digits (§2.1 `prev_hash`). */
const HASH = /^[0-9a-f]{64}$/;

const MANIFEST_KEYS = new Set([
  "saveslot_export",
  "slot_deletions",
  "tenant_id",
  "event_format",
  "restore_count",
  "after",
  "upto",
  "upto_hash",
  "events",
  "exported_at",
  "pending_deletions",
]);

const SLOT_DELETION_KEYS = {
  executed: "confirmed,covers_upto,deletion,executed,slot_id,state",
  pending: "confirmed,covers_upto,deletion,slot_id,state",
} as const;

/** Whether `v` is a `slot_deletions` list (§8): its entries' keys and types, ascending by `confirmed`. */
function slotDeletionsOk(v: unknown): boolean {
  if (!Array.isArray(v) || v.length === 0) return false;
  let before = 0;
  for (const e of v) {
    if (!isObj(e) || (e["state"] !== "executed" && e["state"] !== "pending")) return false;
    if (Object.keys(e).sort().join(",") !== SLOT_DELETION_KEYS[e["state"]]) return false;
    if (
      typeof e["deletion"] !== "string" ||
      typeof e["slot_id"] !== "string" ||
      !isSeq(e["confirmed"]) ||
      !isSeq(e["covers_upto"]) ||
      (e["state"] === "executed" && !isSeq(e["executed"])) ||
      e["confirmed"] <= before
    )
      return false;
    before = e["confirmed"];
  }
  return true;
}

/**
 * The manifest of a line, or undefined when the line is not a manifest of export format 1 or 2 and
 * an event format version this kernel knows (§1.7).
 */
function manifestOf(v: Obj): ExportManifest | undefined {
  if (Object.keys(v).some((k) => !MANIFEST_KEYS.has(k))) return undefined;
  const ok =
    (v["saveslot_export"] === 1
      ? v["slot_deletions"] === undefined
      : v["saveslot_export"] === 2 && slotDeletionsOk(v["slot_deletions"])) &&
    Number.isSafeInteger(v["event_format"]) &&
    (v["event_format"] as number) >= 1 &&
    (v["event_format"] as number) <= EVENT_FORMAT &&
    typeof v["tenant_id"] === "string" &&
    isCount(v["restore_count"]) &&
    (v["after"] === undefined || isSeq(v["after"])) &&
    isCount(v["upto"]) &&
    typeof v["upto_hash"] === "string" &&
    HASH.test(v["upto_hash"]) &&
    isCount(v["events"]) &&
    typeof v["exported_at"] === "string" &&
    (v["pending_deletions"] === "placeholder" || v["pending_deletions"] === "included");
  return ok ? (v as unknown as ExportManifest) : undefined;
}

/** Whether the event positions a `target` value holds, where they are numbers, are counts. */
function positionsAreCounts(v: unknown): boolean {
  if (!isObj(v)) return true;
  return ["origin_event", "by_event"].every((k) => typeof v[k] !== "number" || isCount(v[k]));
}

/** A block's state as the file writes it, or undefined when it is none of the three. */
function blockOf(path: string, s: unknown): ExportedBlock | undefined {
  if (!isObj(s)) return undefined;
  const keys = Object.keys(s).sort().join(",");
  if (keys === "sum,v" && typeof s["sum"] === "string") {
    return { path, state: "present", value: s["v"] as JsonValue, sum: s["sum"] };
  }
  if (keys === "removed_by" && isSeq(s["removed_by"])) {
    return { path, state: "removed", by: s["removed_by"] };
  }
  if (keys === "pending_deletion" && isSeq(s["pending_deletion"])) {
    return { path, state: "placeholder", of: s["pending_deletion"] };
  }
  return undefined;
}

/** A block waiting for the event that settles it, with what of its event it is checked by. */
interface Waiting {
  readonly seq: Seq;
  readonly path: string;
  readonly slot: string | undefined;
  readonly meta: boolean;
}

/** A whole slot's deletion event of the file: its deletion, slot and `target.upto`. */
interface SlotEvent {
  readonly deletion: string;
  readonly slot: string | undefined;
  readonly upto: Seq;
}

type Entry = NonNullable<ExportManifest["slot_deletions"]>[number];

/**
 * Reads an export file line by line. `line` returns the checked event of an event line and
 * undefined for a manifest; `end` checks what only the whole file shows. Both throw
 * {@link ImportRejected} at the first problem.
 */
export class ExportFileReader {
  private readonly chain = new HeaderChain();
  private first: ExportManifest | undefined;
  private segment: ExportManifest | undefined;
  private segments = 0;
  /** Events the current segment still has to give. */
  private remaining = 0;
  private lastSeq: Seq | undefined;
  /** The last header's hash: what a segment's `upto_hash` names. */
  private lastHash: string | undefined;
  private count = 0;
  /** Tombstone `seq` → the removed blocks waiting for it, by `seq/path`. */
  private readonly awaitingTombstone = new Map<Seq, Map<string, Waiting>>();
  /** `deletion.confirmed` `seq` → the placeholders naming it, by `seq/path`. */
  private readonly awaitingConfirmation = new Map<Seq, Map<string, Waiting>>();
  /** Every `deletion.confirmed` a placeholder named → the highest `seq` of a block naming it. */
  private readonly placeholderOf = new Map<Seq, Seq>();
  /** Every `deletion.confirmed`'s slot (its header's), by its `seq`. */
  private readonly confirmationSlot = new Map<Seq, string | undefined>();
  /** Whole slots' confirmations, by `seq` and by deletion. */
  private readonly slotConfirmed = new Map<Seq, SlotEvent>();
  private readonly slotConfirmedBy = new Map<string, SlotEvent & { readonly seq: Seq }>();
  /** Whole slots' tombstones, by `seq`; by deletion, the tombstone's `seq`. */
  private readonly slotTombstone = new Map<Seq, SlotEvent>();
  private readonly slotTombstoneBy = new Map<string, Seq>();
  /** The deletions a `deletion.cancelled` of the file names. */
  private readonly cancelled = new Set<string>();
  /** Deletions by source: each confirmation's deletion and the blocks it lists, by its `seq`. */
  private readonly sourceConfirmed = new Map<Seq, { deletion: string; listed: Set<string> }>();
  /** Deletions by source whose tombstone the file holds. */
  private readonly sourceExecuted = new Set<string>();
  /** Every placeholder block of the file, by `seq/path`. */
  private readonly placeholderBlocks = new Set<string>();
  /** This segment's: the whole slots' tombstones (by deletion), the slots it has placeholders of. */
  private segmentTombstones = new Set<string>();
  private segmentPlaceholderSlots = new Set<string>();
  /** Every manifest's `slot_deletions`, by deletion: the union (§8). */
  private readonly listed = new Map<string, Entry>();

  line(text: string): ExportedEvent | undefined {
    let v: unknown;
    try {
      v = JSON.parse(text);
      // §8: each line is JCS. A line that is not its own JCS text (another spacing, a key twice,
      // a lone surrogate JCS cannot write) is not of the format.
      if (canonicalize(v as JcsValue) !== text) throw new Error("not JCS");
    } catch {
      throw this.reject("unsupported_format", "a line is not JCS JSON");
    }
    if (!isObj(v)) throw this.reject("unsupported_format", "a line is not a JSON object");
    if (Object.hasOwn(v, "saveslot_export")) {
      this.manifest(v);
      return undefined;
    }
    if (this.segment === undefined) {
      throw this.reject("unsupported_format", "the file does not start with a manifest");
    }
    if (this.remaining === 0) {
      throw this.reject("incomplete", "more events than the segment's manifest counts");
    }
    const e = this.event(v);
    this.remaining--;
    this.count++;
    this.lastSeq = e.seq;
    this.lastHash = e.hash;
    if (this.remaining === 0 && e.seq !== this.segment.upto) {
      throw this.reject("incomplete", "the segment does not end at its manifest's upto", {
        seq: e.seq,
      });
    }
    if (this.remaining === 0 && e.hash !== this.segment.upto_hash) {
      throw this.reject("chain_broken", "the last header is not the one the manifest names", {
        seq: e.seq,
      });
    }
    if (this.remaining === 0) this.closeSegment();
    return e;
  }

  end(): ExportFileSummary {
    if (this.first === undefined) throw this.reject("incomplete", "the file is empty");
    if (this.remaining > 0) {
      throw this.reject("incomplete", "the file ends before its last segment's events");
    }
    for (const [tombstone, blocks] of this.awaitingTombstone) {
      const [first] = blocks.keys();
      throw this.atBlock(first, `a block removed by ${tombstone}, which the file does not hold`);
    }
    for (const [confirmed, blocks] of this.awaitingConfirmation) {
      const [first] = blocks.keys();
      throw this.atBlock(first, `a placeholder of ${confirmed}, which the file does not confirm`);
    }
    return {
      manifest: {
        ...this.first,
        upto: this.segment?.upto ?? this.first.upto,
        upto_hash: this.segment?.upto_hash ?? this.first.upto_hash,
        restore_count: this.segment?.restore_count ?? 0,
      },
      upto: this.lastSeq ?? this.first.upto,
      events: this.count,
      segments: this.segments,
      placeholders: this.needTombstones(),
      deletedSlots: new Set([...this.listed.values()].map((e) => e.slot_id)),
    };
  }

  /**
   * The confirmations whose placeholders need a tombstone the import adds, or stop it (§5.2):
   * - a whole slot's deletion executed in the file needs none;
   * - a whole slot's deletion cancelled in the file whose placeholders another deletion leaving a
   *   tombstone covers needs none (the slot's whole-slot tombstone in the file, up to its `upto`,
   *   or one pending at the file's end); one not covered stays, and the import is refused at its
   *   event, the content its placeholders stand for never coming;
   * - a deletion by source in a slot `slot_deletions` lists (either kind) needs none: that slot's
   *   tombstone lists it;
   * - a deletion by source is judged by its blocks: one any block of whose positions is a
   *   placeholder needs one, unless its tombstone is in the file (it would have two); one cancelled
   *   in the file is refused (`replay_failed`, kind `pending_deletion_placeholder`, at its
   *   confirmation), the content its placeholders stand for never coming, unless every one of
   *   those blocks is listed by another deletion that leaves a tombstone (one executed in the file,
   *   or one needing a tombstone here), its own `summary` by none; a cancelled one needs none;
   * - every whole slot's deletion listed as pending that the file neither executes nor cancels.
   * A whole slot's deletion here stops the import at its event (step ③): its tombstone is not in
   * this version.
   */
  private needTombstones(): Seq[] {
    const out = new Set<Seq>();
    const goneUpto = new Map<string, Seq>();
    for (const t of this.slotTombstone.values())
      if (t.slot !== undefined) goneUpto.set(t.slot, Math.max(t.upto, goneUpto.get(t.slot) ?? 0));
    const pendingAtEnd = [...this.listed.values()].filter(
      (e) => !this.slotTombstoneBy.has(e.deletion) && !this.cancelled.has(e.deletion),
    );
    const pendingSlots = new Set<string>(pendingAtEnd.map((e) => e.slot_id));
    const listedSlots = new Set<string>([...this.listed.values()].map((e) => e.slot_id));
    // Deletions by source, by their blocks (§5.2): each with the placeholders among its positions.
    const bySource = [...this.sourceConfirmed]
      .map(([confirmed, d]) => ({
        confirmed,
        ...d,
        held: [...d.listed].filter((b) => this.placeholderBlocks.has(b)),
        slot: this.confirmationSlot.get(confirmed),
      }))
      .filter((d) => d.held.length > 0 && (d.slot === undefined || !listedSlots.has(d.slot)));
    const leaving = bySource.filter(
      (d) => !this.cancelled.has(d.deletion) || this.sourceExecuted.has(d.deletion),
    );
    // A block of a slot deleted whole is not checked here: a deletion by source in a slot
    // `slot_deletions` lists is left out of `bySource` above, and that slot's tombstone lists it.
    const covered = (d: (typeof bySource)[number], block: string) => {
      return (
        leaving.some((x) => x !== d && x.listed.has(block)) ||
        [...this.sourceConfirmed.values()].some(
          (x) =>
            x.deletion !== d.deletion && this.sourceExecuted.has(x.deletion) && x.listed.has(block),
        )
      );
    };
    for (const d of bySource) {
      if (this.sourceExecuted.has(d.deletion)) continue;
      if (this.cancelled.has(d.deletion)) {
        // Its own `summary` is listed by no other deletion but one that clears a hash an earlier
        // version left (03-deletion «Clearing what earlier versions left»), which stands for none of
        // the rest: the derived writes after its cancellation hold results of content not here.
        const own = `${d.confirmed}/summary`;
        if (d.held.every((b) => b !== own && covered(d, b))) continue;
        // As for any placeholder this version cannot import (04-contract `import_rejected`): the
        // file is whole, but the content the placeholders stand for is not in it.
        throw new ImportRejected(
          "replay_failed",
          "the export holds placeholders of a deletion it later cancels, so the content they stand for is not in it: export again from before this deletion was confirmed, or export with the pending content included (include_pending_deletion; the CLI's --include-pending-deletion)",
          { seq: d.confirmed, kind: "pending_deletion_placeholder" },
        );
      }
      out.add(d.confirmed);
    }
    for (const [confirmed, highest] of this.placeholderOf) {
      const slot = this.confirmationSlot.get(confirmed);
      const whole = this.slotConfirmed.get(confirmed);
      if (whole === undefined) continue;
      if (this.slotTombstoneBy.has(whole.deletion)) continue;
      const covered =
        slot !== undefined && ((goneUpto.get(slot) ?? 0) >= highest || pendingSlots.has(slot));
      // Only a cancelled one is skipped when covered. An uncancelled one here has no tombstone in the
      // file, so it is pending at the end; a segment writing its placeholders must list it
      // (`closeSegment`), so `pendingAtEnd` below adds it whatever this test says: the condition
      // cannot change the result, and is kept to say what is meant.
      if (this.cancelled.has(whole.deletion) && covered) continue;
      out.add(confirmed);
    }
    for (const e of pendingAtEnd) out.add(e.confirmed);
    return [...out].sort((a, b) => a - b);
  }

  /**
   * At the end of a segment: what its manifest's `slot_deletions` lists against the file up to
   * here (§8), `incomplete` where they differ.
   */
  private closeSegment(): void {
    const m = this.segment;
    if (m === undefined) return;
    const entries = m.slot_deletions ?? [];
    const listedHere = new Map<string, Entry>(entries.map((e) => [e.deletion, e]));
    const bad = (message: string) => this.reject("incomplete", message, { seq: m.upto });
    for (const e of entries) {
      const c = this.slotConfirmedBy.get(e.deletion);
      if (
        c === undefined ||
        c.seq !== e.confirmed ||
        c.slot !== e.slot_id ||
        c.upto !== e.covers_upto
      )
        throw bad("a listed slot deletion is not the file's");
      if (e.state === "executed" && this.slotTombstoneBy.get(e.deletion) !== e.executed)
        throw bad("a listed slot deletion's tombstone is not the file's");
      if (e.state === "pending" && !this.segmentPlaceholderSlots.has(e.slot_id))
        throw bad("a slot deletion listed as pending has no placeholder in the segment");
      // The same deletion in two segments (pending, then executed in a later export): the first is
      // kept; only its slot is read afterwards (the tombstones needed are decided by the file's
      // tombstones and cancellations).
      if (!this.listed.has(e.deletion)) this.listed.set(e.deletion, e);
    }
    for (const d of this.segmentTombstones)
      if (listedHere.get(d)?.state !== "executed") throw bad("a slot's tombstone is not listed");
    for (const [d, c] of this.slotConfirmedBy) {
      const pending = !this.slotTombstoneBy.has(d) && !this.cancelled.has(d);
      if (
        pending &&
        c.slot !== undefined &&
        this.segmentPlaceholderSlots.has(c.slot) &&
        !listedHere.has(d)
      )
        throw bad("a slot with placeholders and a pending slot deletion is not listed");
    }
  }

  private manifest(v: Obj): void {
    const m = manifestOf(v);
    if (m === undefined) {
      // A version above the one this program knows is a file a newer saveslot wrote: its other
      // keys may be of that version, so they are not what tells.
      const ex = v["saveslot_export"];
      const ev = v["event_format"];
      const newer =
        (typeof ex === "number" && Number.isSafeInteger(ex) && ex > 2) ||
        (typeof ev === "number" && Number.isSafeInteger(ev) && ev > EVENT_FORMAT);
      throw this.reject(
        "unsupported_format",
        `not a manifest of export format 1 or 2, event format 1 to ${EVENT_FORMAT}`,
        {
          kind: newer ? "newer_version" : "unrecognized",
        },
      );
    }
    if (this.remaining > 0) {
      throw this.reject("incomplete", "a segment ends before its manifest's events");
    }
    if (this.first === undefined) {
      if (m.after !== undefined) {
        throw this.reject("not_from_start", "the first segment continues another (`after`)");
      }
      // §8: an export is every event from `seq` 1: the genesis event at least.
      if (m.events === 0) throw this.reject("incomplete", "the first segment holds no event");
      this.first = m;
    } else if (
      // Each manifest's formats are ones this kernel knows (above); each segment gives its own
      // event format (§8 `after`), so only its tenant ID and restore count are compared.
      m.after !== this.segment?.upto ||
      m.tenant_id !== this.first.tenant_id ||
      m.restore_count < (this.segment?.restore_count ?? 0)
    ) {
      throw this.reject("segment_order", "a segment does not continue the one before");
    }
    if (m.events === 0 && m.upto !== (m.after ?? 0)) {
      throw this.reject("incomplete", "a segment without events does not end where it starts");
    }
    // A segment without events ends at the header the one before ended at.
    if (m.events === 0 && m.upto_hash !== this.lastHash) {
      throw this.reject("chain_broken", "the last header is not the one the manifest names", {
        seq: m.upto,
      });
    }
    this.segment = m;
    this.segments++;
    this.remaining = m.events;
    this.segmentTombstones = new Set();
    this.segmentPlaceholderSlots = new Set();
    if (m.events === 0) this.closeSegment();
  }

  private event(v: Obj): ExportedEvent {
    const h = v["h"];
    const c = v["c"];
    if (
      Object.keys(v).some((k) => k !== "h" && k !== "c") ||
      !isObj(h) ||
      (c !== undefined && !isObj(c)) ||
      !isSeq(h["seq"])
    ) {
      throw this.reject("unsupported_format", "an event line is not `{h, c}` with a `seq`");
    }
    const seq = h["seq"];
    // The header's shape first: nothing is computed from, or stored of, a header not of the format.
    const shape = headerCheck(h);
    if (shape !== "ok") {
      throw this.reject("unsupported_format", "an event header not of the event format", {
        seq,
        kind: shape === "unknown_version" ? "newer_version" : "unrecognized",
      });
    }
    // §8 `event_format`: the manifest covers each event of its segment; an event of a version
    // above it makes the file contradict itself.
    const version = eventFormatVersion(h["type"] as string, h["v"]);
    if (version === undefined || version > (this.segment?.event_format ?? 0)) {
      throw this.reject("unsupported_format", "an event above its manifest's event format", {
        seq,
      });
    }
    const text = canonicalize(h as JcsValue);
    const hash = sha256Hex(text);
    if (!this.chain.link(seq, h, hash)) {
      throw this.reject("chain_broken", "the header does not link to the one before", { seq });
    }
    if (this.segment !== undefined && seq > this.segment.upto) {
      throw this.reject("incomplete", "an event beyond the segment's manifest's upto", { seq });
    }
    const blocks: ExportedBlock[] = [];
    for (const [path, state] of Object.entries(c ?? {})) {
      const b = blockOf(path, state);
      if (b === undefined || matchPath(h["type"] as string, path) === undefined) {
        throw this.reject(
          "unsupported_format",
          b === undefined
            ? "a block in none of the three states"
            : "a block the type does not have",
          this.at(seq, h["type"], path),
        );
      }
      this.block(seq, h, b);
      blocks.push(b);
    }
    const paths = new Set(blocks.map((b) => b.path));
    for (const path of requiredPaths(h["type"])) {
      if (!paths.has(path)) {
        throw this.reject("checksum_mismatch", "a block the event always has is missing", {
          seq,
          path,
        });
      }
    }
    // The target's event position goes into an index column before apply reads the block: a
    // number there must be a position (a count), or the file is not of the format.
    const target = blocks.find((b) => b.path === "target");
    if (target?.state === "present" && !positionsAreCounts(target.value)) {
      throw this.reject(
        "unsupported_format",
        "a target block's event position is not a seq",
        this.at(seq, h["type"], "target"),
      );
    }
    this.resolves(seq, h["type"], blocks, h["slot"]);
    return { seq, header: h as Record<string, JsonValue>, text, hash, blocks };
  }

  private block(seq: Seq, h: Obj, b: ExportedBlock): void {
    const at = `${seq}/${b.path}`;
    const slot = typeof h["slot"] === "string" ? h["slot"] : undefined;
    const waiting: Waiting = {
      seq,
      path: b.path,
      slot,
      meta: isMetaBlock(String(h["type"]), b.path),
    };
    switch (b.state) {
      case "present":
        if (sha256Hex(canonicalize(b.value as JcsValue)) !== b.sum) {
          throw this.reject("checksum_mismatch", "a block's checksum does not match", {
            seq,
            path: b.path,
          });
        }
        return;
      case "removed":
        if (b.by <= seq) throw this.atBlock(at, "a block removed by a tombstone before it");
        add(this.awaitingTombstone, b.by, at, waiting);
        return;
      case "placeholder": {
        if (slot !== undefined) this.segmentPlaceholderSlots.add(slot);
        this.placeholderBlocks.add(at);
        this.placeholderOf.set(b.of, Math.max(seq, this.placeholderOf.get(b.of) ?? 0));
        // A whole slot's confirmation holds back its slot's blocks up to its `upto`, which may
        // come after it (the confirming operation's later events).
        const whole = this.slotConfirmed.get(b.of);
        if (b.of < seq && whole !== undefined) {
          if (!covers(whole, waiting))
            throw this.atBlock(at, `the block is not among what the deletion at ${b.of} holds`);
          return;
        }
        // A deletion lists blocks of its own (the impact summary, 03-deletion «Content derived from source data»):
        // a placeholder may name the event it is in, settled by `resolves` below.
        if (b.of < seq) throw this.atBlock(at, "a placeholder of a deletion before it");
        add(this.awaitingConfirmation, b.of, at, waiting);
        return;
      }
    }
  }

  /**
   * What this event settles of the blocks waiting for it: a tombstone, a confirmed deletion; and
   * what it is of a deletion, for the blocks and the manifests after it.
   */
  private resolves(seq: Seq, type: unknown, blocks: readonly ExportedBlock[], slot: unknown): void {
    const positions = blocks.find((b) => b.path === "positions");
    const listed = positions?.state === "present" ? tombstonePositions(positions.value) : undefined;
    const target = blocks.find((b) => b.path === "target");
    const t = target?.state === "present" && isObj(target.value) ? target.value : undefined;
    const deletion = typeof t?.["deletion"] === "string" ? t["deletion"] : undefined;
    const slotOf = typeof slot === "string" ? slot : undefined;
    const whole: SlotEvent | undefined =
      deletion !== undefined && isSeq(t?.["upto"])
        ? { deletion, slot: slotOf, upto: t["upto"] }
        : undefined;
    if (type === "deletion.confirmed") {
      this.confirmationSlot.set(seq, slotOf);
      if (whole !== undefined) {
        this.slotConfirmed.set(seq, whole);
        this.slotConfirmedBy.set(whole.deletion, { ...whole, seq });
      } else if (deletion !== undefined) {
        this.sourceConfirmed.set(seq, { deletion, listed: listed ?? new Set() });
      }
    }
    if (type === "deletion.executed" && whole !== undefined) {
      this.slotTombstone.set(seq, whole);
      this.slotTombstoneBy.set(whole.deletion, seq);
      this.segmentTombstones.add(whole.deletion);
    } else if (type === "deletion.executed" && deletion !== undefined) {
      this.sourceExecuted.add(deletion);
    }
    if (type === "deletion.cancelled" && deletion !== undefined) this.cancelled.add(deletion);
    for (const [waiting, by] of [
      [this.awaitingTombstone, "deletion.executed"],
      [this.awaitingConfirmation, "deletion.confirmed"],
    ] as const) {
      const blocksHere = waiting.get(seq);
      if (blocksHere === undefined) continue;
      for (const [at, b] of blocksHere) {
        const ok =
          type === by && (whole !== undefined ? covers(whole, b) : listed?.has(at) === true);
        if (!ok) {
          throw this.atBlock(
            at,
            whole !== undefined
              ? `the block is not among what the slot deletion at ${seq} holds`
              : `the block is not among the positions of a ${by} at ${seq}`,
          );
        }
      }
      waiting.delete(seq);
    }
  }

  private atBlock(at: string | undefined, message: string): ImportRejected {
    const i = at?.indexOf("/") ?? -1;
    return at === undefined || i < 0
      ? this.reject("checksum_mismatch", message)
      : this.reject("checksum_mismatch", message, {
          seq: Number(at.slice(0, i)),
          path: at.slice(i + 1),
        });
  }

  /** A position to report: the path only when the type's vocabulary has it (no file content). */
  private at(seq: Seq, type: unknown, path: string): { readonly seq: Seq; readonly path?: string } {
    return typeof type === "string" && matchPath(type, path) !== undefined
      ? { seq, path }
      : { seq };
  }

  private reject(
    reason: ImportRejection,
    message: string,
    at: { readonly seq?: Seq; readonly path?: string; readonly kind?: UnsupportedFormatKind } = {},
  ): ImportRejected {
    return new ImportRejected(reason, message, at);
  }
}

function add(m: Map<Seq, Map<string, Waiting>>, k: Seq, at: string, w: Waiting): void {
  const s = m.get(k) ?? new Map<string, Waiting>();
  s.set(at, w);
  m.set(k, s);
}

/** Whether a whole slot's deletion holds the block: a data block of its slot up to its `upto`. */
const covers = (d: SlotEvent, b: Waiting): boolean =>
  d.slot !== undefined && b.slot === d.slot && b.seq <= d.upto && !b.meta;
