import { expect, it } from "vitest";
import { signedInSince } from "./fresh-login.ts";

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
