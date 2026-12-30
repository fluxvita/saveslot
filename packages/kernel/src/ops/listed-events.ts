// The events a register entry's positions are in, told from another timeline's by the hash of their
// headers (03-deletion «Listed positions are recognized by their events»). A `seq` alone may be another
// event's, in a log of another timeline.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { readMetaBlocks } from "../log/log.ts";
import type { BlockPosition, DeletionEntry, ListedEvent } from "../store/anchor.ts";
import { hashText } from "../store/log-columns.ts";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { storageFormat } from "./deleted-sources.ts";

/**
 * The storage format from which an entry has them (02-architecture §8): the previous release refuses
 * such a tenant before it reads the register.
 */
export const PLACES_FORMAT = 9;

/** The header hash of each event of `seqs` the log has. */
async function hashesAt(tx: ReadTx, seqs: Iterable<number>): Promise<Map<number, string>> {
  const all = [...new Set(seqs)];
  if (all.length === 0) return new Map();
  const r = await tx.query<{ seq: unknown; hash: string }>(
    `SELECT e.seq, ${hashText("e", "header_hash")} AS hash FROM log_events e WHERE e.seq = ANY($1)`,
    [all] as never,
  );
  return new Map(r.rows.map((x) => [Number(x.seq), x.hash]));
}

const byEvent = (a: ListedEvent, b: ListedEvent) =>
  a.seq - b.seq || (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0);

/** `a` and `b` as one: an event once, with the paths of both. */
function merged(a: readonly ListedEvent[], b: readonly ListedEvent[]): ListedEvent[] {
  const out = new Map<string, ListedEvent>();
  for (const x of [...a, ...b]) {
    const key = `${x.seq} ${x.hash}`;
    const paths = new Set([...(out.get(key)?.paths ?? []), ...x.paths]);
    out.set(key, { seq: x.seq, hash: x.hash, paths: [...paths].sort() });
  }
  return [...out.values()].sort(byEvent);
}

/**
 * The entry's `places` with `positions`, a list this log's state gave, added to those it `had`; no key
 * at a storage format before `PLACES_FORMAT`. Those in the confirmation itself, at `confirmed`, are left
 * out: its hash is not known before it is written, and a log that has it lists them itself. Each
 * confirmation made again would add one for good.
 */
export async function placesWith(
  tx: ReadTx,
  positions: readonly { readonly seq: number; readonly path: string }[],
  confirmed: number,
  had: readonly ListedEvent[] = [],
): Promise<Pick<DeletionEntry, "places">> {
  if ((await storageFormat(tx)) < PLACES_FORMAT) return {};
  const at = await hashesAt(
    tx,
    positions.flatMap((p) => (p.seq < confirmed ? [p.seq] : [])),
  );
  const here = positions.flatMap((p): ListedEvent[] => {
    const hash = at.get(p.seq);
    return hash === undefined ? [] : [{ seq: p.seq as Seq, hash, paths: [p.path] }];
  });
  return { places: merged(had, here) };
}

/** `e` without its `places`: before others are put, or none where the format has none. */
export function withoutPlaces(e: DeletionEntry): DeletionEntry {
  const { places: _, ...rest } = e;
  return rest;
}

/** The positions of `places` in events this log has. */
export async function placesInLog(
  tx: ReadTx,
  places: readonly ListedEvent[],
): Promise<BlockPosition[]> {
  const at = await hashesAt(
    tx,
    places.map((x) => x.seq),
  );
  return places.flatMap((x) =>
    at.get(x.seq) === x.hash ? x.paths.map((path) => ({ seq: x.seq, path }) as BlockPosition) : [],
  );
}

/**
 * For each of `entries`, the `seq` of the events of this log its lists named, on whichever timeline
 * each list was made (`places`); by the numbers of its list alone for an entry without places.
 */
export async function listedSeqs(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
): Promise<number[][]> {
  const at = await hashesAt(
    tx,
    entries.flatMap((e) => (e.places ?? []).map((x) => x.seq)),
  );
  return entries.map((e) =>
    e.places === undefined
      ? e.positions.map((p) => p.seq)
      : e.places.flatMap((x) => (at.get(x.seq) === x.hash ? [x.seq] : [])),
  );
}

