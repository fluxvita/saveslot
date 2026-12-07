// Sealing at rest: a value opens only with the key and the row it was sealed for.

import { describe, expect, it } from "vitest";
import { digest, newId, sealer } from "./seal.ts";

const key = new Uint8Array(32).fill(1);
const other = new Uint8Array(32).fill(2);

describe("a sealed value", () => {
  it("opens to what was sealed, with the same key and context", () => {
    const s = sealer(key);
    const text = '{"record_id":"n1","note":"slept well 😴 早睡"}';
    const sealed = s.seal(text, "record:a:b:c:d");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("slept");
    expect(s.open(sealed, "record:a:b:c:d")).toBe(text);
  });

  it("seals the same text differently each time", () => {
    const s = sealer(key);
    expect(s.seal("x", "c")).not.toBe(s.seal("x", "c"));
  });

  it("seals the empty text", () => {
    const s = sealer(key);
    expect(s.open(s.seal("", "c"), "c")).toBe("");
  });

  it("does not open in another context: a value moved to another row", () => {
    const s = sealer(key);
    const sealed = s.seal("minutes 420", 'record:sa_1:health:sleep:["n1"]');
    expect(() => s.open(sealed, 'record:sa_1:health:sleep:["n2"]')).toThrow();
  });

  it("does not open with another key", () => {
    const sealed = sealer(key).seal("minutes 420", "c");
    expect(() => sealer(other).open(sealed, "c")).toThrow();
  });

  it("does not open when its body was changed", () => {
    const s = sealer(key);
    const [v, iv, body] = s.seal("minutes 420", "c").split(".") as [string, string, string];
    const bytes = Buffer.from(body, "base64url");
    bytes[0] = (bytes[0] as number) ^ 1;
    expect(() => s.open(`${v}.${iv}.${bytes.toString("base64url")}`, "c")).toThrow();
  });

  it("is refused in an unknown format", () => {
    const s = sealer(key);
    const [, iv, body] = s.seal("x", "c").split(".");
    expect(() => s.open(`v2.${iv}.${body}`, "c")).toThrow(/unknown format/);
    expect(() => s.open("v1.only-two", "c")).toThrow(/unknown format/);
    expect(() => s.open("plaintext", "c")).toThrow(/unknown format/);
  });
});

describe("the key", () => {
  it("must be 32 bytes", () => {
    expect(() => sealer(new Uint8Array(16))).toThrow(/32 bytes/);
    expect(() => sealer(new Uint8Array(33))).toThrow(/32 bytes/);
    expect(() => sealer(new Uint8Array(0))).toThrow(/32 bytes/);
    expect(() => sealer(new Uint8Array(32))).not.toThrow();
  });
});

describe("digests and identifiers", () => {
  it("a digest is the same for the same text and differs for another", () => {
    expect(digest("cc_token")).toBe(digest("cc_token"));
    expect(digest("cc_token")).not.toBe(digest("cc_token2"));
    expect(digest("cc_token")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("an identifier has its prefix and is new each time", () => {
    const a = newId("sa");
    expect(a).toMatch(/^sa_[A-Za-z0-9_-]{22}$/);
    expect(newId("sa")).not.toBe(a);
  });
});
