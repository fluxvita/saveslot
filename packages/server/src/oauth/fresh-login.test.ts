import { expect, it } from "vitest";
import { signedInSince, signInOf } from "./fresh-login.ts";

const ASKED = "2026-11-21T08:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(ASKED) + ms).toISOString();

it.each([
  ["made and signed in after", 1, 1, true],
  ["made at the same instant", 0, 0, false],
  ["made before, whatever the platform says", -1, 5000, false],
  ["the platform's clock behind by what is allowed", 1, -30_000, true],
  ["a platform session from before, reused", 1, -30_001, false],
])("%s", (_, created, authenticated, fresh) => {
  expect(signedInSince({ createdAt: at(created), authenticatedAt: at(authenticated) }, ASKED)).toBe(
    fresh,
  );
});

it("one that does not say when is not newer", () => {
  expect(signedInSince({ createdAt: at(1) }, ASKED)).toBe(false);
  expect(signedInSince({ authenticatedAt: at(1) }, ASKED)).toBe(false);
});

it("another row of the same signing in at the platform is no other one; a local login's row is", () => {
  const user = `u_${"7".repeat(26)}` as const;
  const external = (session: string, authenticatedAt: string, sid = "p1") =>
    signInOf({ user, session, sid, authenticatedAt });
  expect(external("l1", at(1), "p2")).toBe(external("l2", at(1)));
  expect(external("l1", at(1))).not.toBe(external("l1", at(2)));
  const local = (session: string) => signInOf({ user, session, authenticatedAt: at(1) });
  expect(local("l1")).not.toBe(local("l2"));
});
