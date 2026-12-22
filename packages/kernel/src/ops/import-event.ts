// The import's event (docs/zh-CN/spec/02-architecture.md §8 «Format versions, export, import and restore» step ③;
// 09-event-format §5.2 `tenant.imported`): appended at the end of the imported log in the staging
// storage, after the last imported event, and applied in the same transaction.
//
// Its actor is the importing user, whom it registers; it carries no `ctx`, `task` or request key.
// A new node ID names the events after it (§2.2); the restore count is the export's plus one, so
// item versions and `ver`s given out before the import are told apart (03-data-model/03-deletion.md
// «Restore count»); `imported_upto` is the last imported event, the import point. The manifest is outside
// input: its restore count must be a non-negative integer below 2^31 − 1 (the count plus one is
// stored as a 32-bit integer) and equal to the imported log's own current restore count, or the
// manifest does not describe the log it came with and nothing is appended. The import ID is not
// in the event.
//
// Then, for each deletion the file holds as placeholders (`placeholders`, ascending), its tombstone
// (`deletion.executed`, trigger `import`, reason `import_placeholder`; 09-event-format §5.2,
// 03-deletion «After deletion»), placed after the event: the deletion is carried out at the target, its
// content never having come, and cannot be cancelled there. Which deletions are placeholders is
// judged by the file's blocks (09 §5.2, `ExportFileReader`), not by the manifest's
// `pending_deletions`: segments may differ (§8), and the manifest is under no checksum. A file that
// includes the pending content imports, its deletions still pending. A whole slot's deletion held as
// placeholders is refused here (`replay_failed`, `kind` `pending_deletion_placeholder`, saying what
// to do instead), before ④, the tenant left empty: its tombstone is not in this version. One held
// with its content, pending in the imported log, is refused here too (`ImportNotInThisVersion`): this
// version can neither cancel nor carry it out; so is any whole slot's deletion while the anchor
// stores refuse its entry, which the next opening would have to add.

import type {
  ExportManifest,
  Instant,
  NodeId,
  Seq,
  TenantId,
  UserId,
} from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { appendOperation, forgetRestores, ImportRejected, readTail } from "../log/index.ts";
import { slotDeletionEntriesAccepted } from "../store/anchor-slot-entries.ts";
import { STORAGE_FORMAT_VERSION } from "../store/format-v1.ts";
import type { TenantStore, Tx } from "../store/ports.ts";
import { restorePoint } from "../store/restore-point.ts";
import { WriteError } from "../write/errors.ts";
import { appendTombstone } from "./deletion-execute.ts";
import { OpsError } from "./errors.ts";
import { newNodeId } from "./ids.ts";

export interface ImportEventInput {
  /** The importing user, registered by the event. */
  readonly user: UserId;
  /** The target tenant: the current tenant ID from the event on. */
  readonly tenant: TenantId;
  /** The first segment's manifest. */
  readonly manifest: ExportManifest;
  /**
   * The `deletion.confirmed` whose content the file holds as placeholders
   * ({@link StagedImport.placeholders}); none when not given.
   */
  readonly placeholders?: readonly Seq[];
  readonly now: Instant;
  /** For tests: the node ID the event takes. */
  readonly node?: NodeId;
}

export interface ImportEventResult {
  readonly seq: Seq;
  readonly importedUpto: Seq;
  readonly restoreCount: number;
  readonly node_id: NodeId;
}

/** The largest restore count a manifest may give: the import's, one more, still fits INTEGER. */
export const MAX_MANIFEST_RESTORE_COUNT = 2 ** 31 - 2;

/**
 * Why the import's event was not appended. Codes are stable; the message gives no content.
 * - `manifest_restore_count`: the manifest's restore count is not a non-negative integer up to
 *   {@link MAX_MANIFEST_RESTORE_COUNT}, or not the imported log's own current restore count.
 */
export type ImportEventErrorCode = "manifest_restore_count";

export class ImportEventError extends Error {
  readonly code: ImportEventErrorCode;
  constructor(code: ImportEventErrorCode, message: string) {
    super(message);
    this.name = "ImportEventError";
    this.code = code;
  }
}

