// Every tenant store this process has open, cut at once when the control database's connection
// breaks (02-architecture §7 «Break of the control database»): the "server is running" lock went with it, so this
// process writes to no tenant until it has the lock again. The pool's lent stores are not all of
// them: a store being opened (its own reads and writes before it is lent), one an import opened, one
// a closing still writes read records to. So the backend every part of the server opens tenants
// through is wrapped here, and each store it gives is registered until it is closed.
//
// A break raises the generation and severs every registered store. While broken, an opening is
// refused; one begun before the break and done after it is severed and closed on completion, and
// refused. Refused: `connection_lost`, a use certainly not committed, answered as a retryable
// `unavailable` as a severed store's use is.

import type { TenantPoolOptions } from "@fluxvita/saveslot-service";

type StorageBackend = TenantPoolOptions["backend"];
type TenantRef = Parameters<StorageBackend["open"]>[0];
type TenantStore = Awaited<ReturnType<StorageBackend["open"]>>;

/** An opening refused at a break: nothing was done on the tenant. */
function refused(): Error {
  return Object.assign(
    new Error("the control database's connection broke: no tenant is opened meanwhile"),
    { code: "connection_lost" },
  );
}

export class SeverableBackend {
  readonly #inner: StorageBackend;
  readonly #live = new Set<TenantStore>();
  #broken = false;
  #generation = 0;
  /** The backend to open tenants through: its stores are severed at a break. */
  readonly backend: StorageBackend;

  constructor(inner: StorageBackend) {
    this.#inner = inner;
    this.backend = { open: (ref, opts) => this.#open(ref, opts) };
  }

  /** How many stores are open now (tests). */
  get open(): number {
    return this.#live.size;
  }

  /** The connection broke: every store open is severed, and no tenant is opened until `resume`. */
  severAll(): void {
    this.#broken = true;
    this.#generation++;
    for (const s of this.#live) s.sever?.();
  }

  /** The lock had again: tenants are opened as they are needed. */
  resume(): void {
    this.#broken = false;
  }

  async #open(ref: TenantRef, opts: { readonly create?: boolean }): Promise<TenantStore> {
    if (this.#broken) throw refused();
    const generation = this.#generation;
    const store = await this.#inner.open(ref, opts);
    if (this.#broken || generation !== this.#generation) {
      store.sever?.();
      await store.close().catch(() => {});
      throw refused();
    }
    const live = this.#live;
    live.add(store);
    // Registered until its closing is done: a closing may still write (read records) before it.
    return new Proxy(store, {
      get(target, k) {
        if (k === "close") {
          return () => target.close().finally(() => live.delete(store));
        }
        const v = Reflect.get(target, k);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  }
}
