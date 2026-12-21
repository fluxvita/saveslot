// A frozen slot's name stays taken (03-deletion «Deleting a whole slot», "Its name stays taken"):
// while a whole-slot deletion's grace period runs, the name is the frozen slot's. A user session
// that asks for it, creating a slot or renaming one (at submission and at a rename's
// confirmation), is told which deletion holds it and until when, so that it can cancel the
// deletion or wait (`invalid_argument`, `name_pending_deletion`); any other caller gets the answer
// for a name in use, as before, and learns nothing of the deletion. Judged after the request key
// and before anything is compiled, before `duplicate_name` and `out_of_bounds` (C4).

import { fold } from "../apply/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { isUser } from "./slot-deletion.ts";

/** The deletion that holds a frozen slot's name, and when its grace period ends. */
export interface PendingName {
  readonly deletion: string;
  readonly expires_at: string;
}

/** The whole-slot deletion holding `name` (ASCII case aside), if a frozen slot has it. */
export async function pendingNameOf(tx: ReadTx, name: string): Promise<PendingName | undefined> {
  const r = await tx.query<{ name: string; id: string; due_at: string }>(
    `SELECT s.name, d.id, d.due_at FROM slots s JOIN deletions d ON d.id = s.frozen_by
     WHERE s.frozen_by IS NOT NULL`,
  );
  const hit = r.rows.find((x) => fold(x.name) === fold(name));
  return hit !== undefined ? { deletion: hit.id, expires_at: hit.due_at } : undefined;
}

/**
 * For a user session asking for `name`: the deletion that holds it, when a frozen slot has it;
 * else, and for any other caller, nothing (the name is then judged as any other).
 */
export async function pendingNameFor(
  tx: ReadTx,
  actor: string,
  name: unknown,
): Promise<PendingName | undefined> {
  if (typeof name !== "string") return undefined;
  // The caller first: another caller asks nothing of the frozen names, so what it runs is the same
  // whether a frozen slot holds the name or a live one does.
  if (!(await isUser(tx, actor))) return undefined;
  return pendingNameOf(tx, name);
}
