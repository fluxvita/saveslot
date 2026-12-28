// What a `premise.changed` at `v` = 2 says of earlier operations (docs/spec/09-event-format.md
// §5.10): that a mark is since an operation before this one, for a reason. apply compares no values
// (the content may be gone); it holds the event to what the log's metadata says, so the answer is the
// same once everything a deletion lists has been cleared.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { restorePoint, seenOfVer } from "../store/restore-point.ts";
import { deletionMetadata, rowsTouched } from "./deletion-version.ts";
import { ApplyError } from "./model.ts";

type Obj = Readonly<Record<string, JsonValue>>;

const DELETIONS = new Set(["deletion.confirmed", "deletion.cancelled"]);

/** Stops (`inconsistent`) on a `premise.changed` the log's metadata does not bear out. */
export async function checkPremiseChanges(
  tx: ReadTx,
  ev: { readonly seq: Seq; readonly header: Obj },
  present: Obj,
): Promise<void> {
  const fail = (path: string, what: string) =>
    new ApplyError("inconsistent", ev.seq, `${path}: ${what}`);
  const head = await headType(tx, ev.header["op"] as Seq);
  for (const [path, v] of Object.entries(present)) {
    if (!/^targets\/\d+$/.test(path)) continue;
    const t = v as Obj;
    const target = (t["row"] ?? t["entity"]) as string;
    for (const list of ["changed", "matched", "repointed"] as const)
      for (const d of (t[list] ?? []) as readonly Obj[]) {
        const at = `${path}.${list} ${String(d["op"])}/${String(d["i"])}/${String(d["j"])}`;
        const r = await tx.query<{
          state: string;
          target_row: string;
          seen_op: unknown;
          seen_restore_count: unknown;
        }>(
          `SELECT state, target_row, seen_op, seen_restore_count FROM premise_decls
           WHERE op = $1 AND op_index = $2 AND decl_index = $3`,
          [d["op"] as number, d["i"] as number, d["j"] as number],
        );
        const decl = r.rows[0];
        if (decl === undefined || decl.target_row !== target)
          throw fail(at, "no such declaration on the target");
        if (decl.state !== (list === "changed" ? "current" : "changed"))
          throw fail(at, `the declaration is ${decl.state} already`);
        if (list === "repointed" && !DELETIONS.has(head ?? ""))
          throw fail(at, "repointed outside a deletion");
        if (d["since"] === undefined) continue;
        if (head !== "deletion.cancelled") throw fail(at, "a since outside a cancelled deletion");
        const since = d["since"] as Seq;
        // The position seen, read as of the declaration (04-contract §15).
        const seen = seenOfVer(
          { op: Number(decl.seen_op), restoreCount: Number(decl.seen_restore_count) },
          await restorePoint(tx, { before: d["op"] as Seq }),
        )?.seen;
        if (seen === undefined || since <= seen)
          throw fail(at, "since not after the position seen");
        if (!(await changedBy(tx, since, d["reason"] as string, target, d)))
          throw fail(at, `operation ${since} did not change the target (${String(d["reason"])})`);
      }
  }
}

const headType = async (tx: ReadTx, op: Seq): Promise<string | undefined> =>
  (await tx.query<{ type: string }>("SELECT type FROM log_events WHERE seq = $1 AND op = $1", [op]))
    .rows[0]?.type;

/** Whether operation `since` is one that can have changed `target` for `reason` (09 §5.10). */
async function changedBy(
  tx: ReadTx,
  since: Seq,
  reason: string,
  target: string,
  decl: Obj,
): Promise<boolean> {
  if (reason === "schema_switched")
    return (
      (
        await tx.query("SELECT 1 FROM log_events WHERE op = $1 AND type = 'schema.switched'", [
          since,
        ])
      ).rows.length > 0
    );
  if (reason !== "deleted")
    return (
      (
        await tx.query(
          "SELECT 1 FROM log_events WHERE op = $1 AND type = 'write.base' AND target_row = $2 LIMIT 1",
          [since, target],
        )
      ).rows.length > 0
    );
  const type = await headType(tx, since);
  if (type === undefined || !DELETIONS.has(type)) return false;
  const own = await deletionMetadata(tx, since);
  // The deletion it confirms or cancels, as of this event.
  const d = await tx.query<{ confirmed_seq: unknown; state: string }>(
    "SELECT confirmed_seq, state FROM deletions WHERE id = $1",
    [(own["target"] as Obj | undefined)?.["deletion"] as string],
  );
  const deletion = d.rows[0];
  if (deletion === undefined) return false;
  const events = [own];
  if (type === "deletion.confirmed") {
    // Of a deletion since cancelled, nothing is left for a mark to be since.
    if (deletion.state === "cancelled") return false;
    const time = `ops/${String(decl["i"])}/premise_valid/${String(decl["j"])}`;
    const listed = (own["positions"] ?? []) as unknown as readonly { seq: Seq; path: string }[];
    if (listed.some((x) => x.seq === decl["op"] && x.path === time)) return true;
  } else {
    events.push(await deletionMetadata(tx, Number(deletion.confirmed_seq) as Seq));
  }
  // Touched, whether or not a value changed: a deletion that changed none gives no `results`, and
  // repoints a mark all the same.
  return (await rowsTouched(tx, events)).has(target);
}
