// The tables a switch leaves with rows that can no longer be deleted by source (07-scope-v1 «7.
// Deletion»; 04-contract-types §5.3 `SchemaImpact`, §4.8 `ResolveReceipt`: `source_deletion_lost`):
// said before a draft is confirmed, and on the confirmation's receipt as what has happened.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { tablesFilled } from "../apply/cut-off.ts";
import type { ReadTx } from "../store/ports.ts";
import { versionOf, writtenTables } from "./migration-failure.ts";

/**
 * Those tables' names: the ones written up to `upTo` (now when not given) that the switch from
 * `before` to `after` gives a constant `backfill` for. The member as a result carries it: none when there are none.
 */
export async function sourceDeletionLost(
  tx: ReadTx,
  before: CompiledSchema,
  after: CompiledSchema,
  changes: Parameters<typeof tablesFilled>[2],
  upTo?: number,
): Promise<{ readonly source_deletion_lost?: string[] }> {
  const cut = tablesFilled(before, after, changes);
  const written = await writtenTables(tx, cut, upTo);
  const names = cut
    .filter((id) => written.has(id))
    .map((id) => [...after.tables, ...before.tables].find((t) => t.id === id)?.name ?? id);
  return names.length === 0 ? {} : { source_deletion_lost: names };
}

/** The same for the switch of `slot` to version `to`, as it was made: from the log. */
export async function lostAtSwitch(
  tx: ReadTx,
  slot: string,
  to: number,
): Promise<{ readonly source_deletion_lost?: string[] }> {
  const r = await tx.query<{ seq: unknown; body: string }>(
    `SELECT e.seq, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type = 'schema.switched' AND e.slot = $1 AND (c.body::jsonb ->> 'to_version')::int = $2`,
    [slot, to],
  );
  const x = r.rows[0];
  if (x === undefined) return {};
  const from = (JSON.parse(x.body) as { from_version: number }).from_version;
  const version = await versionOf(tx, slot, to);
  return sourceDeletionLost(
    tx,
    (await versionOf(tx, slot, from)).compiled,
    version.compiled,
    version.changes,
    Number(x.seq),
  );
}
