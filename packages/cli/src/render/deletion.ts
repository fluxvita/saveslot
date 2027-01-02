// The text of `saveslot delete` (docs/zh-CN/spec/06-cli.md §4.6, §5.3; 03-data-model/03-deletion
// «What the preview and the receipt must state»): the preview with its totals first, each row's result and what it rests
// on, the writes that will take effect (always, "(none)" when none), the writes that will become
// awaiting confirmation, the items superseded, what is not deleted; and the receipt, with the
// deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. Stored
// values and names go inside the boundary.

import {
  DECISIONS,
  DELETION_ROW_RESULTS,
  type DeleteResult,
  type DeletionPreviewResult,
  ITEM_TYPES,
  NOT_DELETED_KINDS,
  RETAINED_METADATA,
  type ResolveResult,
  SLOT_NOT_DELETED_KINDS,
  type SlotDeleteResult,
  type SlotDeletionPreviewResult,
  type SlotsCancelDeletionResult,
  type SlotsDeletionStatusResult,
  type SlotsListDeletionsResult,
} from "@fluxvita/saveslot-client";
import { TEXTS } from "../texts.ts";
import { artifactsReferencing, sharedWith } from "./artifacts.ts";
import {
  cancelSooner,
  cancelWhen,
  deletionStateLine,
  deletionsDue,
  impactOf,
  premiseAffectedLines,
} from "./pending.ts";
import { warningsAndNotices } from "./results.ts";
import {
  code,
  confirmHandle,
  handle,
  join,
  type Line,
  name,
  num,
  type Part,
  t,
  time,
  untrusted,
  words,
} from "./text.ts";
import {
  actorOf,
  arr,
  count,
  fieldOf,
  fieldValue,
  idOf,
  int,
  isObj,
  namedValues,
  obj,
  op,
  periodOf,
  type R,
  rowCount,
  str,
  tableOf,
  targetOf,
} from "./values.ts";

const ROW_RESULTS: ReadonlySet<string> = new Set<string>(DELETION_ROW_RESULTS);
const TYPES: ReadonlySet<string> = new Set<string>(ITEM_TYPES);
const NOT_DELETED: ReadonlySet<string> = new Set<string>(NOT_DELETED_KINDS);
const RETAINED: ReadonlySet<string> = new Set<string>(RETAINED_METADATA);
const DECISION: ReadonlySet<string> = new Set<string>(DECISIONS);

const sources = (n: number): Part[] => (n === 1 ? t`1 source` : t`${num(n)} sources`);
const derived = (n: number): Part[] => (n === 1 ? t`1 derived value` : t`${num(n)} derived values`);
const writes = (n: number): Part[] => (n === 1 ? t`1 write` : t`${num(n)} writes`);
const casesOfValues = (n: number): Part[] =>
  t`${num(n)} ${n === 1 ? t`case` : t`cases`} of values not deleted`;
const totalOf = (r: R, k: string): number => int(obj(r["totals"])[k]) ?? 0;

/** A list's count beyond the entries it gives (each list gives at most 50, with its total). */
function moreOf(r: R, list: string, totalKey = `${list}_total`): Part[] {
  const total = int(r[totalKey]);
  const shown = arr(r[list]).length;
  return total !== undefined && total > shown ? t` (${num(total - shown)} more not listed)` : [];
}

/** How a row's result is said (04-contract-types `DeletionRowResult.result`). */
const RESULT_WORDS: ReadonlyMap<string, Part[]> = new Map([
  ["kept_fields_cleared", t`kept, some fields cleared`],
  ["fields_reverted", t`kept, some fields go back to an earlier value`],
  ["resegmented", t`kept, its periods change`],
  ["sources_changed", t`kept, its values unchanged: only what they rest on changes`],
]);

/** A row there only after the deletion (`absent_before`): not kept, as it was not there. */
const BACK = t`comes back: it did not exist before the deletion, and does after it (what revoked it no longer applies, or a field it lacks was made optional since, for example)`;
/** Where the rows' details are left out, whether the row was there before is not said either. */
const REVERTED = t`some fields go back to an earlier value`;

/**
 * A row's or entity's result and the grounds for it (03-deletion «What the preview and the receipt must state»): a whole
 * row deleted names the required fields only the deleted sources give; a kept one, what it is
 * after and which writes still give each required field. With `ver`, the receipt's new version.
 */
