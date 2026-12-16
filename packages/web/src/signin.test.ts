// Signing in, in server mode (./signin.ts; 02-sessions §2.1 step 1): the verifier and its S256
// digest as RFC 7636 has them, checked against Node's own SHA-256; the verifier and path kept in
// the tab and taken out once.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { beginSignIn, challengeOf, newVerifier, SIGN_IN_KEY, takeSignIn } from "./signin.ts";

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
};

describe("signing in", () => {
  it("a verifier is 43 base64url characters, a new one each time; its challenge is its SHA-256, base64url", async () => {
    const v = newVerifier();
    expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newVerifier()).not.toBe(v);
    expect(await challengeOf(v)).toBe(createHash("sha256").update(v).digest("base64url"));
  });

  it("step 1 keeps the verifier and the path, and goes to the login entry with the challenge", async () => {
    const store = memory();
    const to = await beginSignIn(store, "/oauth/web", "/artifacts/ar_A");
    const kept = JSON.parse(store.m.get(SIGN_IN_KEY) ?? "{}") as { verifier: string; path: string };
    expect(kept.path).toBe("/artifacts/ar_A");
    expect(to).toBe(`/oauth/web?code_challenge=${await challengeOf(kept.verifier)}`);
    const absolute = await beginSignIn(store, "https://service.example/oauth/web", "/");
    expect(absolute).toMatch(
      /^https:\/\/service\.example\/oauth\/web\?code_challenge=[A-Za-z0-9_-]{43}$/,
    );
  });

  it("what was kept is taken out once; anything else kept is none", async () => {
    const store = memory();
    await beginSignIn(store, "/oauth/web", "/x");
    expect(takeSignIn(store)).toMatchObject({ path: "/x" });
    expect(takeSignIn(store)).toBeUndefined();
    store.setItem(SIGN_IN_KEY, "not json");
    expect(takeSignIn(store)).toBeUndefined();
  });
});
