// Rows a schema switch filled a constant `backfill` into, on which this version refuses to plan a
// deletion or a cancellation (07-scope-v1 «7. Deletion», `schema_const`). Not among what ./index.ts
// exports: the switch that lifts the refusal is the tests' alone.

import type { ReadTx } from "../store/ports.ts";

let taken = false;
/** Tests only: plan both on such a row as on any other. What does it is all there. */
export function filledRowsForTests(on: boolean): void {
  taken = on;
}

/** Whether row or entity `id` holds such a constant, and is refused for it. */
export async function refusedForConstant(tx: ReadTx, id: string): Promise<boolean> {
  if (taken) return false;
  const r = await tx.query<{ n: unknown }>(
    "SELECT 1 AS n FROM base_sources WHERE row_id = $1 AND source_kind = 'schema_const' LIMIT 1",
    [id],
  );
  return r.rows.length > 0;
}