function rowLines(row: R, detailsOmitted = false): Line[] {
  const head = targetOf(row["target"]);
  const ver =
    str(row["ver"]) !== undefined
      ? t` · ver ${idOf(row["ver"])}`
      : row["ver_unknown"] === true
        ? t` · the repeated receipt cannot tell its version after the deletion, or whether it was there: read it again before using it`
        : [];
  const basis = Object.entries(obj(row["basis"]));
  const result = row["result"];
  const out: Line[] = [];
  if (result === "deleted") {
    const only = basis.filter(([, v]) => arr(v).length === 0).map(([f]) => fieldOf(f));
    const why =
      only.length > 0
        ? t`: ${join(only, t`, `)} ${only.length === 1 ? t`comes` : t`come`} only from what is deleted`
        : [];
    return [t`${head} whole row deleted${why}${ver}`];
  }
  if (result === undefined) return [t`${head}${ver}`];
  // The rows' details left out (a repeated receipt, rebuilt from the event): no `after` says
  // nothing of whether the row exists, so neither "kept" nor "stays revoked" (#1142).
  if (result === "sources_changed" && row["after"] === undefined && detailsOmitted) {
    return [t`${head} only its sources change${ver}`];
  }
  // `sources_changed` and no `after`: the row does not exist after the deletion, nor before (else
  // it would be deleted): it stays revoked (04-contract-types `DeletionRowResult.after`). What the
  // deleted sources gave it goes with them; nothing after, nothing it rests on.
  if (result === "sources_changed" && row["after"] === undefined) {
    return [
      t`${head} stays revoked: what the deleted sources gave it is removed from its history${ver}`,
    ];
  }
  out.push(
    row["absent_before"] === true
      ? t`${head} ${BACK}${ver}`
      : result === "fields_reverted" && detailsOmitted
        ? t`${head} ${REVERTED}${ver}`
        : t`${head} ${RESULT_WORDS.get(String(result)) ?? code(String(result), ROW_RESULTS)}${ver}`,
  );
  const cleared = arr(row["cleared"]);
  if (cleared.length > 0) out.push(t`  cleared: ${join(cleared.map(fieldOf), t`, `)}`);
  const back = Object.entries(obj(row["reverted_to"])).flatMap(([f, v]) =>
    arr(v).map((e) => [f, obj(e)] as const),
  );
  for (const [f, x] of back) {
    const from = isObj(x["schema_const"])
      ? t`the constant filled in at schema version ${count(x["schema_const"]["sv"])}`
      : t`the value of ${op(x["from_seq"])}`;
    const period = isObj(x["valid"]) ? t` ${periodOf(x["valid"])}` : [];
    out.push(
      x["reason"] === "revoke_removed"
        ? t`  ${fieldOf(f)}${period} is ${fieldValue(x["value"])} again (${from}): the revoke there no longer applies`
        : t`  ${fieldOf(f)}${period} goes back to ${fieldValue(x["value"])} (${from})${x["reason"] === "revert_source_removed" ? t`: what an undo had written back there is deleted` : []}`,
    );
  }
  const more = (int(row["reverted_to_total"]) ?? 0) - back.length;
  if (more > 0) {
    out.push(
      t`  and ${num(more)} more periods go back to an earlier value or have one again, not listed`,
    );
  }
  const after = obj(row["after"]);
  if (isObj(after["values"])) out.push(t`  after: ${namedValues(after["values"])}`);
  for (const s of arr(after["spans"])) {
    const sp = obj(s);
    out.push(
      t`  after, ${periodOf(sp)}: ${sp["values"] === null ? t`no value` : namedValues(sp["values"])}`,
    );
  }
  const kept = basis.filter(([, v]) => arr(v).length > 0);
  if (kept.length > 0) {
    out.push(
      t`  still given by: ${join(
        kept.map(
          ([f, v]) =>
            t`${fieldOf(f)} ${join(
              arr(v).map((x) => op(x)),
              t`, `,
            )}`,
        ),
        t`; `,
      )}`,
    );
  }
  const again = arr(row["gaps_closed"]);
  const hidden = (int(row["gaps_closed_total"]) ?? 0) - again.length;
  if (again.length > 0) {
    out.push(
      t`  the values for this period will reappear: ${join(again.map(periodOf), t`, `)}${hidden > 0 ? t` (${num(hidden)} more not listed)` : []}`,
    );
  }
  for (const g of arr(row["gaps_opened"])) {
    const x = obj(g);
    out.push(
      x["cause"] === "revocation_extended"
        ? t`  ${periodOf(x["valid"])} will have no value: a revoke extends over it, and the writes there do not give every required field`
        : t`  ${periodOf(x["valid"])} will have no value: a required field has nothing left there`,
    );
  }
  for (const c of arr(row["co_evidence"])) {
    const x = obj(c);
    out.push(
      t`  the same write ${op(x["seq"])} has other evidence (${join(
        arr(x["sources"]).map((x) => [idOf(x)]),
        t`, `,
      )}): corroborate ${join(arr(x["fields"]).map(fieldOf), t`, `)} by field with it before deleting`,
    );
  }
  if (row["external_key_removed"] === true) {
    out.push(t`  this row will lose its external key: a later sync of the same record adds a row`);
  }
  if (isObj(row["external_key_frozen"])) {
    const also = arr(row["external_key_frozen"]["also_by"]);
    out.push(
      t`  this row's external key is frozen: it cannot be transferred, and syncs by it are skipped${
        also.length > 0
          ? t`; it stays frozen until ${join(
              also.map((x) => [idOf(x)]),
              t`, `,
            )} ${also.length === 1 ? t`is` : t`are`} carried out or cancelled`
          : []
      }`,
    );
  }
  return out;
}

/** What is not deleted (04-contract-types `not_deleted`), in one line. */
const NOT_DELETED_WORDS: ReadonlyMap<string, Part[]> = new Map([
  ["external_file", t`the files themselves, kept outside SaveSlot`],
  ["schema_text", t`the enum values and descriptions in the schema`],
  [
    "retained_metadata",
    t`the metadata kept after deletion (that a row once existed, and by whom it was written how many times)`,
  ],
  ["connection_names", t`the names of connection instances`],
  [
    "operation_labels",
    t`the task labels and idempotency keys of operations without sources (a schema draft, a confirmed deletion)`,
  ],
]);

/** The metadata a deletion keeps (04-contract-types `DeleteResult.retained_metadata`). */
const RETAINED_WORDS: ReadonlyMap<string, Part[]> = new Map([
  ["event_headers", t`each operation's header (when, which operation)`],
  ["row_existence", t`which rows existed`],
  ["actors_and_intents", t`who did what with which intent`],
]);

