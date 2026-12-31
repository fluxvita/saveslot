// What the page does once on loading (./boot.ts), against the mock: local mode's code redeemed
// alone; server mode's whole sign-in (02-sessions §2.1: a verifier kept, the login entry, the
// code back in the fragment, redeemed with that verifier, back to the path kept); a failed
// redemption dropping the verifier and going back to the path; no session at all.

import { describe, expect, it } from "vitest";
import { type BootPlace, boot } from "./boot.ts";
import { WebClient } from "./client.ts";
import { keepLeftAs, LEFT_AS_KEY } from "./left-as.ts";
import { handleMock, type MockScenario, scenarioFrom } from "./mock/handler.ts";
import { hasSignedOut, keepSignedOut } from "./signed-out.ts";
import { beginSignIn, SIGN_IN_KEY } from "./signin.ts";

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
};

const clientOf = (scenario: MockScenario) =>
  new WebClient({
    fetch: async (input, init) => {
      const a = await handleMock(scenario, {
        method: init?.method ?? "GET",
        url: String(input),
        headers: Object.fromEntries(
          Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [
            k.toLowerCase(),
            v,
          ]),
        ),
        body: typeof init?.body === "string" ? init.body : "",
      });
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), {
        status: a.status,
      });
    },
  });

const placeOf = (hash: string, store = memory()) => {
  const replaced: (string | undefined)[] = [];
  const place: BootPlace = { hash, replace: (p) => void replaced.push(p), store };
  return { place, replaced, store };
};

