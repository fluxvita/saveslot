// Long computing that lets the process answer others meanwhile. One process serves many tenants on
// one thread: what it computes in one stretch, everyone waits for.

/** The longest a computation goes on before others have their turn, in milliseconds. */
export const TURN_MS = 20;

let othersAtWork: (() => number) | undefined;

/**
 * The host's word on how many others the process is at work for besides whoever is computing: the
 * requests it has not answered, those only waiting for something to happen left out. Those of the
 * computing one's own tenant count too, though they wait for it to end: with one of them queued,
 * every turn lasts its longest and the computation takes about twice as long. Until the function
 * returned is called.
 */
export function countOthersAtWork(count: () => number): () => void {
  othersAtWork = count;
  return () => {
    if (othersAtWork === count) othersAtWork = undefined;
  };
}

/**
 * Gives the others their turn. `setImmediate`, not a microtask: only then does the event loop read
 * what has arrived. One round of it is not enough for a request that asks a database many times
 * over: each question's answer would wait for a turn of its own. So the turn lasts while the host
 * says others are at work, at most as long as was computed (`took`); without a host's word, the one
 * round.
 */
async function turn(took: number): Promise<void> {
  const until = performance.now() + took;
  await new Promise<void>((go) => setImmediate(go));
  while (othersAtWork !== undefined && othersAtWork() > 0 && performance.now() < until)
    await new Promise<void>((go) => setTimeout(go, 1));
}

/**
 * Runs `steps` to the end, giving others a turn whenever it has gone on for `TURN_MS`. With nobody
 * at work a turn costs next to nothing; with somebody all along it takes about twice as long. One
 * that ends sooner gives no turn.
 *
 * What the caller holds stays held: in a transaction, the transaction and its locks, and the store's
 * queue, so the tenant's other reads and writes wait as before and see all of the change or none. A
 * store lost meanwhile is met by the transaction's next statement, as between any two statements.
 */
export async function takingTurns<T>(steps: Iterator<unknown, T, undefined>): Promise<T> {
  let since = performance.now();
  for (;;) {
    const s = steps.next();
    if (s.done === true) return s.value;
    const took = performance.now() - since;
    if (took < TURN_MS) continue;
    await turn(took);
    since = performance.now();
  }
}