/** Why values are no longer read on a stretch (04-contract-types `now_shorter[].lost[].reason`). */
const SHORTER_WORDS: ReadonlyMap<string, Part[]> = new Map([
  ["end_recomputed", t`their write gave no end, and now ends earlier`],
  ["no_required_value", t`a field the row needs has no value there any more`],
  ["revoked", t`a revoke now reaches there`],
  ["covered", t`another write now reaches there`],
  ["undone", t`an undo leaves the field without a value there`],
  ["undecided", t`their write waits for a decision again`],
  ["closed_with_item", t`their write conflicts there, and its item is closed already`],
  ["constant_deleted", t`the schema's constant goes with the values it was filled beside`],
  ["judged_again", t`their write no longer applies there`],
]);

/**
 * The sections a preview and a receipt both give, after the rows (06 §5.3): the writes that will
 * take effect on a line of their own, "(none)" when there are none, so that the person knows it was
 * looked at; the writes that will become awaiting confirmation; the items superseded; the rows that
 * rest on changed values; the rows still referring to a row deleted whole; the sources left with
 * nothing to support; what is not deleted; the local service's deferred erasure.
 */
function sections(r: R, receipt: boolean): Line[] {
  const out: Line[] = [];
  const effective = arr(r["now_effective"]);
  const effectiveTotal = int(r["now_effective_total"]);
  if (r["replayed"] === true && effective.length === 0 && effectiveTotal !== 0) {
    // Rebuilt from the log, which does not keep the list: not none (04-contract section 14).
    out.push(
      effectiveTotal !== undefined
        ? t`${writes(effectiveTotal)} that ${effectiveTotal === 1 ? t`was` : t`were`} not in effect took effect; a repeated receipt does not list ${effectiveTotal === 1 ? t`it` : t`them`}`
        : t`Which writes that were not in effect took effect is not given in this repeated receipt`,
    );
  } else {
    out.push(
      receipt
        ? t`These writes were not in effect and took effect${moreOf(r, "now_effective")}:`
        : t`These writes were not in effect and will take effect${moreOf(r, "now_effective")}:`,
    );
    if (effective.length === 0) out.push(t`  (none)`);
  }
  for (const e of effective) {
    const x = obj(e);
    const period = isObj(x["valid"]) ? t` · ${periodOf(x["valid"])}` : [];
    const item =
      x["item_becomes"] === "open"
        ? t`its item ${idOf(x["item"])} stays open`
        : t`its item ${idOf(x["item"])} is superseded`;
    out.push(
      t`  ${op(x["seq"])} ${targetOf(x["target"])}: ${namedValues(x["fields"])}${period} · ${item}`,
    );
  }
  const awaiting = arr(r["now_awaiting"]);
  if (awaiting.length > 0) {
    out.push(
      receipt
        ? t`These writes became awaiting confirmation${moreOf(r, "now_awaiting")}; each waits for a decision (saveslot pending show <pi_…>):`
        : t`These writes will become awaiting confirmation${moreOf(r, "now_awaiting")}:`,
    );
    for (const e of awaiting) {
      const x = obj(e);
      if (receipt) {
        const item = obj(x["item"]);
        out.push(
          t`  ${op(x["seq"])} ${targetOf(x["target"])} · item ${idOf(item["id"])} (version ${idOf(item["item_ver"])})`,
        );
      } else {
        const period = isObj(x["valid"]) ? t` · ${periodOf(x["valid"])}` : [];
        out.push(
          t`  ${op(x["seq"])} ${targetOf(x["target"])}: ${namedValues(x["fields"])}${period} · now in item ${idOf(x["from_item"])}`,
        );
      }
      if (r["replayed"] === true && x["impact"] === undefined) {
        out.push(
          t`    what confirming it would change is not given in this repeated receipt: saveslot pending show ${idOf(obj(x["item"])["id"])}`,
        );
      } else out.push(...impactOf(x["impact"], false));
    }
  }
  // The undos, revokes and resolutions a connection made under `undo_revoke_others:
  // user_confirms` that remove other writers' values once the deletion is carried out (05 §6;
  // 04-contract-types `now_removes_others`): they take effect as recorded, unconfirmed.
  const removes = arr(r["now_removes_others"]);
  if (removes.length > 0) {
    out.push(
      receipt
        ? t`These undos, revokes and resolutions a connection made now remove values other writers gave; they took effect as recorded, unconfirmed${moreOf(r, "now_removes_others")}:`
        : t`These undos, revokes and resolutions a connection made will remove values other writers gave; they take effect as recorded, unconfirmed${moreOf(r, "now_removes_others")}:`,
    );
    for (const e of removes) {
      const x = obj(e);
      const by =
        x["item"] !== undefined
          ? t` (${idOf(x["item"])} ${code(String(x["decision"] ?? ""), DECISION)})`
          : [];
      out.push(
        t`  ${op(x["seq"])}${by} ${targetOf(x["target"])}: removes what ${join(arr(x["writers"]).map(actorOf), t`, `)} wrote`,
      );
    }
  }
  // The values of writes not deleted that are read on fewer days (04-contract-types `now_shorter`).
  const shorter = arr(r["now_shorter"]);
  if (shorter.length > 0) {
    const total = int(r["now_shorter_total"]) ?? shorter.length;
    const listed = total > shorter.length ? t` (the first ${num(shorter.length)} listed)` : [];
    out.push(
      receipt
        ? t`${casesOfValues(total)} that are now read on fewer days${listed}:`
        : t`${casesOfValues(total)} that will be read on fewer days${listed}:`,
    );
    for (const e of shorter) {
      const x = obj(e);
      const by = isObj(x["schema_const"]) ? t`the schema's constant` : t`${op(x["from_seq"])}`;
      const lost = arr(x["lost"]).map((l) => {
        const reason = SHORTER_WORDS.get(String(obj(l)["reason"] ?? ""));
        return t`${periodOf(obj(l)["valid"])}${reason === undefined ? [] : t` (${reason})`}`;
      });
      const after = arr(x["after"]);
      const left =
        after.length === 0
          ? t`read on no day any more`
          : t`still read ${join(after.map(periodOf), t`, `)}`;
      out.push(
        t`  ${by} ${targetOf(x["target"])}: ${namedValues(x["fields"])} · not read ${join(lost, t`; `)} · ${left}`,
      );
    }
  }
  // Values, and stretches without one, that stand and that a choice made in a conflict covers only
  // after the deletion
  // (04-contract-types `now_overridden`): each stretch with its value before and after.
  const overridden = arr(r["now_overridden"]);
  if (overridden.length > 0) {
    out.push(
      receipt
        ? t`A choice made in a conflict now covers what stood here:`
        : t`A choice made in a conflict will cover what stands here now:`,
    );
    for (const e of overridden) {
      const x = obj(e);
      const field = String(x["field"] ?? "");
      const period = isObj(x["valid"]) ? t` · ${periodOf(x["valid"])}` : [];
      out.push(
        t`  ${op(x["seq"])} ${targetOf(x["target"])}: ${namedValues({ [field]: x["before"] })} → ${namedValues({ [field]: x["after"] })}${period} · ${op(x["by"])} ${code(String(x["decision"] ?? ""), DECISION)}`,
      );
    }
  }
  const erased = arr(r["history_erased"]);
  if (erased.length > 0) {
    out.push(
      t`Once the deletion is carried out, what these rows were from the operation named to the confirmation can no longer be read, fields not deleted included${moreOf(r, "history_erased")}:`,
    );
    for (const e of erased) {
      const x = obj(e);
      const kept = x["values_unchanged"] === true ? t` (its values do not change)` : [];
      out.push(t`  ${targetOf(x["target"])} from ${op(x["from"])}${kept}`);
    }
    if ((int(r["history_erased_total"]) ?? 0) > erased.length) {
      const tables = arr(r["history_erased_tables"]).map(obj);
      out.push(
        t`  all of them by table: ${join(
          tables.map((x) => t`${targetOf(x)} ${count(x["count"])}`),
          t`, `,
        )}`,
      );
    }
  }
  const superseded = arr(r["superseded"]);
  if (superseded.length > 0) {
    out.push(
      receipt
        ? t`Items superseded by the deletion${moreOf(r, "superseded")}:`
        : t`Items the deletion will supersede${moreOf(r, "superseded")}:`,
    );
    for (const s of superseded) {
      const x = obj(s);
      out.push(t`  ${idOf(x["item"])} ${code(String(x["type"] ?? ""), TYPES)}`);
    }
  }
  for (const g of arr(r["group_keys_cleared"])) {
    const x = obj(g);
    out.push(
      t`Group keys cleared with their emptied groups: ${tableOf(x["table"])} ${count(x["count"])}`,
    );
  }
  if (isObj(r["premise_affected"])) {
    const a = r["premise_affected"];
    const n = int(a["count"]) ?? 0;
    if (n > 0) {
      const listed = arr(a["rows"]).map((x) => targetOf(obj(x)["target"]));
      out.push(
        t`${rowCount(n)} ${receipt ? t`took` : t`take`} a changed value as a premise and ${receipt ? t`now carry` : t`will carry`} "premise changed", not deleted${listed.length > 0 ? t`: ${join(listed, t`, `)}` : []}`,
      );
    }
  }
  const dangling = arr(r["dangling_refs"]);
  if (dangling.length > 0) {
    out.push(
      t`Rows still referring to a row deleted whole, left as they are${moreOf(r, "dangling_refs")}:`,
    );
    for (const d of dangling) {
      const x = obj(d);
      out.push(t`  ${targetOf(x["target"])} ${fieldOf(x["field"])} → ${targetOf(x["to"])}`);
    }
  }
  const orphaned = arr(r["orphaned_sources"]);
  if (orphaned.length > 0) {
    out.push(
      t`Sources kept that will support nothing after the deletion${moreOf(r, "orphaned_sources")}: ${join(
        orphaned.map((x) => [idOf(x)]),
        t`, `,
      )}`,
    );
  }
  // A receipt gives the metadata kept on a line of its own ("Kept after the deletion"): not said
  // twice (#1142).
  const keptOwn = receipt && arr(r["retained_metadata"]).length > 0;
  const notDeleted = arr(r["not_deleted"])
    .filter((x) => !(keptOwn && obj(x)["kind"] === "retained_metadata"))
    .map((x) => {
      const n = obj(x);
      const files = arr(n["sources"]);
      const what = NOT_DELETED_WORDS.get(String(n["kind"])) ?? [
        code(String(n["kind"] ?? ""), NOT_DELETED),
      ];
      return files.length > 0
        ? t`${what} (${join(
            files.map((x) => [idOf(x)]),
            t`, `,
          )})`
        : what;
    });
  if (notDeleted.length > 0) out.push(t`Will not be deleted: ${join(notDeleted, t`; `)}`);
  if (r["local_deferred"] === true) {
    out.push(
      t`Local service: if SaveSlot is not running when the time comes, the physical erasure is carried out at the next start; old copies in system-level backups such as Time Machine are not managed by SaveSlot`,
    );
  }
  return out;
}

