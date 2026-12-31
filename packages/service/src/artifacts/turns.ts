// Whose turn it is: so many at once in all, and so many of one key. Those who find no place wait in
// the order they came, but one whose key has its share does not hold up one of another key.

export interface TurnLimits {
  /** At once, of all keys together. */
  readonly all: number;
  /** At once, of one key. */
  readonly each: number;
  /** How long one waits for a place, in milliseconds; then `late` is thrown. */
  readonly waitMs: number;
  readonly late: () => Error;
}

export class Turns {
  readonly #limits: TurnLimits;
  readonly #running = new Map<string, number>();
  #all = 0;
  readonly #waiting: { readonly key: string; readonly go: () => void }[] = [];

  constructor(limits: TurnLimits) {
    this.#limits = limits;
  }

  /** Runs `f` when there is a place for `key`. */
  async run<T>(key: string, f: () => Promise<T>): Promise<T> {
    if (!this.#enter(key)) await this.#place(key);
    try {
      return await f();
    } finally {
      this.#leave(key);
    }
  }

  #enter(key: string): boolean {
    const of = this.#running.get(key) ?? 0;
    if (this.#all >= this.#limits.all || of >= this.#limits.each) return false;
    this.#running.set(key, of + 1);
    this.#all++;
    return true;
  }

  #place(key: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.splice(this.#waiting.indexOf(turn), 1);
        reject(this.#limits.late());
      }, this.#limits.waitMs);
      timer.unref();
      const turn = {
        key,
        go: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      this.#waiting.push(turn);
    });
  }

  /** One place is free again: at most one of those waiting can take it. */
  #leave(key: string): void {
    const left = (this.#running.get(key) ?? 1) - 1;
    if (left > 0) this.#running.set(key, left);
    else this.#running.delete(key);
    this.#all--;
    // The place is taken here, before the one that waited goes on.
    const next = this.#waiting.findIndex((w) => this.#enter(w.key));
    if (next >= 0) this.#waiting.splice(next, 1)[0]?.go();
  }
}
