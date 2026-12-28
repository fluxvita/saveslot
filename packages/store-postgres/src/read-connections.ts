// The process's places for read-only connections (02-architecture §7 «Connection»): every open
// tenant's store borrows from one count, `SAVESLOT_TENANT_READ_CONNECTIONS`. A store that wants one
// more while all are held takes the place of the read-only connection idle for longest, of another
// tenant; with none idle it opens none, and its read waits for a connection the tenant has.

/** A read-only connection held, as the places see it. */
export interface ReadPlace {
  /** The store it belongs to: a store never takes its own connection's place. */
  readonly owner: object;
  /** When it last came idle (`performance.now()`); undefined while a transaction runs on it. */
  idleSince(): number | undefined;
  /** Closes it and gives its place back (`ReadConnections.give`), at once. */
  close(): void;
}

export class ReadConnections {
  /** At most this many read-only connections in the process; 0: none, every read on the tenant's one. */
  readonly limit: number;
  readonly #held = new Set<ReadPlace>();
  /** Places taken for connections being opened: not yet a `ReadPlace`. */
  #opening = 0;

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 0) {
      throw new RangeError("the read-only connections' limit is a whole number, 0 or more");
    }
    this.limit = limit;
  }

  /** Places held, the ones being opened included. */
  get held(): number {
    return this.#held.size + this.#opening;
  }

  /**
   * A place for a connection `owner` is about to open: free, or the one of another store's
   * read-only connection idle for longest, closed for it. False when neither: it opens none.
   * Given back with `opened` or `failed`.
   */
  take(owner: object): boolean {
    if (this.held < this.limit) {
      this.#opening++;
      return true;
    }
    let idlest: ReadPlace | undefined;
    let since = Number.POSITIVE_INFINITY;
    for (const p of this.#held) {
      const at = p.idleSince();
      if (p.owner !== owner && at !== undefined && at < since) {
        idlest = p;
        since = at;
      }
    }
    if (idlest === undefined) return false;
    idlest.close();
    this.#opening++;
    return true;
  }

  /** The connection a place was taken for is open: it holds the place until `give`. */
  opened(place: ReadPlace): void {
    this.#opening--;
    this.#held.add(place);
  }

  /** The connection a place was taken for could not be opened: the place is free again. */
  failed(): void {
    this.#opening--;
  }

  /** A connection holding a place is closed or gone. Nothing when it held none. */
  give(place: ReadPlace): void {
    this.#held.delete(place);
  }

  /**
   * Closes every idle read-only connection of the process, for an opening the database refused as
   * too many (53300): how many were closed.
   */
  closeIdle(): number {
    let n = 0;
    for (const p of [...this.#held]) {
      if (p.idleSince() !== undefined) {
        p.close();
        n++;
      }
    }
    return n;
  }
}