/**
 * Of `held`, blocks holding content, those nobody gave, as `"<seq> <path>"`: releases before 0.7.0
 * listed them in a deletion, and this one does not (09-event-format §5.7). They are the interval as
 * written of an op given neither a start nor an end: two modes, no date, and a base write that has no
 * `valid_sources`.
 */
export async function givenByNobody(
  tx: ReadTx,
  held: readonly BlockPosition[],
): Promise<Set<string>> {
  const ops = held.filter((p) => /^ops\/\d+\/valid$/.test(p.path));
  if (ops.length === 0) return new Set();
  const seqs = [...new Set(ops.map((p) => p.seq))];
  const intervals = await tx.query<{ seq: unknown; path: string; body: string }>(
    `SELECT c.seq, c.path, c.body FROM ${rawContentOf("$1", "x.path LIKE 'ops/%/valid'")} c
     WHERE c.body IS NOT NULL`,
    [seqs] as never,
  );
  const filledIn = new Set(
    intervals.rows.flatMap((r) => {
      const b = JSON.parse(r.body) as Record<"from" | "to", { mode?: unknown } | undefined>;
      const modes = `${b.from?.mode} ${b.to?.mode}`;
      return modes === "now next_change" || modes === "corrected_span corrected_span"
        ? [`${Number(r.seq)} ${r.path}`]
        : [];
    }),
  );
  // A cleared `valid_sources` is still a row: the interval had sources.
  const bases = await tx.query<{ op: unknown; target: string; given: boolean }>(
    `SELECT e.op, t.body AS target,
       EXISTS (SELECT 1 FROM log_content v WHERE v.seq = e.seq AND v.path = 'valid_sources') AS given
     FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
     WHERE e.type = 'write.base' AND e.op = ANY($1)`,
    [seqs] as never,
  );
  const at = (b: { readonly op: unknown; readonly target: string }) =>
    `${Number(b.op)} ops/${(JSON.parse(b.target) as { op_index?: unknown }).op_index}/valid`;
  const written = new Set(bases.rows.map(at));
  const given = new Set(bases.rows.filter((b) => b.given).map(at));
  return new Set(
    ops
      .map((p) => `${p.seq} ${p.path}`)
      .filter((x) => filledIn.has(x) && written.has(x) && !given.has(x)),
  );
}

/** Those of `places` whose event is not in this log: of other timelines, or past its end. */
export async function placesNotInLog(
  tx: ReadTx,
  places: readonly ListedEvent[],
): Promise<ListedEvent[]> {
  const at = await hashesAt(
    tx,
    places.map((x) => x.seq),
  );
  return places.filter((x) => at.get(x.seq) !== x.hash);
}

const listOf = (ps: readonly { readonly seq: number; readonly path: string }[]) =>
  JSON.stringify([...new Set(ps.map((p) => `${p.seq} ${p.path}`))].sort());

/**
 * `places` for an entry an earlier release wrote, from its confirmation at `confirmed` in the log; only
 * where that is the entry's own: the same `seq`, deletion and list. Any other entry's list is of a
 * timeline not known, and stays without. Undefined: nothing to add.
 */
export async function placesFromConfirmation(
  tx: ReadTx,
  e: DeletionEntry,
  confirmed: Seq,
): Promise<Pick<DeletionEntry, "places"> | undefined> {
  if ((e.kind as string) === "slot" || e.places !== undefined) return undefined;
  if (e.confirmedSeq !== confirmed) return undefined;
  const m = (await readMetaBlocks(tx, [confirmed])).get(confirmed);
  if ((m?.get("target") as { deletion?: unknown } | undefined)?.deletion !== e.deletion)
    return undefined;
  const own = (m?.get("positions") ?? []) as unknown as BlockPosition[];
  if (listOf(own) !== listOf(e.positions)) return undefined;
  const got = await placesWith(tx, own, confirmed);
  return got.places === undefined ? undefined : got;
}
