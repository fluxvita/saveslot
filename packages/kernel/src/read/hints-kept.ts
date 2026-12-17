// Where the hints worked out for each table are kept in this process (./hints.ts): least recently
// used first out, bounded by an estimate of their bytes over every tenant, and each tenant held to a
// share of those bytes. A tenant past its share drops its own least recently used entries, not
// another tenant's. So the memory does not depend on one tenant's data, and one tenant takes at most
// its share: the other tenants keep their entries up to the bytes less that share. There is no
// bound on the number of entries: it would be over every tenant, so one tenant of many small tables
// could push out the others' entries through it; every entry costs at least its fixed bytes, so the
// bytes bound the count too.
//
// With more tenants than shares fit in the bytes, those at their share together still push the
// least recently used tenant's entries out under the bytes over every tenant. The hints are worked
// out again from the same rows, so an answer is the same; only the work is repeated.
//
// An entry over a tenant's share is not kept: it is worked out again at each call.
//
// The estimate is approximate: it counts the strings, not the objects and map slots holding them,
// and charges two bytes a character where the engine may keep one. Measured against heap growth,
// the real bytes are about 0.9 to 1.5 times the estimate, so the bound is on the order of the
// stated bytes, not exact. What matters is that it grows with what a tenant keeps and is bounded.

/**
 * What the kept bytes of an entry are estimated from: its strings, as UTF-16, and a fixed cost
 * each. The fixed costs are of the order of an object with its map slot (an entry) and of a string
 * header with its slot (a string), so that many short strings are not counted as nearly free.
 */
export const ENTRY_BYTES = 256;
export const STRING_BYTES = 64;

export interface KeptLimits {
  /** At most this many estimated bytes over every tenant. */
  readonly bytes: number;
  /** At most this many estimated bytes for one tenant. */
  readonly tenantBytes: number;
}

/** The estimated bytes of strings: two a UTF-16 unit, and a fixed cost for each. */
export const stringsBytes = (xs: Iterable<string>): number => {
  let n = 0;
  for (const x of xs) n += STRING_BYTES + 2 * x.length;
  return n;
};

interface Entry<V> {
  readonly tenant: string;
  readonly bytes: number;
  readonly value: V;
}

export class Kept<V> {
  readonly #entries = new Map<string, Entry<V>>();
  readonly #tenants = new Map<string, number>();
  #bytes = 0;

  readonly limits: KeptLimits;
  readonly sizeOf: (value: V) => number;

  constructor(limits: KeptLimits, sizeOf: (value: V) => number) {
    this.limits = limits;
    this.sizeOf = sizeOf;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** The estimated bytes kept, over every tenant or for one. */
  bytes(tenant?: string): number {
    return tenant === undefined ? this.#bytes : (this.#tenants.get(tenant) ?? 0);
  }

  /** The entry under `id`, now the most recently used; none when not kept. */
  get(id: string): V | undefined {
    const e = this.#entries.get(id);
    if (e === undefined) return undefined;
    this.#entries.delete(id);
    this.#entries.set(id, e);
    return e.value;
  }

  delete(id: string): void {
    const e = this.#entries.get(id);
    if (e === undefined) return;
    this.#entries.delete(id);
    this.#bytes -= e.bytes;
    const left = (this.#tenants.get(e.tenant) ?? 0) - e.bytes;
    if (left > 0) this.#tenants.set(e.tenant, left);
    else this.#tenants.delete(e.tenant);
  }

  /** Keeps `value` under `id` for `tenant`, then drops what is over the limits. */
  set(tenant: string, id: string, value: V): void {
    this.delete(id);
    const bytes = ENTRY_BYTES + 2 * id.length + this.sizeOf(value);
    if (bytes > this.limits.tenantBytes) return;
    this.#entries.set(id, { tenant, bytes, value });
    this.#bytes += bytes;
    this.#tenants.set(tenant, this.bytes(tenant) + bytes);
    if (this.bytes(tenant) > this.limits.tenantBytes)
      for (const [k, e] of this.#entries) {
        if (this.bytes(tenant) <= this.limits.tenantBytes) break;
        if (e.tenant === tenant && k !== id) this.delete(k);
      }
    // `size > 0`: should the count ever drift, this stops with nothing kept rather than loop.
    while (this.#bytes > this.limits.bytes && this.#entries.size > 0)
      this.delete(this.#entries.keys().next().value as string);
  }
}
