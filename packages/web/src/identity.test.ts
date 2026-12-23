// A page learns that another user signed in (./identity.ts, ./client.ts). Two users' pages in a
// real browser are in ./activity-hub.browser.test.ts.

import { describe, expect, it } from "vitest";
import type { ChannelLike } from "./activity-hub.ts";
import { WebClient } from "./client.ts";
import { announceUser } from "./identity.ts";

describe("announceUser", () => {
  it("tells the pages of another user, not those of the same, and none after it stopped", () => {
    const open = new Set<ChannelLike>();
    const channel = (): ChannelLike => {
      const c: ChannelLike = {
        onmessage: null,
        postMessage: (data) => {
          for (const o of open) if (o !== c) o.onmessage?.({ data });
        },
        close: () => void open.delete(c),
      };
      open.add(c);
      return c;
    };
    const told: string[] = [];
    announceUser(channel, "u_1", () => told.push("first"));
    announceUser(channel, "u_1", () => told.push("second"));
    expect(told).toEqual([]);
    const stop = announceUser(channel, "u_2", () => told.push("third"));
    expect(told).toEqual(["first", "second"]);
    stop();
    announceUser(channel, "u_1", () => told.push("fourth"));
    expect(told).toEqual(["first", "second"]);
  });
});

describe("a session that is another user's after csrf_mismatch", () => {
  const session = (id: string, csrf: string) => ({
    user: { id, name: id },
    mode: "server",
    expires_at: "2026-12-24T00:00:00.000Z",
    csrf,
    features: [],
    version: "0.0.0",
  });
  /** A service whose cookie's session can be replaced: whoever asks is answered as `now`. */
  const client = (then: string) => {
    let now = session("u_1", "a");
    const sent: string[] = [];
    const c = new WebClient({
      fetch: async (input, init) => {
        const url = String(input);
        const given = new Headers(init?.headers).get("x-csrf-token");
        sent.push(`${init?.method ?? "GET"} ${url}`);
        if (url === "/web/session") return new Response(JSON.stringify(now));
        return given === now.csrf
          ? new Response(JSON.stringify({ of: now.user.id }))
          : new Response(JSON.stringify({ error: { code: "csrf_mismatch" } }), { status: 403 });
      },
    });
    const of = (start: string) => sent.filter((r) => r.startsWith(start)).length;
    return { c, of, change: (csrf = "b") => (now = session(then, csrf)) };
  };

  for (const [name, start, ask] of [
    ["a write", "DELETE", (c: WebClient) => c.deleteArtifact("ar_1", "1.0")],
    ["a reading", "GET /web/artifacts", (c: WebClient) => c.listArtifacts()],
  ] as const) {
    it(`${name} is not sent again as that user, and the page is told`, async () => {
      const { c, of, change } = client("u_2");
      await c.readSession();
      const told: string[] = [];
      c.onUserChange = (s) => told.push(s.user.id);
      change();
      await expect(ask(c)).rejects.toMatchObject({ code: "csrf_mismatch" });
      expect(told).toEqual(["u_2"]);
      expect(of(start)).toBe(1);
      expect(c.session?.user.id).toBe("u_1");
    });

    it(`${name}, the same user's new session: sent once more, and the next at once`, async () => {
      const { c, of, change } = client("u_1");
      await c.readSession();
      c.onUserChange = () => {
        throw new Error("not another user");
      };
      change();
      await ask(c);
      expect([of(start), of("GET /web/session")]).toEqual([2, 2]);
      await ask(c);
      expect([of(start), of("GET /web/session")]).toEqual([3, 2]);
    });
  }

  it("a request refused after the session was read again for something else is not sent again", async () => {
    // Read again after another tab said so, or for another request refused.
    for (const reread of [
      (c: WebClient) => c.readSession(),
      (c: WebClient) => c.listArtifacts().catch(() => {}),
    ]) {
      const { c, of, change } = client("u_2");
      await c.readSession();
      change();
      const write = c.deleteArtifact("ar_1", "1.0");
      await reread(c);
      await expect(write).rejects.toMatchObject({ code: "csrf_mismatch" });
      await expect(c.deleteArtifact("ar_1", "1.0")).rejects.toMatchObject({
        code: "csrf_mismatch",
      });
      expect(of("DELETE")).toBe(2);
    }
  });

  it("refused each time (a session replaced again and again): sent twice, not more", async () => {
    let asked = 0;
    const c = new WebClient({
      fetch: async (input) => {
        if (String(input) === "/web/session")
          return new Response(JSON.stringify(session("u_1", "a")));
        asked += 1;
        return new Response(JSON.stringify({ error: { code: "csrf_mismatch" } }), { status: 403 });
      },
    });
    await c.readSession();
    await expect(c.listArtifacts()).rejects.toMatchObject({ code: "csrf_mismatch" });
    expect(asked).toBe(2);
  });

  it("voided while it was answered (401): the same user's new session goes on; with none, 401", async () => {
    let now: ReturnType<typeof session> | undefined = session("u_1", "a");
    let voided = false;
    const c = new WebClient({
      fetch: async (input) => {
        const none = new Response(JSON.stringify({ error: { code: "unauthenticated" } }), {
          status: 401,
        });
        if (String(input) === "/web/session")
          return now === undefined ? none : new Response(JSON.stringify(now));
        if (now !== undefined && !voided) return new Response("{}");
        voided = false;
        return none;
      },
    });
    await c.readSession();
    now = session("u_1", "b");
    voided = true;
    await c.getActivity({ after: "end", wait_ms: 25_000 });
    now = undefined;
    await expect(c.getActivity({ after: "end" })).rejects.toMatchObject({ status: 401 });
    // Another user's: told, and not a 401, which a page takes for a sign-out.
    const told: string[] = [];
    c.onUserChange = (x) => told.push(x.user.id);
    now = session("u_2", "c");
    voided = true;
    await expect(c.getActivity({ after: "end" })).rejects.toMatchObject({
      status: 403,
      code: "csrf_mismatch",
    });
    expect(told).toEqual(["u_2"]);
  });

  it("answered 401 while the session cannot be read (a 5xx): that error, not a sign-out", async () => {
    let up = true;
    const c = new WebClient({
      fetch: async (input) => {
        if (up) return new Response(JSON.stringify(session("u_1", "a")));
        return String(input) === "/web/session"
          ? new Response("", { status: 503 })
          : new Response(JSON.stringify({ error: { code: "unauthenticated" } }), { status: 401 });
      },
    });
    await c.readSession();
    up = false;
    let unread = 0;
    c.onSessionUnread = () => {
      unread += 1;
    };
    await expect(c.listArtifacts()).rejects.toMatchObject({ status: 503 });
    expect(unread).toBe(1);
  });
});