/** The totals line a preview begins with (06 §5.3). */
const totalsLine = (r: R): Line =>
  t`Will delete ${sources(totalOf(r, "sources"))}, affecting ${rowCount(totalOf(r, "rows"))}, recomputing ${derived(totalOf(r, "derived"))}`;

/**
 * The preview (06 §5.3), totals first; with `handle`, the line that says how to carry it out with
 * its `dc_` (`saveslot deletion preview`).
 */
export function deletionPreview(p: DeletionPreviewResult, o: { handle: boolean }): Line[] {
  const r = p as unknown as R;
  const out: Line[] = [totalsLine(r)];
  for (const row of arr(r["rows"])) out.push(...rowLines(obj(row)));
  const more = moreOf(r, "rows", "total");
  if (more.length > 0) out.push(t`Rows${more}`);
  out.push(
    ...sections(r, false),
    ...artifactsReferencing([words(TEXTS.deletionArtifacts)], arr(r["affected_artifacts"])),
    ...warningsAndNotices(p),
  );
  // An older service does not give it.
  if (r["grace_until"] !== undefined) {
    out.push(
      t`If confirmed now, it ${cancelWhen(r, r["grace_until"])}. ${words(TEXTS.cancelBeforeWriting)}`,
      ...cancelSooner(r),
    );
  }
  if (o.handle) {
    out.push(
      t`To delete: saveslot deletion apply ${confirmHandle(String(r["confirm"] ?? ""))} (valid until ${time(String(r["confirm_expires_at"] ?? ""))})`,
    );
  }
  return out;
}

