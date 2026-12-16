// What counts as a file encoded as text (./binary.ts). Fictional data, made deterministically.

import { describe, expect, it } from "vitest";
import { BASE64_RUN_CHARS, binaryPayload, DATA_URI_BASE64_CHARS } from "./binary.ts";

/** `n` pseudo-random bytes from a fixed seed (a linear congruential generator). */
function bytes(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}
const b64 = (n: number, seed?: number) => Buffer.from(bytes(n, seed)).toString("base64");
const b64url = (n: number) => Buffer.from(bytes(n)).toString("base64url");
const wrap = (s: string, width: number) =>
  s.match(new RegExp(`.{1,${width}}`, "g"))?.join("\n") ?? "";

describe("refused: a file encoded as base64", () => {
  it.each<[string, string]>([
    ["a data URI with 4,096 base64 characters", `data:image/png;base64,${b64(3072)}`],
    ["a data URI in upper case (RFC 2397: either case)", `DATA:IMAGE/PNG;BASE64,${b64(3072)}`],
    ["a data URI in mixed case", `Data:image/png;Base64,${b64(3072)}`],
    [
      "a data URI inside a sentence",
      `The receipt: data:application/pdf;name=r.pdf;base64,${b64(6000)} as sent.`,
    ],
    ["one run of 16,384 base64 characters", b64(12_288)],
    ["a URL-safe run", b64url(13_000)],
    ["lines of 76 (MIME)", wrap(b64(15_000), 76)],
    ["lines of 64 (PEM-like), inside text", `Attached:\n${wrap(b64(15_000), 64)}\nThanks`],
  ])("%s", (_, text) => {
    expect(binaryPayload(text)).toBe(true);
  });
});

describe("accepted: text that only looks like it", () => {
  const jwt = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url")}.${b64url(600)}.${b64url(32)}`;
  const pem = `-----BEGIN PUBLIC KEY-----\n${wrap(b64(2400, 7), 64)}\n-----END PUBLIC KEY-----`;
  const hexDump = Buffer.from(bytes(20_000)).toString("hex");
  const icon = `data:image/png;base64,${b64(1500)}`;
  const longText = `${"A long note about the trip, written by hand. ".repeat(400)}${icon} and more words.`;
  const code = `function f(a, b) {\n  return a + b;\n}\n`.repeat(800);
  it.each<[string, string]>([
    ["a short token", "token-for-tests-only"],
    ["a SHA-256 in hex", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["a SHA-256 in base64", b64(32)],
    ["a JWT", jwt],
    ["a 4096-bit public key in PEM", pem],
    ["a hex dump of 20,000 bytes", hexDump],
    ["a long text with a small icon's data URI", longText],
    ["code", code],
    [
      "a data URI just short of the threshold",
      `data:image/png;base64,${"A".repeat(DATA_URI_BASE64_CHARS - 1)}`,
    ],
    ["a run of one letter case and digits only", "abc123".repeat(BASE64_RUN_CHARS)],
  ])("%s", (_, text) => {
    expect(binaryPayload(text)).toBe(false);
  });
});

describe("linear in the length of the text", () => {
  // It runs on what a caller sends, before any length limit: 1 MiB of what makes a backtracking
  // pattern slow is checked well within a second.
  const MiB = 1 << 20;
  it.each<[string, string]>([
    ["data:a/b; repeated", "data:a/b;".repeat(Math.ceil(MiB / 9))],
    ["DATA:A/B; repeated", "DATA:A/B;".repeat(Math.ceil(MiB / 9))],
    [";base64, repeated", ";base64,".repeat(MiB / 8)],
    ["data:a/b;base64, repeated", "data:a/b;base64,".repeat(MiB / 16)],
    ["lines of 63", `${"A".repeat(63)}\n`.repeat(MiB / 64)],
    ["padding repeated", "aB1=".repeat(MiB / 4)],
    ["one long run", "aB1".repeat(MiB / 3)],
  ])("%s", (_, text) => {
    const t = performance.now();
    binaryPayload(text);
    expect(performance.now() - t).toBeLessThan(500);
  });
});
