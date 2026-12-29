// A part of a check worked out by itself (04-contract §17 `log.verify`).

import type { ReadTx } from "../store/ports.ts";

/**
 * Runs `part`; its failure fails this part only (behind a savepoint, so that a failed statement does
 * not end the transaction).
 */
export async function orFailed<R>(
  tx: ReadTx,
  part: (tx: ReadTx) => Promise<R>,
): Promise<R | { readonly failed: true }> {
  await tx.query("SAVEPOINT part_alone");
  try {
    const r = await part(tx);
    await tx.query("RELEASE SAVEPOINT part_alone");
    return r;
  } catch {
    await tx.query("ROLLBACK TO SAVEPOINT part_alone");
    // Rolled back to, it is still there: parts run one after another would pile up.
    await tx.query("RELEASE SAVEPOINT part_alone");
    return { failed: true };
  }
}