/** The number of lines past which a preview is long (06 §5.3): its prompt repeats the totals. */
const LONG = 20;

/**
 * What the confirmation prompt repeats of a preview (06 §5.3): the totals when the preview is
 * long, and the counts of the writes that will take effect, that will become awaiting
 * confirmation, of the undos, revokes and resolutions that will remove other writers' values, of
 * the writes not deleted whose values will be read on fewer days, and of the stretches a choice
 * will cover, when there are any. Empty when it repeats nothing.
 */
export function deletionScale(p: DeletionPreviewResult, shown: number): Part[] {
  const r = p as unknown as R;
  const effective = int(r["now_effective_total"]) ?? arr(r["now_effective"]).length;
  const awaiting = int(r["now_awaiting_total"]) ?? arr(r["now_awaiting"]).length;
  const removes = int(r["now_removes_others_total"]) ?? arr(r["now_removes_others"]).length;
  const parts: Part[][] = [];
  if (shown > LONG) {
    parts.push(
      t`will delete ${sources(totalOf(r, "sources"))}, affecting ${rowCount(totalOf(r, "rows"))}`,
    );
  }
  if (effective > 0) parts.push(t`${writes(effective)} will take effect`);
  if (awaiting > 0) parts.push(t`${writes(awaiting)} will become awaiting confirmation`);
  if (removes > 0) {
    parts.push(
      t`${num(removes)} ${removes === 1 ? t`undo, revoke or resolution` : t`undos, revokes or resolutions`} will remove other writers' values`,
    );
  }
  const shorter = int(r["now_shorter_total"]) ?? arr(r["now_shorter"]).length;
  if (shorter > 0) {
    parts.push(t`${casesOfValues(shorter)} that will be read on fewer days`);
  }
  const overridden = arr(r["now_overridden"]).length;
  if (overridden > 0) {
    parts.push(
      t`${num(overridden)} ${overridden === 1 ? t`stretch of what stands` : t`stretches of what stands`} will be covered by a choice made in a conflict`,
    );
  }
  return join(parts, t`; `);
}

/**
 * The receipt (06 §5.3; 03-deletion «What the preview and the receipt must state»): the deletion's ID and when its grace
 * period ends, the totals, each row with its new `ver`, the sections, the metadata kept. Cancelling
 * comes later (07-scope-v1 §7): its line is written only once that phase is let in.
 */
export function deleteReceipt(d: DeleteResult): Line[] {
  const r = d as unknown as R;
  const del = obj(r["deletion"]);
  const out: Line[] = [];
  if (r["replayed"] === true) {
    out.push(t`This deletion was confirmed already: its receipt again; nothing new was done`);
  }
  // Sent again, what became of it since, by its states: none once cancelled (04-contract-types
  // `DeletionState`); past its grace period, the store's, carried out or overdue.
  const store = arr(r["states"])
    .map(obj)
    .find((x) => x["place"] === "store");
  const done = store?.["state"] === "physically_deleted";
  const due = time(String(del["expires_at"] ?? ""));
  if (r["replayed"] === true && Array.isArray(r["states"]) && r["states"].length === 0)
    out.push(
      t`Deleted: ${idOf(del["id"])} (${op(r["seq"])})`,
      t`It was cancelled since, and deletes nothing. What follows is as it was at the confirmation`,
    );
  else if (r["replayed"] === true && (done || store?.["overdue"] === true))
    out.push(
      t`Deleted: ${idOf(del["id"])} (${op(r["seq"])})`,
      t`Its grace period ended at ${due}: it can no longer be cancelled; ${done ? t`it was carried out` : t`not carried out yet`}`,
    );
  else
    out.push(
      t`Deleted: ${idOf(del["id"])} (${op(r["seq"])}) · its grace period ends ${due}`,
      ...(isObj(del["uncancellable"])
        ? [t`It ${cancelWhen(del, del["expires_at"])}`]
        : [
            t`It ${cancelWhen(del, del["expires_at"])}: saveslot deletion cancel ${idOf(del["id"])}`,
            ...cancelSooner(del),
            [words(TEXTS.cancelBeforeWriting)],
          ]),
    );
  out.push(
    t`Deleted ${sources(totalOf(r, "sources"))}; ${rowCount(totalOf(r, "rows"))} affected; ${derived(totalOf(r, "derived"))} recomputed`,
  );
  const detailsOmitted = arr(r["omitted"]).includes("rows");
  for (const row of arr(r["rows"])) out.push(...rowLines(obj(row), detailsOmitted));
  const more = moreOf(r, "rows");
  if (more.length > 0) out.push(t`Rows${more}`);
  if (arr(r["omitted"]).length > 0) {
    out.push(
      r["replayed"] === true
        ? t`A repeated receipt does not give the rows' details; saveslot pending show ${idOf(del["id"])} shows the deletion`
        : t`The receipt was shortened; the deletion took effect. saveslot pending show ${idOf(del["id"])} shows it`,
    );
  }
  for (const c of arr(r["derived"])) {
    const x = obj(c);
    out.push(
      t`Recomputed: ${tableOf(x["table"])} ${namedValues(x["key"])} ${fieldOf(x["field"])} ${fieldValue(x["before"])} → ${fieldValue(x["after"])}`,
    );
  }
  out.push(...sections(r, true));
  // Each place's state (05 §6 `deletion_apply`), the lines of `saveslot deletion status`.
  const states = arr(r["states"]);
  if (states.length > 0) out.push(t`Where it stands:`, ...states.map(deletionStateLine));
  const kept = arr(r["retained_metadata"]).map(
    (k) => RETAINED_WORDS.get(String(k)) ?? [code(String(k), RETAINED)],
  );
  if (kept.length > 0) out.push(t`Kept after the deletion: ${join(kept, t`; `)}`);
  out.push(...artifactsReferencing([words(TEXTS.deletionArtifacts)], arr(r["affected_artifacts"])));
  return [...out, ...warningsAndNotices(d)];
}

