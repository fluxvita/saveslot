// Direct issuing after a recent sign-in (13-web-viewer/08-reverification), in the control database:
// when a mark is given, and how many. Over HTTP: packages/daemon/src/confirmations.test.ts.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { initOAuthTables, type OAuthStore, openOAuthStore } from "./oauth-store.ts";
import { markRecentLogin, RECENT_LOGIN_LIMIT, withinRecentLogin } from "./recent-login.ts";
import { initControlPlane } from "./server-control-plane.ts";

const root = mkdtempSync(join(tmpdir(), "saveslot-recent-login-"));
const TENANT = `tn_${"6".repeat(26)}` as const;
const USER = `u_${"7".repeat(26)}` as const;
const OTHER = `u_${"8".repeat(26)}` as const;
let db: TenantStore;
let oauth: OAuthStore;
beforeAll(async () => {
  db = await testBackend().open({ kind: "pglite", dir: join(root, "c") }, { create: true });
  await initControlPlane(db);
  await initOAuthTables(db);
  oauth = await openOAuthStore(db);
  await db.write((tx) =>
    tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c1', 'd1', 'active')",
      [TENANT, USER],
    ),
  );
}, 120_000);
afterAll(async () => {
  await db.close();
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
/** A console session whose person signed in at `at`. */
const session = async (sid: string, at: string | undefined, user: string = USER) => {
  const grant = `og_${++n}`;
  await db.write((tx) =>
    tx.query(
      `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
           login_sid, auth_time)
         VALUES ($1, 'session', $2, $3, 'saveslot-console', 'r', $4, $5, $6)`,
      [grant, user, TENANT, new Date().toISOString(), sid, at ?? null],
    ),
  );
  return { from: "console", grant, sid } as const;
};
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const mark = (asker: Awaited<ReturnType<typeof session>>, seconds = 600) =>
  markRecentLogin(db, { user: USER, tenant: TENANT, asker, seconds });

describe("a connection issued soon after the person signed in", () => {
  it("is marked by the ID it is to have, within the time set and no longer", async () => {
    const id = await mark(await session("a", ago(590)));
    expect(id).toMatch(/^ci_/);
    expect([...(await oauth.recentLoginIssues(TENANT))]).toEqual([id]);
    expect(await mark(await session("b", ago(610)))).toBeUndefined();
    expect(await mark(await session("c", ago(610)), 3600)).toMatch(/^ci_/);
    expect(await mark(await session("d", undefined))).toBeUndefined();
    // 0 is never, a clock ahead of this one included.
    expect(await mark(await session("e", ago(-5)), 0)).toBeUndefined();
    expect((await oauth.recentLoginIssues(TENANT)).size).toBe(2);
  });

  it(`${RECENT_LOGIN_LIMIT} for one signing in, whichever sessions ask and however many at once`, async () => {
    const at = ago(60);
    const [x, y] = [await session("f", at), await session("f", at)];
    const got = await Promise.all([x, y, x, y, x, y].map((s) => mark(s)));
    expect(got.filter((i) => i !== undefined)).toHaveLength(RECENT_LOGIN_LIMIT);
    // Another platform session with that instant is of the same signing in.
    expect(await mark(await session("g", at))).toBeUndefined();
    // Another signing in, of the same platform session.
    expect(await mark(await session("f", ago(30)))).toBeDefined();
  });

  it("not for a grant voided, of another user, or of another platform session", async () => {
    const at = ago(60);
    const voided = await session("h", at);
    await oauth.voidGrant(voided.grant, new Date().toISOString());
    const other = await session("h", at, OTHER);
    const moved = { ...(await session("h", at)), sid: "i" };
    for (const s of [voided, other, moved])
      await expect(mark(s)).rejects.toMatchObject({ name: "PendingRefused", why: "session_ended" });
  });

  it("only within the default scopes, and for slots listed", () => {
    const slots = [{ id: "sl_1", name: "ledger" }];
    const scopes = ["saveslot.read", "saveslot.write", "saveslot.schema"];
    expect(withinRecentLogin({ scopes, slots })).toBe(true);
    for (const o of [
      { scopes: [...scopes, "saveslot.delete"], slots },
      { scopes: [...scopes, "saveslot.artifact"], slots },
      { scopes, slots: "all" },
      { scopes, slots: [] },
      { scopes },
      { slots },
    ])
      expect(withinRecentLogin(o)).toBe(false);
  });
});

// PostgreSQL only: PGlite has one connection, and a store of PostgreSQL's is one, on which writes
// wait for each other anyway. Two processes of a deployment are two.
describe.skipIf(TEST_BACKEND !== "postgres")("two asked for at once on two connections", () => {
  it("the second waits for the first's mark, and is no fourth", async () => {
    const at = ago(60);
    const s = await session("two", at);
    for (let i = 1; i < RECENT_LOGIN_LIMIT; i++) expect(await mark(s)).toBeDefined();
    const second = await secondConnection(join(root, "c"));
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let reached!: () => void;
      const there = new Promise<void>((r) => {
        reached = r;
      });
      // The last there is, marked and not yet committed.
      const held: Parameters<typeof markRecentLogin>[0] = {
        write: (fn) =>
          db.write(async (tx) => {
            const r = await fn(tx);
            reached();
            await gate;
            return r;
          }),
      };
      const o = { user: USER, tenant: TENANT, asker: s, seconds: 600 };
      const first = markRecentLogin(held, o);
      await there;
      let answered = false;
      const other = markRecentLogin(second, o).finally(() => {
        answered = true;
      });
      await new Promise((r) => setTimeout(r, 300));
      const waited = !answered;
      release();
      expect(await first).toBeDefined();
      expect([waited, await other]).toEqual([true, undefined]);
    } finally {
      await second.close();
    }
  });
});
