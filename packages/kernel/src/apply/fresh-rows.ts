// The mark a live write gives `applyEvents` for the rows and entities it allocated IDs for
// (`ApplyOptions.fresh`). Not exported from the package: only the write pipeline makes one
// (../write/derive-step.ts), and a caller outside the kernel cannot pass it.

/**
 * The rows and entities a write allocated new IDs for. No row has had such an ID, so no item, cell,
 * business row, origin, deletion record or tombstone is under it: the row's first event in the
 * write settles on nothing, and its reads are skipped. The mark holds until that first event only:
 * any later event of the write on the row reads it as usual, and a mark taken twice throws. The
 * first event must create the row (`target.created`), and its origin is inserted, not replaced,
 * so an ID a row holds in `row_origins` fails the write instead of joining that row. A row a
 * deletion carried out removed has no origin left, so its ID is not caught this way (nor was it by
 * the replacing insert); IDs are 130 random bits (../ops/write.ts), and none is met again.
 */
export class FreshRows {
  readonly #pending: Set<string>;
  readonly #taken = new Set<string>();
  /** The slot's versions in effect, read once a write: a write's events change no schema. */
  readonly versions = new Map<
    string,
    readonly { sv: unknown; state: string; body: string | null }[]
  >();
  constructor(ids: Iterable<string>) {
    this.#pending = new Set(ids);
  }
  /** Whether `row` is marked and has had no event yet. */
  pending(row: string): boolean {
    return this.#pending.has(row);
  }
  /** Takes the mark of `row` at its first event; a mark taken already throws. */
  take(row: string): void {
    if (this.#taken.has(row)) throw new Error(`the fresh mark of ${row} is taken twice`);
    if (!this.#pending.delete(row)) throw new Error(`${row} is not marked fresh`);
    this.#taken.add(row);
  }
}
