// Reading what the base writes after some sources cite (judge/taken.ts `BaseCitations`), for a
// deletion's plan, a cancellation's, and a write judged on the state the pending deletions leave.

import type { JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { Target } from "../judge/model.ts";
import type { BaseCitations } from "../judge/taken.ts";
import type { ReadTx } from "../store/ports.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/**
 * The `write.base` events of a slot after the earliest of the sources, with what they cite
 * (a source is always recorded before any write citing it). Reads `log_content` directly, not through
 * the log's block reads, on purpose: a block a pending deletion lists is still a citation here.
 * A full scan of the slot's later base writes: a deletion is rare, and no index maps a source to
 * the candidates and awaiting items citing it (`base_sources` holds items in effect only).
 */
export async function readCitations(
  tx: ReadTx,
  slot: string,
  sources: readonly Seq[],
): Promise<BaseCitations[]> {
  if (sources.length === 0) return [];
  const from = Math.min(...sources);
  const r = await tx.query<{ seq: unknown; op: unknown; path: string; body: string | null }>(
    `SELECT e.seq, e.op, c.path,
       CASE WHEN c.path LIKE 'fields/%' OR c.path LIKE 'existence/%' THEN NULL ELSE c.body END AS body
     FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.type = 'write.base' AND e.slot = $1 AND e.seq > $2 AND c.body IS NOT NULL
       AND (c.path IN ('target', 'valid_sources', 'op_sources') OR c.path LIKE 'sources/%'
         OR c.path LIKE 'fields/%' OR c.path LIKE 'existence/%')
     ORDER BY e.seq, c.path COLLATE "C"`,
    [slot, from],
  );
  const by = new Map<
    number,
    {
      op: Seq;
      target?: Obj;
      targets: Set<Target>;
      values: Map<Target, Set<Seq>>;
      valid: Seq[] | null;
      opSources: Seq[];
    }
  >();
  for (const x of r.rows) {
    const seq = Number(x.seq);
    let e = by.get(seq);
    if (e === undefined) {
      e = { op: Number(x.op), targets: new Set(), values: new Map(), valid: null, opSources: [] };
      by.set(seq, e);
    }
    const body = x.body === null ? undefined : (JSON.parse(x.body) as JsonValue);
    if (x.path === "target") e.target = body as Obj;
    else if (x.path === "valid_sources") e.valid = body as Seq[];
    else if (x.path === "op_sources") e.opSources = body as Seq[];
    else if (/^existence\/\d+$/.test(x.path)) e.targets.add("existence");
    else {
      const f = /^fields\/(f\d+)\/\d+$/.exec(x.path);
      if (f !== null) {
        e.targets.add(f[1] as Target);
        continue;
      }
      const s = /^sources\/(f\d+)\/\d+$/.exec(x.path);
      if (s === null) continue;
      const set = e.values.get(s[1] as Target) ?? new Set<Seq>();
      for (const entry of body as Obj[]) {
        if (typeof entry["source"] === "number") set.add(entry["source"] as Seq);
      }
      e.values.set(s[1] as Target, set);
    }
  }
  return [...by.entries()].map(([event, e]) => {
    const t = e.target ?? {};
    return {
      event,
      op: e.op,
      opIndex: typeof t["op_index"] === "number" ? (t["op_index"] as number) : null,
      table: t["table"] as string,
      row: (t["row"] ?? t["entity"]) as string,
      targets: [...e.targets].sort(),
      values: new Map([...e.values].map(([k, v]) => [k, [...v].sort((a, b) => a - b)])),
      valid: e.valid,
      opSources: e.opSources,
    };
  });
}