/**
 * The receipt of `saveslot deletion cancel` (06 §4.6, §5.3; 04-contract-types `ResolveResult.cancelled`):
 * the deletion cancelled, each row with its new `ver` or that it no longer exists, the writes pending
 * again as before the deletion, the items put back undecided, the derived values recomputed. A
 * repeated request's receipt is rebuilt from the log and does not list the writes or derived values.
 * `kept_superseded`, `kept_effective` and `rejudged` are not written: they are always empty in this
 * version (07-scope-v1 §7, "Cancellations in this version"); whoever lets re-judging in renders them here.
 */
export function cancelReceipt(r: ResolveResult): Line[] {
  const x = r as unknown as R;
  const c = obj(x["cancelled"]);
  const out: Line[] = [];
  if (x["replayed"] === true) {
    out.push(t`This deletion was cancelled already: its receipt again; nothing new was done`);
  }
  out.push(t`Cancelled: ${idOf(x["id"])} · version ${idOf(x["item_ver"])}`);
  for (const row of arr(c["rows"])) {
    const w = obj(row);
    out.push(
      str(w["ver"]) !== undefined
        ? t`${targetOf(w["target"])} · ver ${idOf(w["ver"])}`
        : w["ver_unknown"] === true
          ? t`${targetOf(w["target"])} · the repeated receipt cannot tell its version after the cancellation, or whether it was there: read it again before using it`
          : t`${targetOf(w["target"])} does not exist after the cancellation`,
    );
    const again = arr(obj(w["came_back"])["fields"]);
    if (w["came_back"] !== undefined)
      out.push(
        t`  comes back: another deletion had taken it, and a field it lacks was made optional since${again.length > 0 ? t`; shows again: ${join(again.map(fieldOf), t`, `)}` : []}`,
      );
  }
  const reverted = arr(c["reverted"]);
  if (reverted.length > 0) {
    out.push(t`Pending again, as before the deletion:`);
    for (const v of reverted) {
      const w = obj(v);
      out.push(t`  ${op(w["seq"])} ${targetOf(w["target"])}`);
    }
  }
  for (const id of arr(c["restored"])) out.push(t`Put back undecided: ${idOf(id)}`);
  for (const k of arr(c["same_key"])) {
    const w = obj(k);
    const key = isObj(w["key"]) ? namedValues(w["key"]) : fieldValue(w["key"]);
    out.push(
      t`Same key: ${tableOf(w["table"])} ${key} was written again in the grace period, and several records have it now, all counted in lists and totals: ${arr(w["entities"]).flatMap((e, i) => (i === 0 ? idOf(e) : t`, ${idOf(e)}`))}`,
      t`  Keep one: revoke the other by its ID, through an Agent or with saveslot record write (intent revoke, entity)`,
    );
  }
  const left = arr(c["still_pending"]);
  if (left.length > 0) {
    out.push(
      t`Still pending on the same or connected rows: ${deletionsDue(left)}`,
      t`  They may now hold each other up. To have them back too, cancel them in this order, the last confirmed first; one that cannot be cancelled is carried out when it is due`,
    );
  }
  for (const d of arr(c["derived"])) {
    const w = obj(d);
    out.push(
      t`Recomputed: ${tableOf(w["table"])} ${namedValues(w["key"])} ${fieldOf(w["field"])} ${fieldValue(w["before"])} → ${fieldValue(w["after"])}`,
    );
  }
  out.push(...premiseAffectedLines(c));
  if (x["replayed"] === true && arr(x["omitted"]).length > 0) {
    out.push(t`A repeated receipt does not list the writes pending again or the derived values`);
  }
  return [...out, ...warningsAndNotices(r)];
}

/** A whole slot's deletion state, in words (06 §5.3 `deletion status`, `deletion list`). */
const SLOT_DELETION_STATE: Readonly<Record<string, () => Part[]>> = {
  pending: () => t`in the grace period`,
  cancelled: () => t`cancelled`,
  executed: () => t`executed`,
};

