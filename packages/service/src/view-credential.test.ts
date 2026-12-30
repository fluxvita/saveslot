// The view credential (12-artifacts/07-public-links «8. The sandboxed page, the relay page and the
// endpoints»). Fictional data.

import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import type { DerivedKeys } from "./derived-keys.ts";
import { readView, signView } from "./view-credential.ts";

const NOW = "2026-12-12T17:30:00.000Z";
const after = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
const HOUR = 3_600_000;
const OLD = `k${"0".repeat(16)}`;
const NEW = `k${"1".repeat(16)}`;
const old = randomBytes(32);
const keys = (current: string, ...held: [string, Buffer][]): DerivedKeys => ({
  current,
  byId: new Map(held),
});
const one = keys(OLD, [OLD, old]);
const of = { share: "sh_1", user: "u_1", session: "ab12" };

it("read back for an hour, and not from the instant it expires", () => {
  const { view, expires_at } = signView(one, of, NOW);
  expect(expires_at).toBe(after(HOUR));
  expect(readView(one, view, NOW)).toEqual({ ...of, expiresAt: expires_at });
  expect(readView(one, view, after(HOUR - 1))).toMatchObject(of);
  expect(readView(one, view, after(HOUR))).toBeUndefined();
});

it("read under a key rotated out while the file holds it, and not once it is gone", () => {
  const { view } = signView(one, of, NOW);
  const next: [string, Buffer] = [NEW, randomBytes(32)];
  expect(readView(keys(NEW, next, [OLD, old]), view, NOW)).toMatchObject(of);
  expect(readView(keys(NEW, next), view, NOW)).toBeUndefined();
  // The same ID with another key: signed elsewhere.
  expect(readView(keys(OLD, [OLD, randomBytes(32)]), view, NOW)).toBeUndefined();
});

it("nothing of it can be changed, and nothing else is one", () => {
  const { view } = signView(one, of, NOW);
  const [id, body, mac] = view.split(".") as [string, string, string];
  const other = Buffer.from(JSON.stringify(["sh_2", "u_1", "ab12", after(HOUR)])).toString(
    "base64url",
  );
  for (const v of [
    `${id}.${other}.${mac}`,
    `${NEW}.${body}.${mac}`,
    `${id}.${body}.${"A".repeat(43)}`,
    `${id}.${body}`,
    `${view}.`,
    "",
    "x".repeat(5000),
    undefined,
    7,
    { view },
  ])
    expect(readView(one, v, NOW)).toBeUndefined();
});
