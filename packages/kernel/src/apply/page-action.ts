// A write made on the page of an Artifact (09-event-format §5.6 `page_action`, §5.7 `origin`): what
// must hold between its `write.head` and its sources, beyond the shape of each event. An op's
// request is stored in at most two parts by field, the person's (`user_stated`) before the preset
// (`agent_inferred`). Checked in full when the head is applied: the events of an operation are all
// in the log before its first is applied, in a new write, an import and a replay alike.
//
// Not checked: whether the fields of a part are those of the op in the head (nor are an
// `api_call`'s), and whether the Artifact or its revision exists, which the log does not say.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import { readEvents, type StoredEvent } from "../log/log.ts";
import type { ReadTx } from "../store/ports.ts";
import { ApplyError } from "./model.ts";

type Obj = Readonly<Record<string, JsonValue>>;

const present = (ev: StoredEvent, path: string): Obj | undefined => {
  const b = ev.blocks.get(path);
  return b?.state === "present" ? (b.value as Obj) : undefined;
};

/** The fields a part names, changed or not; undefined when its request cannot be read (deleted, or pending). */
function fieldsOf(part: StoredEvent): readonly string[] | undefined {
  const r = present(part, "request");
  if (r === undefined) return undefined;
  const set = r["set"];
  const noop = r["noop"];
  return [
    ...(set !== null && typeof set === "object" ? Object.keys(set) : []),
    ...(Array.isArray(noop) ? (noop as string[]) : []),
  ];
}

/**
 * Checks the sources of the operation `op`, whose `write.head` has an `origin` and the blocks
 * `head`; throws `ApplyError` (`invalid`) at the first source that cannot be so. An operation with
 * an `origin` and no `page_action` is fine: an undo made on a page has an `api_call`.
 */
export async function checkPageSources(tx: ReadTx, op: Seq, head: Obj): Promise<void> {
  const span = await tx.query<{ first: unknown; last: unknown }>(
    `SELECT min(seq) AS first, max(seq) AS last FROM log_events
     WHERE op = $1 AND type = 'source.recorded'`,
    [op],
  );
  const { first, last } = span.rows[0] ?? {};
  if (first == null || last == null) return;
  const sources = (await readEvents(tx, Number(first) as Seq, Number(last) as Seq)).filter(
    (e) => e.header["type"] === "source.recorded" && e.header["op"] === op,
  );
  const kindOf = (e: StoredEvent) => present(e, "target")?.["kind"];
  const parts = sources.filter((e) => kindOf(e) === "page_action");
  if (parts.length === 0) return;

  const bad = (e: StoredEvent, what: string) =>
    new ApplyError("invalid", e.seq, `invalid event: page_action: ${what}`);
  const calls = new Set<JsonValue | undefined>();
  for (const e of sources) {
    const kind = kindOf(e);
    if (kind === "api_call") calls.add(present(e, "target")?.["op_index"]);
    else if (kind !== "page_action") throw bad(e, "evidence in the same operation");
  }
  const count = (head["request"] as Obj)["op_count"] as number;
  let before:
    | { readonly e: StoredEvent; readonly index: number; readonly level: string }
    | undefined;
  for (const e of parts) {
    const target = present(e, "target") as Obj;
    const index = target["op_index"] as number;
    const level = target["level"] as string;
    if (!(index < count)) throw bad(e, "op_index not below op_count");
    const written = head[`ops/${index}/target`] as Obj | undefined;
    if (written === undefined) throw bad(e, "of an op that entered no event");
    if (written["intent"] === "revoke" || head[`ops/${index}/revert`] !== undefined)
      throw bad(e, "of an undo or a revoke");
    if (calls.has(index)) throw bad(e, "beside an api_call of the same op");
    if (before !== undefined && index < before.index) throw bad(e, "not in the order of the ops");
    if (before?.index === index) {
      // The person's part, then the preset one: so never two of one level, nor a third.
      if (before.level !== "user_stated" || level !== "agent_inferred")
        throw bad(e, "not one user_stated part, then one agent_inferred part");
      const mine = fieldsOf(e);
      const others = fieldsOf(before.e);
      if (mine?.some((f) => others?.includes(f)) === true)
        throw bad(e, "a field in both parts of an op");
    }
    before = { e, index, level };
  }
}
