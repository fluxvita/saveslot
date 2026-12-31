// The head events a write transaction appended, for whoever waits on the tenant's log in this
// process (05-surfaces section 14, "Positions and long polling of `activity`"): the log append notes
// them on its transaction, and the store hands them to its listeners once the transaction has
// committed, or may have (a COMMIT whose outcome is not known wakes too: a waiter woken for
// nothing reads again and waits on; one not woken would wait to its timeout). A transaction that
// appends nothing (read records, `activity_last_seen`) notes nothing and wakes no one.

/** What a waiter is matched by, from a head event's header and the blocks that say it. */
export interface AppendedHead {
  readonly seq: number;
  readonly type: string;
  readonly actor: string;
  /** The event's slot (`null` for an event with none). */
  readonly slot: string | null;
  /** `principal.*` (a range change, a revocation, …): the principal it is about. */
  readonly principal?: string;
  /** A whole slot's deletion carried out (its tombstone's `target` carries `upto`). */
  readonly whole_slot?: true;
}

export type AppendListener = (heads: readonly AppendedHead[]) => void;

const noted = new WeakMap<object, AppendedHead[]>();

/** Notes `heads` as appended by the transaction `tx`. */
export function noteAppended(tx: object, heads: readonly AppendedHead[]): void {
  if (heads.length === 0) return;
  const list = noted.get(tx);
  if (list === undefined) noted.set(tx, [...heads]);
  else list.push(...heads);
}

/** The head events `tx` appended, once: a second call gives none. */
export function takeAppended(tx: object): readonly AppendedHead[] {
  const list = noted.get(tx);
  noted.delete(tx);
  return list ?? [];
}

/**
 * What `tx` has noted until now, to go back to with a savepoint: the function returned leaves out what
 * was noted since.
 */
export function notedUntilNow(tx: object): () => void {
  const had = [...(noted.get(tx) ?? [])];
  return () => {
    noted.delete(tx);
    noteAppended(tx, had);
  };
}

/** A store's listeners, called in turn; a listener that throws stops none of the others. */
export class AppendListeners {
  readonly #listeners = new Set<AppendListener>();

  /** Adds `fn`; the function returned removes it. */
  listen(fn: AppendListener): () => void {
    this.#listeners.add(fn);
    return () => {
      this.#listeners.delete(fn);
    };
  }

  /** Hands what `tx` appended to every listener (nothing when it appended nothing). */
  tell(tx: object): void {
    const heads = takeAppended(tx);
    if (heads.length === 0) return;
    for (const fn of this.#listeners) {
      try {
        fn(heads);
      } catch {
        // A listener's own failure is its own; the commit stands.
      }
    }
  }
}
