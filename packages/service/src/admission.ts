// A tenant's uses in flight in this process, bounded (docs/zh-CN/spec/02-architecture.md §5
// «Rate limiting and quotas»; 06-cli §4.1 `SAVESLOT_TENANT_REQUESTS_MAX`). A tenant's storage takes one
// transaction at a time (store-postgres: one connection, one queue), so a use past the bound would
// only wait behind the others, each holding what it has read: it is refused at once,
// `rate_limited` (`busy`) with `retry_after`, and nothing of it is done. Counted where a use of the
// tenant begins (`TenantPool.use`): a request's authentication, which reads the tenant first, and
// its operation, each while it runs, waiting included; a use the service makes for itself says so
// and is not counted. The counts are this process's memory: a tenant with none has no entry.

/** How long after a tenant's refusal is logged the next one is not, in milliseconds. */
const LOG_EVERY_MS = 60_000;

export class TenantAdmission {
  readonly #max: number;
  readonly #now: () => number;
  readonly #onBusy: ((tenant: string, limit: number) => void) | undefined;
  readonly #inFlight = new Map<string, number>();
  /** When each tenant's refusal was last told to `onBusy`, in milliseconds. */
  readonly #told = new Map<string, number>();

  /**
   * `max`: requests in flight for each tenant (whole, at least 1). `now`: milliseconds, never going
   * back (a monotonic clock). `onBusy`: told of a refusal, at most once a tenant a minute.
   */
  constructor(
    max: number,
    o: {
      readonly now: () => number;
      readonly onBusy?: (tenant: string, limit: number) => void;
    },
  ) {
    if (!Number.isSafeInteger(max) || max < 1) {
      throw new RangeError(
        "a tenant's requests in flight are bounded by a whole number, at least 1",
      );
    }
    this.#max = max;
    this.#now = o.now;
    this.#onBusy = o.onBusy;
  }

  /**
   * Lets one use of `tenant`'s in: what to call once it is done (calling it again does nothing).
   * Undefined when the tenant has the bound in flight already: refused, which the pool answers
   * (`TenantPoolError` `requests_max`, the contract's `rate_limited` `busy`).
   */
  enter(tenant: string): (() => void) | undefined {
    const n = this.#inFlight.get(tenant) ?? 0;
    if (n >= this.#max) {
      this.#tell(tenant);
      return undefined;
    }
    this.#inFlight.set(tenant, n + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const m = (this.#inFlight.get(tenant) ?? 1) - 1;
      if (m > 0) this.#inFlight.set(tenant, m);
      else this.#inFlight.delete(tenant);
    };
  }

  /** How many of `tenant`'s requests are in flight (tests). */
  inFlight(tenant: string): number {
    return this.#inFlight.get(tenant) ?? 0;
  }

  #tell(tenant: string): void {
    if (this.#onBusy === undefined) return;
    const now = this.#now();
    const last = this.#told.get(tenant);
    if (last !== undefined && now - last < LOG_EVERY_MS) return;
    // The tenants told longer ago than that are as good as never told: dropped as it goes.
    for (const [t, at] of this.#told) if (now - at >= LOG_EVERY_MS) this.#told.delete(t);
    this.#told.set(tenant, now);
    this.#onBusy(tenant, this.#max);
  }
}