/** The slot of a whole slot's deletion: its name and ID while it has a name, its ID after. */
const deletedSlotOf = (slotId: unknown, slotName: unknown): Part[] =>
  str(slotName) !== undefined
    ? t`slot ${name(String(slotName))} (${idOf(slotId)})`
    : t`slot ${idOf(slotId)}`;

/** What a whole slot's deletion came to, and when (its state, its instants, overdue). */
function slotDeletionWhen(x: R): Part[] {
  const state = String(x["state"] ?? "");
  const word = SLOT_DELETION_STATE[state];
  const what = word !== undefined ? word() : [code(state, new Set())];
  const at =
    state === "cancelled" && x["cancelled_at"] !== undefined
      ? t` ${time(String(x["cancelled_at"]))}`
      : state === "executed" && x["executed_at"] !== undefined
        ? t` ${time(String(x["executed_at"]))}`
        : state === "cancelled"
          ? [] // The log does not have the cancellation (04-contract-types §8.9 `cancelled_at`).
          : t`, expires ${time(String(x["expires_at"] ?? ""))}`;
  const overdue = x["overdue"] === true ? t` · past its expiry, not yet executed` : [];
  return t`${what}${at}${overdue}`;
}

/**
 * `saveslot deletion status <pi_…>` of a whole slot's deletion (06 §5.3): the slot (only its ID
 * after execution), the state and its instants, and where it stands at each place.
 */
export function slotDeletionStatus(r: SlotsDeletionStatusResult): Line[] {
  const x = r as unknown as R;
  const out: Line[] = [
    t`${idOf(x["deletion"])} deletion of the whole ${deletedSlotOf(x["slot_id"], x["name"])}`,
    t`  ${slotDeletionWhen(x)}${str(x["confirmed_at"]) !== undefined ? t` · confirmed ${time(String(x["confirmed_at"]))}` : []}`,
  ];
  const states = arr(x["states"]);
  if (states.length > 0) out.push(t`Where it stands:`, ...states.map(deletionStateLine));
  return [...out, ...warningsAndNotices(r as never)];
}

/**
 * `saveslot deletion list` (06 §5.3): one line a whole slot's deletion, newest first; the handle
 * of the next page.
 */
export function slotDeletionsList(r: SlotsListDeletionsResult): Line[] {
  const x = r as unknown as R;
  const items = arr(x["deletions"]);
  const out: Line[] = [
    items.length === 0 ? t`no whole-slot deletions` : t`${num(items.length)} whole-slot deletions`,
  ];
  for (const d of items) {
    const e = obj(d);
    out.push(
      t`${idOf(e["deletion"])} · ${deletedSlotOf(e["slot_id"], e["name"])} · ${slotDeletionWhen(e)}`,
    );
  }
  const next = str(x["next_cursor"]);
  if (next !== undefined) out.push(t`next page: the same command with --cursor ${handle(next)}`);
  return [...out, ...warningsAndNotices(r as never)];
}

/**
 * `saveslot deletion cancel <pi_…>` of a whole slot's deletion (06 §5.3): the slot, as it was
 * before the confirmation, and the items open again.
 */
export function slotCancelReceipt(r: SlotsCancelDeletionResult): Line[] {
  const x = r as unknown as R;
  const slot = obj(x["slot"]);
  const out: Line[] = [
    t`Cancelled: ${idOf(x["deletion"])} (${op(x["seq"])}) · the ${deletedSlotOf(slot["slot_id"], slot["name"])} is as before the confirmation`,
  ];
  const restored = arr(x["items_restored"]);
  const total = int(x["items_restored_total"]) ?? restored.length;
  if (total > 0) {
    out.push(
      t`Open again: ${num(total)} ${total === 1 ? t`item` : t`items`}${restored.length < total ? t` (the first ${num(restored.length)} below)` : []}`,
    );
    for (const i of restored) {
      const e = obj(i);
      out.push(t`  ${idOf(e["item"])} ${code(String(e["type"] ?? ""), new Set(ITEM_TYPES))}`);
    }
  }
  return [...out, ...warningsAndNotices(r as never)];
}

const SLOT_NOT_DELETED: ReadonlySet<string> = new Set<string>(SLOT_NOT_DELETED_KINDS);

/** What a whole slot's deletion does not delete, in words (03-deletion «Deleting a whole slot»). */
const SLOT_NOT_DELETED_WORDS: Readonly<Record<string, () => Part[]>> = {
  external_file: () => t`external files`,
  retained_metadata: () => t`the event headers and metadata of each operation`,
  connection_names: () => t`connection names`,
};

/**
 * The preview of deleting a whole slot (06 §5.3 `saveslot slot delete`; 03-deletion «Deleting a
 * whole slot»): what goes, what is closed, what stays, and the grace period, or with `now` that
 * there is none. With `handle`, the handle and how to confirm by it.
 */
