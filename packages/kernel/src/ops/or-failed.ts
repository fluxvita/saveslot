// A part of a check worked out by itself (04-contract §17 `log.verify`).

import type { ReadTx } from "../store/ports.ts";

/**
 * Runs `part`; its failure fails this part only (behind a savepoint, so that a failed statement does
 * not end the transaction). With `failure`, only an error it holds for is one; any other is thrown.
 */
export async function orFailed<R>(
  tx: ReadTx,
  part: (tx: ReadTx) => Promise<R>,
  failure: (e: unknown) => boolean = () => true,
): Promise<R | { readonly failed: true }> {
  await tx.query("SAVEPOINT part_alone");
  try {
    const r = await part(tx);
    await tx.query("RELEASE SAVEPOINT part_alone");
    return r;
  } catch (e) {
    await tx.query("ROLLBACK TO SAVEPOINT part_alone");
    // Rolled back to, it is still there: parts run one after another would pile up.
    await tx.query("RELEASE SAVEPOINT part_alone");
    if (!failure(e)) throw e;
    return { failed: true };
  }
}