/**
 * A whole slot's deletion this version cannot take in an import, refused at step ③, before ④, the
 * tenant left empty (`not_in_this_version`, `not_implemented`): one the imported log has pending (its
 * pending content included in the file), which this version can neither cancel nor carry out; and,
 * while the anchor stores refuse a whole slot's entry, any one at all, whose entry the next opening
 * could not add. `seq`: its confirmation.
 */
export class ImportNotInThisVersion extends Error {
  readonly seq: Seq;
  constructor(seq: Seq, pending: boolean) {
    super(
      pending
        ? "the export holds a whole slot's deletion in its grace period, which this version can neither cancel nor carry out: export again once the deletion has been carried out or cancelled"
        : "the export holds a whole slot's deletion, which this version cannot import",
    );
    this.name = "ImportNotInThisVersion";
    this.seq = seq;
  }
}

/**
 * Appends, in `tx`, the import tombstone of the whole slot's deletion confirmed at `input.confirmed`,
 * which the file holds as placeholders (09-event-format «tenant.imported», «Deleting a whole slot»;
 * 03-deletion "Import into an empty tenant"), and applies it; returns its `seq`. Not built yet:
 * `not_in_this_version` (`operation`, `import`); unreachable until step 6 opens the import's judgement
 * of a whole slot's deletion (the register's acceptance of such entries stays closed until step 7), as `appendImportEvent` refuses such a
 * file before it appends anything (`replay_failed`, `kind` `pending_deletion_placeholder`).
 *
 * Called by `appendImportEvent` after `tenant.imported`, with the privacy deletions' import
 * tombstones, all in ascending order of their confirmations' `seq`, for each `placeholders` entry that
 * is a whole slot's confirmation. `deletion.executed` at `v` = 2, `system`, `trigger: "import"`,
 * `target.reason: "import_placeholder"`, everything from the event headers and metadata blocks of the
 * imported log, nothing from the slot's data blocks (its events were not applied): `upto` and
 * `max_ids` copied from the confirmation event, `confirmed` its `seq` and `target.due_at`, and one
 * `deletions/<k>` for each deletion the confirmation's `deletions` lists, its kind copied, its
 * confirmation `seq` and due time from its own confirmation event, `cancelled` when the imported log
 * cancels it and `executed` otherwise. Applied as a due tombstone is, on a slot whose events were not
 * applied: the deletions table holds the deletion and each listed one in the state it lists, and the
 * numbering floor and the used `slot_id` are recorded. The deletion cannot be cancelled at the
 * target. The register is not written here: `finishImport` (step ⑥) builds it from the log, where
 * these deletions are no longer pending.
 */
export async function appendSlotPlaceholderTombstone(
  _tx: Tx,
  _input: {
    /** The `seq` of the whole slot's `deletion.confirmed`. */
    readonly confirmed: Seq;
    readonly now: Instant;
  },
): Promise<Seq> {
  throw new WriteError("not_in_this_version", "import is not in this version", {
    reason: "operation",
    operation: "import",
  });
}

/**
 * Appends and applies `tenant.imported` after the last event of the imported log in `staging`.
 * The staging log must end where the manifest says (`upto`, its header hashing to `upto_hash`),
 * whatever its last event is: an export of a tenant that was imported may end in that import's
 * event. Anything else is `internal`, nothing appended: step ③ runs once on a staging storage of
 * its own (§8 «Re-entry»: a crash before ⑤ discards it, after ⑤ only ⑥ runs).
 */