describe("boot", () => {
  it("local mode: the code redeemed alone, the fragment taken out", async () => {
    const { place, replaced } = placeOf("code=from-saveslot-open");
    const s = await boot(clientOf(scenarioFrom("local,unauthenticated")), place);
    expect(s).toMatchObject({ kind: "ready", session: { mode: "local" } });
    expect(replaced).toEqual([undefined]);
  });

  it("server mode: signed out, step 1, the login entry, the code redeemed with the verifier kept, back to the path", async () => {
    const scenario = scenarioFrom("server,unauthenticated");
    const store = memory();
    const first = await boot(clientOf(scenario), placeOf("", store).place);
    expect(first).toEqual({ kind: "signed_out", login: "/oauth/web" });
    const to = await beginSignIn(store, "/oauth/web", "/artifacts/ar_A");
    const entry = await handleMock(scenario, { method: "GET", url: to, headers: {}, body: "" });
    const hash = (entry.headers?.["location"] ?? "").split("#")[1] ?? "";
    const { place, replaced } = placeOf(hash, store);
    const s = await boot(clientOf(scenario), place);
    expect(s).toMatchObject({ kind: "ready", session: { mode: "server" } });
    expect(replaced).toEqual([undefined, "/artifacts/ar_A"]);
    expect(store.m.has(SIGN_IN_KEY)).toBe(false);
  });

  it("the person signed out: the first load does not go to sign in, until a sign-in is completed", async () => {
    const scenario = scenarioFrom("server,unauthenticated");
    const [store, shared] = [memory(), memory()];
    const went: string[] = [];
    const load = (hash = "") =>
      boot(clientOf(scenario), {
        ...placeOf(hash, store).place,
        shared,
        start: { path: "/slots", go: (url) => void went.push(url) },
      });
    keepSignedOut(shared);
    expect(await load()).toEqual({ kind: "signed_out", login: "/oauth/web" });
    expect(went).toEqual([]);
    const to = await beginSignIn(store, "/oauth/web", "/slots");
    const entry = await handleMock(scenario, { method: "GET", url: to, headers: {}, body: "" });
    expect(await load((entry.headers?.["location"] ?? "").split("#")[1])).toMatchObject({
      kind: "ready",
    });
    expect(hasSignedOut(shared)).toBe(false);
    scenario.signedIn = false;
    expect(await load()).toEqual({ kind: "signing_in" });
    expect(went).toHaveLength(1);
  });

  it("back from signing in: as the page was left, for the same person, and dropped by any other load", async () => {
    const scenario = scenarioFrom("server,ok");
    const me = (await clientOf(scenario).readSession()).user.id;
    const back = async (o: { user?: string; hash?: string; signedOut?: true } = {}) => {
      const [store, shared] = [memory(), memory()];
      const to = await beginSignIn(store, "/oauth/web", "/slots");
      keepLeftAs(store, {
        at: Date.now(),
        user: o.user ?? me,
        path: "/slots",
        state: { of: "the table" },
        scroll: 40,
        opened: ["b1"],
      });
      if (o.signedOut) keepSignedOut(shared);
      const entry = await handleMock(scenario, { method: "GET", url: to, headers: {}, body: "" });
      const states: unknown[] = [];
      const s = await boot(clientOf(scenario), {
        hash: o.hash ?? (entry.headers?.["location"] ?? "").split("#")[1] ?? "",
        replace: (path, state) => void (path !== undefined && states.push(state)),
        store,
        shared,
      });
      expect(store.m.has(LEFT_AS_KEY)).toBe(false);
      return { left: s.kind === "ready" ? s.left : s.kind, states };
    };
    expect(await back()).toEqual({
      left: { state: { of: "the table" }, scroll: 40, opened: ["b1"] },
      states: [{ of: "the table" }],
    });
    expect(await back({ user: "us_other" })).toEqual({ left: undefined, states: [undefined] });
    expect(await back({ signedOut: true })).toEqual({ left: undefined, states: [undefined] });
    // No code: not back from signing in. One that is refused: not signed in.
    expect(await back({ hash: "" })).toEqual({ left: undefined, states: [] });
    expect((await back({ hash: "code=never-issued" })).states).toEqual([undefined]);
  });

  it("a redemption that fails: the verifier dropped, signed out with where to sign in again, back at the path and the fragment kept", async () => {
    const scenario = scenarioFrom("server,unauthenticated");
    const store = memory();
    await beginSignIn(store, "/oauth/web", "/shared/open#t=a-link");
    // A code the login entry never issued for this verifier.
    const { place, replaced } = placeOf("code=mock-code-9", store);
    const s = await boot(clientOf(scenario), place);
    expect(replaced).toEqual([undefined, "/shared/open#t=a-link"]);
    expect(s).toEqual({ kind: "signed_out", login: "/oauth/web", failed: "code_invalid" });
    expect(store.m.has(SIGN_IN_KEY)).toBe(false);
  });

  it("server mode, the first load with no session and no code: the sign-in started at once, the path kept", async () => {
    const store = memory();
    const gone: string[] = [];
    const place: BootPlace = {
      hash: "",
      replace: () => {},
      store,
      start: { path: "/artifacts/ar_A?x=1", go: (url) => void gone.push(url) },
    };
    const s = await boot(clientOf(scenarioFrom("server,unauthenticated")), place);
    expect(s).toEqual({ kind: "signing_in" });
    expect(gone).toHaveLength(1);
    expect(gone[0]).toMatch(/^\/oauth\/web\?code_challenge=[A-Za-z0-9_-]{43}$/);
    expect(JSON.parse(store.m.get(SIGN_IN_KEY) ?? "{}")).toMatchObject({
      path: "/artifacts/ar_A?x=1",
    });
  });

  it("a redemption that failed, on the first load: the signed-out page, nothing started (no back and forth)", async () => {
    const store = memory();
    await beginSignIn(store, "/oauth/web", "/");
    const gone: string[] = [];
    const place: BootPlace = {
      hash: "code=mock-code-9",
      replace: () => {},
      store,
      start: { path: "/", go: (url) => void gone.push(url) },
    };
    const s = await boot(clientOf(scenarioFrom("server,unauthenticated")), place);
    expect(s).toEqual({ kind: "signed_out", login: "/oauth/web", failed: "code_invalid" });
    expect(gone).toEqual([]);
  });

  it("local mode, the first load with no session: signed out, nothing started (there is no login entry)", async () => {
    const gone: string[] = [];
    const place: BootPlace = {
      hash: "",
      replace: () => {},
      store: memory(),
      start: { path: "/", go: (url) => void gone.push(url) },
    };
    const s = await boot(clientOf(scenarioFrom("local,unauthenticated")), place);
    expect(s).toEqual({ kind: "signed_out", login: undefined });
    expect(gone).toEqual([]);
  });

  it("no code and no session: signed out, with no login address in local mode", async () => {
    const s = await boot(clientOf(scenarioFrom("local,unauthenticated")), placeOf("").place);
    expect(s).toEqual({ kind: "signed_out", login: undefined });
  });

  it("whatever throws on the way is a failed state, never a rejection: a fragment that does not decode, the address not replaced", async () => {
    const client = clientOf(scenarioFrom("local,unauthenticated"));
    expect(await boot(client, placeOf("code=%E0").place)).toMatchObject({ kind: "failed" });
    const store = memory();
    const throwing: BootPlace = {
      hash: "code=from-saveslot-open",
      replace: () => {
        throw new Error("history refused");
      },
      store,
    };
    expect(await boot(client, throwing)).toEqual({
      kind: "failed",
      error: "Error: history refused",
    });
  });

  it("local mode: a page reloaded has no token, and is signed out (saveslot open again)", async () => {
    const scenario = scenarioFrom("local");
    const first = await boot(clientOf(scenario), placeOf("code=from-saveslot-open").place);
    expect(first).toMatchObject({ kind: "ready" });
    // Reloaded: a new client, no token in memory, no code in the address.
    expect(await boot(clientOf(scenario), placeOf("").place)).toEqual({
      kind: "signed_out",
      login: undefined,
    });
  });
});
