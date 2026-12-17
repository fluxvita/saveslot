// Where the hints of each table are kept (./hints-kept.ts): bounded by estimated bytes over every
// tenant, each tenant held to its share, a tenant past it dropping its own least
// recently used entries and not another's. Fictional keys.

import { describe, expect, it } from "vitest";
import { ENTRY_BYTES, Kept, STRING_BYTES, stringsBytes } from "./hints-kept.ts";

/** An entry of `n` estimated bytes with an ID of 2 characters, as a string of that many bytes' worth. */
const sized = (n: number) => "x".repeat((n - ENTRY_BYTES - 4 - STRING_BYTES) / 2);
const keptOf = (limits: { bytes: number; tenantBytes: number }) =>
  new Kept<string>(limits, (v) => stringsBytes([v]));
const ids = (k: Kept<string>, xs: string[]) => xs.filter((x) => k.get(x) !== undefined);

describe("the kept hints' bounds", () => {
  it("estimates an entry from its ID and value: a fixed cost, and two bytes a UTF-16 unit", () => {
    const k = keptOf({ bytes: 1e6, tenantBytes: 1e6 });
    k.set("t1", "a1", "abc");
    expect(k.bytes()).toBe(ENTRY_BYTES + 4 + STRING_BYTES + 6);
    expect(k.bytes("t1")).toBe(k.bytes());
    k.set("t1", "a1", sized(1_000));
    expect(k.bytes()).toBe(1_000);
    k.delete("a1");
    expect([k.size, k.bytes(), k.bytes("t1")]).toEqual([0, 0, 0]);
  });

  it("drops the least recently used past the bytes, a use counting as recent", () => {
    const k = keptOf({ bytes: 3_000, tenantBytes: 3_000 });
    for (const id of ["a1", "a2", "a3"]) k.set("t1", id, sized(1_000));
    expect(k.get("a1")).toBeDefined();
    k.set("t1", "a4", sized(1_000));
    expect(ids(k, ["a1", "a2", "a3", "a4"])).toEqual(["a1", "a3", "a4"]);
    // One of 2,000 takes the room of the two oldest.
    k.set("t1", "a5", sized(2_000));
    expect(ids(k, ["a1", "a3", "a4", "a5"])).toEqual(["a4", "a5"]);
    expect(k.bytes()).toBe(3_000);
  });

  it("holds a tenant to its share: past it, its own oldest go, not another tenant's", () => {
    const k = keptOf({ bytes: 4_000, tenantBytes: 2_000 });
    k.set("t1", "a1", sized(1_000));
    k.set("t1", "a2", sized(1_000));
    // A second tenant, however many tables it works out, keeps at most 2,000 and leaves t1's.
    const b = Array.from({ length: 50 }, (_, i) => `b${String.fromCharCode(65 + i)}`);
    for (const id of b) k.set("t2", id, sized(1_000));
    expect(k.bytes("t2")).toBe(2_000);
    expect(ids(k, ["a1", "a2", ...b])).toEqual(["a1", "a2", ...b.slice(-2)]);
    expect(k.bytes()).toBe(4_000);
  });

  it("does not keep an entry over a tenant's share, and leaves the others", () => {
    const k = keptOf({ bytes: 4_000, tenantBytes: 2_000 });
    k.set("t1", "a1", sized(1_000));
    k.set("t2", "b1", sized(1_000));
    k.set("t2", "b2", sized(3_000));
    expect(ids(k, ["a1", "b1", "b2"])).toEqual(["a1", "b1"]);
    expect([k.bytes(), k.bytes("t2")]).toEqual([2_000, 1_000]);
  });

  it("an entry kept again under its ID replaces the old one's bytes", () => {
    const k = keptOf({ bytes: 4_000, tenantBytes: 4_000 });
    k.set("t1", "a1", sized(1_000));
    k.set("t1", "a1", sized(2_000));
    expect([k.size, k.bytes(), k.bytes("t1")]).toEqual([1, 2_000, 2_000]);
  });

  it("one tenant's many small entries do not push out another's: only the bytes bound the count", () => {
    // Room for about 4,000 small entries, a quarter of it for each tenant.
    const k = keptOf({ bytes: 1_600_000, tenantBytes: 400_000 });
    const a = Array.from({ length: 300 }, (_, i) => `a${i}`);
    for (const id of a) k.set("t1", id, "");
    // t2 works out 20,000 tables: far more entries than t1 keeps, its bytes held to its share.
    for (let i = 0; i < 20_000; i++) k.set("t2", `b${i}`, "");
    expect(ids(k, a)).toEqual(a);
    expect(k.bytes("t2")).toBeLessThanOrEqual(400_000);
    expect(k.bytes()).toBe(k.bytes("t1") + k.bytes("t2"));
  });
});