export async function appendImportEvent(
  staging: TenantStore,
  o: ImportEventInput,
): Promise<ImportEventResult> {
  const node_id = o.node ?? newNodeId();
  const given: unknown = o.manifest.restore_count;
  if (
    typeof given !== "number" ||
    !Number.isInteger(given) ||
    given < 0 ||
    given > MAX_MANIFEST_RESTORE_COUNT
  ) {
    throw new ImportEventError(
      "manifest_restore_count",
      "the manifest's restore count is not a non-negative integer in range",
    );
  }
  const restoreCount = given + 1;
  // The restore count changes under this store: what effects noted of it is read again.
  forgetRestores(staging);
  return staging.write(async (tx) => {
    const tail = await readTail(tx);
    if (tail === undefined) {
      throw new OpsError(
        "internal",
        "appendImportEvent: the staging storage holds no imported log",
      );
    }
    if (tail.seq !== o.manifest.upto || tail.hash !== o.manifest.upto_hash) {
      throw new OpsError(
        "internal",
        "appendImportEvent: the staging log does not end at the manifest's upto",
      );
    }
    const latest = await restorePoint(tx);
    if (latest.restoreCount !== given) {
      throw new ImportEventError(
        "manifest_restore_count",
        `the manifest's restore count is not the imported log's own (${latest.restoreCount})`,
      );
    }
    // The deletions the tombstones below carry out, as the replayed log has them: pending, by
    // source. A whole slot's is refused.
    const held: { seq: Seq; id: string }[] = [];
    for (const placeholder of [...(o.placeholders ?? [])].sort((x, y) => x - y)) {
      // A whole slot's confirmation names its `upto` (09 §5.9 «Deleting a whole slot»); its slot's events
      // are not applied at import, so the deletions table does not hold it.
      const target = (
        await tx.query<{ body: string | null }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
          [placeholder],
        )
      ).rows[0]?.body;
      const whole = target != null && (JSON.parse(target) as { upto?: unknown }).upto !== undefined;
      const d = (
        await tx.query<{ id: string; kind: string; state: string }>(
          "SELECT id, kind, state FROM deletions WHERE confirmed_seq = $1",
          [placeholder],
        )
      ).rows[0];
      if (whole || d?.kind === "slot") {
        throw new ImportRejected(
          "replay_failed",
          "the export holds a whole slot's deletion in its grace period as placeholders, which this version cannot import: export again once the deletion has been carried out, or export with the pending content included (include_pending_deletion; the CLI's --include-pending-deletion)",
          { seq: placeholder, kind: "pending_deletion_placeholder" },
        );
      }
      if (d === undefined || d.state !== "pending") {
        throw new OpsError(
          "internal",
          `appendImportEvent: the deletion confirmed at ${placeholder} is not pending in the imported log`,
        );
      }
      held.push({ seq: placeholder, id: d.id });
    }
    // A whole slot's deletion pending in the imported log, its content included: refused, as its
    // placeholders are above (whatever the anchor stores accept of its entry).
    const slotPending = await tx.query<{ confirmed_seq: unknown }>(
      "SELECT confirmed_seq FROM deletions WHERE kind = 'slot' AND state = 'pending' ORDER BY confirmed_seq LIMIT 1",
    );
    const first = slotPending.rows[0];
    if (first !== undefined)
      throw new ImportNotInThisVersion(Number(first.confirmed_seq) as Seq, true);
    // Any whole slot's deletion at all (executed or cancelled too) while the anchor stores refuse
    // its entry (../store/anchor-slot-entries.ts): the opening after the import would have to add
    // that entry from the log (03-deletion «The deletion register», "No register entry" rows), and
    // could not. Refused while nothing is committed; lifted with the entries' acceptance.
    if (!slotDeletionEntriesAccepted()) {
      const any = await tx.query<{ confirmed_seq: unknown }>(
        "SELECT confirmed_seq FROM deletions WHERE kind = 'slot' ORDER BY confirmed_seq LIMIT 1",
      );
      const row = any.rows[0];
      if (row !== undefined)
        throw new ImportNotInThisVersion(Number(row.confirmed_seq) as Seq, false);
    }
    const op = await appendOperation(tx, {
      actor: o.user,
      now: o.now,
      events: [
        {
          type: "tenant.imported",
          node_id,
          restore_count: restoreCount,
          imported_upto: tail.seq,
          blocks: {
            tenant: {
              tenant_id: o.tenant,
              previous_tenant_id: o.manifest.tenant_id,
              storage_format: STORAGE_FORMAT_VERSION,
              event_format: 1,
            },
            user: { principal: o.user, kind: "user" },
            export: {
              exported_at: o.manifest.exported_at,
              pending_deletions: o.manifest.pending_deletions,
            },
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
    for (const d of held) {
      await appendTombstone(tx, {
        id: d.id,
        now: o.now,
        why: { reason: "import_placeholder", trigger: "import" },
      });
    }
    return { seq: op.op, importedUpto: tail.seq, restoreCount, node_id };
  });
}
