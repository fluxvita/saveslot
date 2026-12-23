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
  const client = (then: string) => {
    let now = session("u_1", "a");
    const sent: string[] = [];
    const c = new WebClient({
      fetch: async (input, init) => {
        const method = init?.method ?? "GET";
        sent.push(`${method} ${String(input)}`);
        if (method === "GET") return new Response(JSON.stringify(now));
        const given = new Headers(init?.headers).get("x-csrf-token");
        return given === now.csrf
          ? new Response("{}")
          : new Response(JSON.stringify({ error: { code: "csrf_mismatch" } }), { status: 403 });
      },
    });
    return { c, sent, change: () => (now = session(then, "b")) };
  };

  it("the request is not sent again as that user, and the page is told", async () => {
    const { c, sent, change } = client("u_2");
    await c.readSession();
    const told: string[] = [];
    c.onUserChange = (s) => told.push(s.user.id);
    change();
    await expect(c.deleteArtifact("ar_1", "1.0")).rejects.toMatchObject({
      code: "csrf_mismatch",
    });
    expect(told).toEqual(["u_2"]);
    expect(sent.filter((r) => r.startsWith("DELETE"))).toHaveLength(1);
  });

  it("the same user's new session: sent once more, as before", async () => {
    const { c, sent, change } = client("u_1");
    await c.readSession();
    c.onUserChange = () => {
      throw new Error("not another user");
    };
    change();
    await c.deleteArtifact("ar_1", "1.0");
    expect(sent.filter((r) => r.startsWith("DELETE"))).toHaveLength(2);
  });
});
