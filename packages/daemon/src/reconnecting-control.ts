// The server's control database across a break of its connection (02-architecture §7
// «Break of the control database»): one object the control plane, the authorization server, the identity provider
// and the tenant pool all hold, over whichever connection is current. When the current connection
// goes away, `onBreak` is told once and every call is refused at once (`connection_lost`) until
// the host attaches a new connection, or gives up (`giveUp`), after which `onLost` is told and
// every call is refused for good.

import { type ControlDatabase, PostgresStoreError } from "@fluxvita/saveslot-store-postgres";

export class ReconnectingControlDatabase implements ControlDatabase {
  #current: ControlDatabase | undefined;
  #onBreak: (() => void) | undefined;
  readonly #lost: (() => void)[] = [];
  #given = false;
  #closed = false;
  #attached = 0;
  #retired = false;

  constructor(first: ControlDatabase) {
    this.attach(first);
  }

  /** Whether a connection is current: false from a break until `attach`, and after `giveUp`. */
  get connected(): boolean {
    return this.#current !== undefined;
  }

  /**
   * Which connection is current: a number that changes each time one is attached, undefined while
   * there is none. The server holds the lock `server restore` takes alone, shared, on its current
   * connection: the same number at two moments means it was held throughout between them.
   */
  get connection(): number | undefined {
    return this.#current === undefined || this.#retired ? undefined : this.#attached;
  }

  /**
   * The lock is about to be let go (closing): `connection` is undefined from now on, so that nothing
   * decided while it was held goes on as if it still were. Calls still go to the current
   * connection, the release of the lock among them.
   */
  retire(): void {
    this.#retired = true;
  }

  /** Makes `c` the current connection; its loss is a break of this one. */
  attach(c: ControlDatabase): void {
    if (this.#given || this.#closed) {
      void c.close().catch(() => {});
      return;
    }
    this.#attached++;
    this.#current = c;
    c.onLost(() => {
      if (this.#current !== c) return;
      this.#current = undefined;
      this.#onBreak?.();
    });
  }

  /** Told once at each break of the current connection. */
  onBreak(listener: () => void): void {
    this.#onBreak = listener;
  }

  /** No connection is coming back: `onLost` is told, and every call is refused for good. */
  giveUp(): void {
    if (this.#given) return;
    this.#given = true;
    const c = this.#current;
    this.#current = undefined;
    if (c !== undefined) void c.close().catch(() => {});
    for (const l of this.#lost.splice(0)) l();
  }

  #now(): ControlDatabase {
    const c = this.#current;
    if (c === undefined) {
      throw new PostgresStoreError(
        "connection_lost",
        "the control database's connection is gone; it is being opened again",
      );
    }
    return c;
  }

  read: ControlDatabase["read"] = (fn) => {
    try {
      return this.#now().read(fn);
    } catch (e) {
      return Promise.reject(e);
    }
  };

  write: ControlDatabase["write"] = (fn) => {
    try {
      return this.#now().write(fn);
    } catch (e) {
      return Promise.reject(e);
    }
  };

  /**
   * Closes the current connection; a call after it goes to that connection as before, which
   * answers it as a closed one does. No connection is attached after it.
   */
  async close(): Promise<void> {
    this.#closed = true;
    this.#retired = true;
    await this.#current?.close();
  }

  /** Told once when no connection is coming back (`giveUp`); at once if that is so already. */
  onLost(listener: () => void): void {
    if (this.#given) listener();
    else this.#lost.push(listener);
  }
}