export function slotDeletionPreview(
  p: SlotDeletionPreviewResult,
  o: { readonly handle: boolean; readonly now?: boolean },
): Line[] {
  const x = p as unknown as R;
  const slot = obj(x["slot"]);
  const totals = obj(x["totals"]);
  const n = (k: string) => num(int(totals[k]) ?? 0);
  const out: Line[] = [
    t`Will delete slot ${name(String(slot["name"] ?? ""))} (${idOf(slot["slot_id"])}) with all its data: ${n("tables")} tables, ${rowCount(int(totals["rows"]) ?? 0)}, ${n("sources")} pieces of source data`,
  ];
  const closed = arr(x["items_closed"]).map(obj);
  const closedTotal = int(x["items_closed_total"]) ?? closed.length;
  out.push(
    closedTotal === 0
      ? t`Open items closed at confirmation: (none)`
      : t`${num(closedTotal)} open ${closedTotal === 1 ? t`item` : t`items`} will be closed at confirmation: ${join(
          closed.map(
            (i) => t`${idOf(i["item"])} (${code(String(i["type"] ?? ""), new Set(ITEM_TYPES))})`,
          ),
          t`, `,
        )}${closed.length < closedTotal ? t`, and ${num(closedTotal - closed.length)} more` : []}`,
  );
  const pending = arr(x["pending_deletions"]).map(obj);
  if (pending.length > 0)
    out.push(
      t`Deletions in it not yet carried out are still carried out at their expiry: ${join(
        pending.map((d) => t`${idOf(d["deletion"])} (${time(String(d["expires_at"] ?? ""))})`),
        t`, `,
      )}`,
    );
  if (Array.isArray(x["scoped_connections"])) {
    const scoped = arr(x["scoped_connections"]).map(obj);
    out.push(
      scoped.length === 0
        ? t`Connections limited to this slot: (none)`
        : t`Connections limited to this slot are not revoked and can do nothing afterwards: ${join(
            scoped.map((c) => [untrusted(String(c["name"] ?? ""))]),
            t` · `,
          )}`,
    );
  }
  const boards = arr(x["affected_artifacts"]).map(obj);
  if (boards.length > 0)
    out.push(
      t`Boards that read it will show their source removed: ${join(
        boards.map(
          (b) => t`${untrusted(String(b["title"] ?? ""))} (${idOf(b["id"])})${sharedWith(b)}`,
        ),
        t`, `,
      )}`,
    );
  const kinds = arr(x["not_deleted"]).map((d) => String(obj(d)["kind"] ?? ""));
  // What is kept, on a line of its own (06 §5.3): metadata, not names or content.
  if (kinds.includes("retained_metadata"))
    out.push(
      t`Kept after deletion: the event headers and metadata of each operation (that a slot existed, how many operations of which types), not names or content`,
    );
  const notDeleted = kinds
    .filter((k) => k !== "retained_metadata")
    .map((k) => SLOT_NOT_DELETED_WORDS[k]?.() ?? [code(k, SLOT_NOT_DELETED)]);
  out.push(t`Not deleted: ${join([t`files already exported`, ...notDeleted], t`; `)}`);
  out.push(t`Consider exporting before deleting: saveslot export -o <file>`);
  // The grace period's end as the preview gives it, not computed here.
  out.push(
    o.now === true
      ? t`No grace period: executed at once after confirmation, cannot be cancelled`
      : t`Can be cancelled until ${time(String(x["grace_until"] ?? ""))} if confirmed now; meanwhile the slot does not exist for any Agent and its name stays taken`,
  );
  if (x["local_deferred"] === true)
    out.push(
      t`Local service: if SaveSlot is not running when the time comes, the physical erasure is carried out at the next start; old copies in system-level backups such as Time Machine are not managed by SaveSlot`,
    );
  if (o.handle)
    out.push(
      t`To confirm: saveslot deletion apply ${confirmHandle(String(x["confirm"] ?? ""))}${o.now === true ? t` --now` : []} (valid until ${time(String(x["confirm_expires_at"] ?? ""))})`,
    );
  return [...out, ...warningsAndNotices(p as never)];
}

/**
 * The receipt of deleting a whole slot (06 §5.3): confirmed, with how to cancel it within its grace
 * period; with `immediate`, deleted and executed, or confirmed with its execution left to due
 * execution (the contract's `execution`). Sent again, as the deletion stands now.
 */
export function slotDeleteReceipt(r: SlotDeleteResult): Line[] {
  const x = r as unknown as R;
  const d = obj(x["deletion"]);
  const slot = obj(x["slot"]);
  const which =
    str(slot["name"]) !== undefined
      ? t`slot ${name(String(slot["name"]))} (${idOf(slot["slot_id"])})`
      : t`slot ${idOf(slot["slot_id"])}`;
  // Sent again: what became of the deletion since, by its states, none once cancelled.
  const again = x["replayed"] === true;
  const states = arr(x["states"]).map(obj);
  const store = states.find((s) => s["place"] === "store");
  const already = t`This deletion was confirmed already: its receipt again; nothing new was done`;
  if (again && states.length === 0)
    return [
      already,
      t`It was cancelled since, and this deletion deletes nothing: ${which} (${idOf(d["id"])})`,
      ...warningsAndNotices(r as never),
    ];
  const out: Line[] =
    x["execution"] === "executed" || (again && store?.["state"] === "physically_deleted")
      ? [t`Deleted and executed: ${which} (${idOf(d["id"])}, ${op(x["seq"])})`]
      : x["execution"] === "deferred"
        ? [
            t`Confirmed; execution will be completed later by due execution: ${which} (${idOf(d["id"])}, ${op(x["seq"])})`,
          ]
        : again && store?.["overdue"] === true
          ? [
              t`Its grace period ended at ${time(String(d["expires_at"] ?? ""))}: it can no longer be cancelled, and is completed by due execution: ${which} (${idOf(d["id"])}, ${op(x["seq"])})`,
            ]
          : [
              t`Deleted; can be cancelled until ${time(String(d["expires_at"] ?? ""))}: saveslot deletion cancel ${idOf(d["id"])}`,
            ];
  if (again) out.unshift(already);
  const closedTotal = int(x["items_closed_total"]) ?? 0;
  if (closedTotal > 0)
    out.push(t`${num(closedTotal)} open ${closedTotal === 1 ? t`item` : t`items`} closed`);
  return [...out, ...warningsAndNotices(r as never)];
}
