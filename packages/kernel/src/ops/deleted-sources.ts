// The deleted source data of a register entry in a log (03-deletion «Source data is recognized by its
// ID»): the one with the `seq` and the ID the entry has. A `seq` alone may be another source's, in a
// log of another timeline.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { readMetaBlocks } from "../log/log.ts";
import type { DeletedSource, DeletionEntry } from "../store/anchor.ts";
import { META_KEYS } from "../store/format-v1.ts";
import type { ReadTx } from "../store/ports.ts";

/**
 * The storage format from which an entry has its sources' IDs (02-architecture §8): the previous
 * release refuses such a tenant before it reads the register.
 */
export const SOURCE_IDS_FORMAT = 8;

/** The tenant's storage format, as its `meta` has it. */
export async function storageFormat(tx: ReadTx): Promise<number> {
  const r = await tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
    META_KEYS.storageFormat,
  ]);
  return Number(r.rows[0]?.value);
}

/**
 * The entry's `sourceIds` for `sources`, from their events' `target` (metadata, there after the
 * content is erased); no key at a storage format before `SOURCE_IDS_FORMAT`.
 */
export async function sourceIdsOf(
  tx: ReadTx,
  sources: readonly Seq[],
): Promise<Pick<DeletionEntry, "sourceIds">> {
  if (sources.length === 0 || (await storageFormat(tx)) < SOURCE_IDS_FORMAT) return {};
  const metas = await readMetaBlocks(tx, [...sources]);
  const sourceIds = [...new Set(sources)]
    .sort((a, b) => a - b)
    .flatMap((seq): DeletedSource[] => {
      const id = (metas.get(seq)?.get("target") as { source_id?: unknown } | undefined)?.source_id;
      return typeof id === "string" ? [{ seq, id }] : [];
    });
  return { sourceIds };
}

/** A source of the log with the `seq` of one of an entry's, and its ID where the entry has that. */
export interface SourceInLog {
  readonly seq: Seq;
  readonly slot: string;
  readonly state: string;
  /** Recognized by its ID; otherwise by its `seq` alone, the entry having no ID for it. */
  readonly byId: boolean;
}

/** For each of `entries`, by deletion ID, its deleted sources the log has, ascending. */
export async function sourcesInLogOf(
  tx: ReadTx,
  entries: readonly DeletionEntry[],
): Promise<Map<string, SourceInLog[]>> {
  const seqs = [...new Set(entries.flatMap((e) => e.sources))];
  if (seqs.length === 0) return new Map(entries.map((e) => [e.deletion, []]));
  const r = await tx.query<{
    seq: unknown;
    source_id: string;
    slot_id: string;
    deletion_state: string;
  }>(
    "SELECT seq, source_id, slot_id, deletion_state FROM sources WHERE seq = ANY($1) ORDER BY seq",
    [seqs] as never,
  );
  return new Map(
    entries.map((e) => {
      const listed = new Set<number>(e.sources);
      const ids = new Map<number, string>((e.sourceIds ?? []).map((x) => [x.seq, x.id]));
      return [
        e.deletion,
        r.rows.flatMap((x): SourceInLog[] => {
          const seq = Number(x.seq) as Seq;
          const id = ids.get(seq);
          if (!listed.has(seq) || (id !== undefined && id !== x.source_id)) return [];
          return [{ seq, slot: x.slot_id, state: x.deletion_state, byId: id !== undefined }];
        }),
      ];
    }),
  );
}

/** `sourcesInLogOf` for one entry. */
export const sourcesInLog = async (tx: ReadTx, entry: DeletionEntry): Promise<SourceInLog[]> =>
  (await sourcesInLogOf(tx, [entry])).get(entry.deletion) ?? [];

/** Whether the entry has the ID of every source it lists (a whole slot's lists none). */
export const allIdsKnown = (e: DeletionEntry): boolean =>
  (e.sourceIds?.length ?? 0) === new Set(e.sources).size;

/**
 * `sourceIds` for entry `e` from its confirmation at `confirmed` in the log, where that is the one the
 * user made (`origin` absent): a confirmation a restore made again for an entry without IDs went by
 * the `seq` alone, and is no proof. Undefined: nothing to add.
 */
export async function idsFromConfirmation(
  tx: ReadTx,
  e: DeletionEntry,
  confirmed: Seq,
): Promise<Pick<DeletionEntry, "sourceIds"> | undefined> {
  if ((e.kind as string) === "slot" || allIdsKnown(e)) return undefined;
  const target = (await readMetaBlocks(tx, [confirmed])).get(confirmed)?.get("target") as
    | { deletion?: unknown; origin?: unknown; sources?: Seq[] }
    | undefined;
  if (target?.deletion !== e.deletion) return undefined;
  if (target.origin !== undefined && target.origin !== "request") return undefined;
  const listed = new Set<number>(e.sources);
  const got = await sourceIdsOf(
    tx,
    (target.sources ?? []).filter((s) => listed.has(s)),
  );
  return (got.sourceIds?.length ?? 0) > (e.sourceIds?.length ?? 0) ? got : undefined;
}
