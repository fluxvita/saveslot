// The older sources an op without a base write cites (docs/spec/09-event-format.md §5.7
// `ops/<i>/op_sources`): what must hold beyond the shape of the head. Each is the evidence of an
// earlier operation of the same slot, never an op's own request. Its `target` is metadata, so this
// holds as well once the source is deleted.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { ApplyError } from "./model.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** Checks the older sources of the `write.head` at `seq`; `head` its blocks. Reads nothing with none. */
export async function checkOlderSources(
  tx: ReadTx,
  seq: Seq,
  slot: string | undefined,
  head: Obj,
): Promise<void> {
  const cited = new Set(
    Object.entries(head).flatMap(([p, b]) =>
      /^ops\/\d+\/op_sources$/.test(p) ? (b as readonly Seq[]) : [],
    ),
  );
  if (cited.size === 0) return;
  const r = await tx.query<{ seq: unknown; slot: string | null; body: string | null }>(
    `SELECT e.seq, e.slot, c.body FROM log_events e
     LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.seq = ANY($1) AND e.type = 'source.recorded'`,
    [[...cited]] as never,
  );
  const found = new Map(r.rows.map((x) => [Number(x.seq), x]));
  for (const s of cited) {
    const x = found.get(s);
    const bad = (what: string) =>
      new ApplyError("inconsistent", seq, `ops/<i>/op_sources: event ${s} is ${what}`);
    if (x === undefined) throw bad("not a source");
    if (x.slot !== slot) throw bad("in another slot");
    const kind = x.body === null ? undefined : (JSON.parse(x.body) as Obj)["kind"];
    if (kind === "api_call" || kind === "page_action") throw bad("an op's own request");
  }
}

/** Checks that an op with a `write.base` has none in its head: what it cites is in one place. */
export function checkCitedOnce(seq: Seq, base: Obj, head: Obj | undefined): void {
  const i = (base["target"] as Obj)["op_index"];
  if (head !== undefined && typeof i === "number" && head[`ops/${i}/op_sources`] !== undefined)
    throw new ApplyError(
      "inconsistent",
      seq,
      `op ${i} has a write.base, and ops/${i}/op_sources in its head`,
    );
}
