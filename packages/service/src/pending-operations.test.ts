// Operations waiting to be confirmed (13-web-viewer/08-reverification «Pending operations»): the
// same cases on the control database, on either backend, and in the local mode's memory; then what
// only the control database has: a sign-out, revoke-all and the sweep. Fictional IDs.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import {
  initOAuthTables,
  type OAuthStore,
  openOAuthStore,
  voidLoginGrants,
} from "./oauth-store.ts";
import {
  type Asker,
  ControlPendingOperations,
  claimOnPage,
  EXECUTING_SECONDS,
  LocalPendingOperations,
  type NewPending,
  PENDING_ID,
  PENDING_KEPT_SECONDS,
  PENDING_LIMIT,
  PENDING_SECONDS,
  type PendingOperations,
} from "./pending-operations.ts";
import { initControlPlane } from "./server-control-plane.ts";
import { initWebTables, revokeAllWebSessions } from "./web-sessions.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-pending-operations-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const TENANT = `tn_${"6".repeat(26)}` as const;
const USER = `u_${"7".repeat(26)}` as const;
const OTHER = `u_${"8".repeat(26)}` as const;
const FAR = "2099-01-01T00:00:00.000Z";

const viewer = (session: string): Asker => ({ from: "viewer", session });
const asked = (o: Partial<NewPending> = {}): NewPending => ({
  user: USER,
  tenant: TENANT,
  asker: viewer("s1"),
  kind: "connections.issue",
  params: { v: 1, name: "phone", scopes: ["saveslot.read"] },
  ...o,
});
const refused = (why: string) => expect.objectContaining({ name: "PendingRefused", why });

interface Bench {
  readonly ops: PendingOperations;
  /** Moves every recorded instant back, as if this many seconds had passed. */
  readonly pass: (seconds: number) => Promise<void>;
  /** What clears those long over, where something other than their being read does. */
  readonly clear: () => Promise<void>;
  /** Ends the web session. */
  readonly end: (session: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

let n = 0;
let db: TenantStore;
let oauth: OAuthStore;
async function control(): Promise<Bench> {
  db = await testBackend().open({ kind: "pglite", dir: join(root, String(n++)) }, { create: true });
  await initControlPlane(db);
  await initOAuthTables(db);
  await initWebTables(db);
  oauth = await openOAuthStore(db);
  await db.write(async (tx) => {
    await tx.query(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c1', 'd1', 'active')",
      [TENANT, USER],
    );
    for (const [s, user, login, sid] of [
      ["s1", USER, "l1", "p1"],
      ["s2", USER, "l2", "p2"],
      ["s3", OTHER, "l3", "p3"],
    ] as const)
      await tx.query(
        `INSERT INTO web_sessions (token_hash, user_id, login, login_sid, name, code_hash,
             established_at, expires_at) VALUES ($1, $2, $3, $4, 'someone', $1, $5, $6)`,
        [s, user, login, sid, "2026-11-21T08:00:00.000Z", FAR],
      );
  });
  return {
    ops: new ControlPendingOperations(db),
    pass: async (seconds) => {
      await db.write(async (tx) => {
        const r = await tx.query<{ id: string } & Record<string, string | null>>(
          "SELECT id, created_at, expires_at, started_at, ended_at FROM pending_operations",
        );
        for (const { id, ...at } of r.rows)
          for (const [column, v] of Object.entries(at))
            if (v !== null)
              await tx.query(`UPDATE pending_operations SET ${column} = $1 WHERE id = $2`, [
                new Date(Date.parse(v as string) - seconds * 1000).toISOString(),
                id,
              ]);
      });
    },
    clear: async () => void (await oauth.sweep(new Date().toISOString())),
    end: async (session) => {
      const login = session.replace("s", "l");
      await db.write((tx) => voidLoginGrants(tx, USER, { login }, new Date().toISOString()));
    },
    close: () => db.close(),
  };
}

async function local(): Promise<Bench> {
  let now = Date.parse("2026-11-21T08:00:00.000Z");
  const ended = new Set<string>();
  return {
    ops: new LocalPendingOperations({
      now: () => new Date(now).toISOString(),
      live: (s) => !ended.has(s) && ["s1", "s2", "s3"].includes(s),
    }),
    pass: async (seconds) => {
      now += seconds * 1000;
    },
    clear: async () => {},
    end: async (s) => {
      ended.add(s);
    },
    close: async () => {},
  };
}

describe.each([
  ["the control database", control],
  ["memory", local],
])("operations waiting to be confirmed, in %s", (_, make) => {
  let b: Bench;
  beforeEach(async () => {
    b = await make();
  }, T);
  afterEach(() => b.close());

  it("records what was asked, for ten minutes, and gives it to its user only", async () => {
    const p = await b.ops.begin(asked());
    expect(p.id).toMatch(PENDING_ID);
    expect(p).toMatchObject({
      user: USER,
      tenant: TENANT,
      kind: "connections.issue",
      params: { v: 1, name: "phone", scopes: ["saveslot.read"] },
      status: "waiting",
    });
    expect(Date.parse(p.expiresAt) - Date.parse(p.createdAt)).toBe(PENDING_SECONDS * 1000);
    expect(await b.ops.get(USER, p.id)).toEqual(p);
    expect(await b.ops.waiting(USER)).toEqual([p]);
    expect(await b.ops.get(OTHER, p.id)).toBeUndefined();
    expect(await b.ops.waiting(OTHER)).toEqual([]);
    expect(await b.ops.claim(OTHER, p.id)).toBeUndefined();
    expect(await b.ops.reject(OTHER, p.id)).toBeUndefined();
    expect(await b.ops.rejectAll(OTHER)).toEqual([]);
    expect((await b.ops.get(USER, p.id))?.status).toBe("waiting");
  });

  it("the hash is of the parameters, whatever order they came in", async () => {
    const one = await b.ops.begin(asked({ params: { v: 1, a: 1, b: { c: 2, d: 3 } } }));
    const two = await b.ops.begin(asked({ params: { b: { d: 3, c: 2 }, a: 1, v: 1 } }));
    const three = await b.ops.begin(asked({ params: { v: 1, a: 1, b: { c: 2, d: 4 } } }));
    expect(two.paramsHash).toBe(one.paramsHash);
    expect(three.paramsHash).not.toBe(one.paramsHash);
  });

  it("is executed by one of two that confirm it at once, and by nobody after", async () => {
    const p = await b.ops.begin(asked());
    const got = await Promise.all([b.ops.claim(USER, p.id), b.ops.claim(USER, p.id)]);
    expect(got.filter((x) => x !== undefined)).toHaveLength(1);
    expect((await b.ops.get(USER, p.id))?.status).toBe("executing");
    expect(await b.ops.reject(USER, p.id)).toBeUndefined();
    expect(await b.ops.settle(p.id, "executed")).toBe(true);
    expect(await b.ops.settle(p.id, "failed")).toBe(false);
    expect((await b.ops.get(USER, p.id))?.status).toBe("executed");
    expect(await b.ops.claim(USER, p.id)).toBeUndefined();
  });

  it("one released waits again; what is not executing is neither settled nor released", async () => {
    const p = await b.ops.begin(asked());
    expect(await b.ops.settle(p.id, "executed")).toBe(false);
    expect(await b.ops.release(p.id)).toBe(false);
    await b.ops.claim(USER, p.id);
    expect(await b.ops.release(p.id)).toBe(true);
    expect((await b.ops.claim(USER, p.id))?.status).toBe("executing");
  });

  it("expires after ten minutes, then can be neither executed nor rejected", async () => {
    const p = await b.ops.begin(asked());
    await b.pass(PENDING_SECONDS);
    expect((await b.ops.get(USER, p.id))?.status).toBe("expired");
    expect(await b.ops.waiting(USER)).toEqual([]);
    expect(await b.ops.claim(USER, p.id)).toBeUndefined();
    expect(await b.ops.reject(USER, p.id)).toBeUndefined();
  });

  it("one left executing counts as failed after five minutes", async () => {
    const p = await b.ops.begin(asked());
    await b.ops.claim(USER, p.id);
    await b.pass(EXECUTING_SECONDS - 5);
    expect((await b.ops.get(USER, p.id))?.status).toBe("executing");
    await b.pass(5);
    expect((await b.ops.get(USER, p.id))?.status).toBe("failed");
  });

  it("rejects one, or every one waiting", async () => {
    const [p, q, r] = [
      await b.ops.begin(asked()),
      await b.ops.begin(asked({ asker: viewer("s2") })),
      await b.ops.begin(asked()),
    ];
    expect((await b.ops.reject(USER, p.id))?.status).toBe("rejected");
    expect((await b.ops.rejectAll(USER)).map((x) => x.id).sort()).toEqual([q.id, r.id].sort());
    expect(await b.ops.waiting(USER)).toEqual([]);
  });

  it(`takes ${PENDING_LIMIT} waiting a user, from every session, and says when the next will do`, async () => {
    const first = await b.ops.begin(asked());
    await b.pass(60);
    for (let i = 1; i < PENDING_LIMIT; i++)
      await b.ops.begin(asked({ asker: viewer(i % 2 === 0 ? "s1" : "s2") }));
    const e = await b.ops.begin(asked()).catch((x: unknown) => x);
    expect(e).toEqual(refused("limit"));
    const after = (e as { retryAfter: number }).retryAfter;
    expect(after).toBeGreaterThan(PENDING_SECONDS - 60 - 30);
    expect(after).toBeLessThanOrEqual(PENDING_SECONDS - 60);
    // Another user's own are not counted, and one ended makes room.
    await b.ops.begin(asked({ user: OTHER, asker: viewer("s3") }));
    await b.ops.reject(USER, first.id);
    await b.ops.begin(asked());
  });

  it("the same key while it waits gives the same one; used for something else it is refused", async () => {
    const key = { key: "k-1", fingerprint: "f-1" };
    const p = await b.ops.begin(asked({ key }));
    expect(await b.ops.begin(asked({ key }))).toEqual(p);
    await expect(b.ops.begin(asked({ key: { key: "k-1", fingerprint: "f-2" } }))).rejects.toEqual(
      refused("key_reuse"),
    );
    // The key is the session's: another's makes its own; no key, one each time.
    expect((await b.ops.begin(asked({ key, asker: viewer("s2") }))).id).not.toBe(p.id);
    expect((await b.ops.begin(asked())).id).not.toBe((await b.ops.begin(asked())).id);
    // It has ended: the key makes another, whatever it is for.
    await b.ops.reject(USER, p.id);
    const again = await b.ops.begin(asked({ key: { key: "k-1", fingerprint: "f-2" } }));
    expect(again.id).not.toBe(p.id);
  });

  it("the key of one that expired makes another", async () => {
    const key = { key: "k-1", fingerprint: "f-1" };
    const p = await b.ops.begin(asked({ key }));
    await b.pass(PENDING_SECONDS);
    expect((await b.ops.begin(asked({ key }))).id).not.toBe(p.id);
  });

  it("one long over is there no more", async () => {
    const p = await b.ops.begin(asked());
    await b.pass(PENDING_SECONDS + PENDING_KEPT_SECONDS + 60);
    await b.clear();
    expect(await b.ops.get(USER, p.id)).toBeUndefined();
  });

  it("a session that ends takes what it asked for and still waits, and nothing else", async () => {
    const mine = await b.ops.begin(asked());
    const running = await b.ops.begin(asked());
    await b.ops.claim(USER, running.id);
    const others = await b.ops.begin(asked({ asker: viewer("s2") }));
    await b.end("s1");
    expect((await b.ops.get(USER, mine.id))?.status).toBe("voided");
    expect((await b.ops.get(USER, running.id))?.status).toBe("executing");
    expect((await b.ops.waiting(USER)).map((x) => x.id)).toEqual([others.id]);
    expect(await b.ops.claim(USER, mine.id)).toBeUndefined();
    await expect(b.ops.begin(asked())).rejects.toEqual(refused("session_ended"));
  });

  it("one executing as its session ended is voided, not waiting, once released; one that ends is as it ended", async () => {
    const [back, done] = [await b.ops.begin(asked()), await b.ops.begin(asked())];
    await b.ops.claim(USER, back.id);
    await b.ops.claim(USER, done.id);
    await b.end("s1");
    expect(await b.ops.release(back.id)).toBe(true);
    expect((await b.ops.get(USER, back.id))?.status).toBe("voided");
    expect(await b.ops.waiting(USER)).toEqual([]);
    expect(await b.ops.claim(USER, back.id)).toBeUndefined();
    expect(await b.ops.settle(done.id, "executed")).toBe(true);
    expect((await b.ops.get(USER, done.id))?.status).toBe("executed");
  });
});

describe("in the control database only", () => {
  let b: Bench;
  beforeEach(async () => {
    b = await control();
  }, T);
  afterEach(() => b.close());

  // A sign-in finished while the recording waited must not count as made after it.
  it("is dated when it is written, not when its transaction began and then waited", async () => {
    let after = "";
    const slow = new ControlPendingOperations({
      write: (fn) =>
        db.write((tx) =>
          fn({
            ...tx,
            query: (async (sql: string, args?: never) => {
              const r = await tx.query(sql, args);
              if (sql.includes("pg_advisory_xact_lock")) {
                await tx.query("SELECT pg_sleep(0.3)");
                after = (
                  await tx.query<{ t: string }>(
                    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS t`,
                  )
                ).rows[0]?.t as string;
              }
              return r;
            }) as typeof tx.query,
          }),
        ),
    });
    const p = await slow.begin(asked());
    expect(after).not.toBe("");
    expect(p.createdAt >= after).toBe(true);
    const lasts = Date.parse(p.expiresAt) - Date.parse(p.createdAt);
    expect(Math.abs(lasts - PENDING_SECONDS * 1000)).toBeLessThanOrEqual(5);
  });

  it("a session of another user records nothing; its expiry is not judged here, by another clock than wrote it", async () => {
    await expect(b.ops.begin(asked({ asker: viewer("s3") }))).rejects.toEqual(
      refused("session_ended"),
    );
    // Authentication judges it on every request, by the service's clock (server-auth.ts).
    await db.write((tx) =>
      tx.query("UPDATE web_sessions SET expires_at = $1", ["2026-11-21T08:00:00.000Z"]),
    );
    expect((await b.ops.begin(asked())).status).toBe("waiting");
  });

  it.each([
    ["by the platform's session", { sid: "p1" }, ["voided", "waiting"]],
    ["of every login", { all: true }, ["voided", "voided"]],
  ] as const)("a sign-out %s voids what it covers", async (_, ended, want) => {
    const ids = [await b.ops.begin(asked()), await b.ops.begin(asked({ asker: viewer("s2") }))];
    await db.write((tx) => voidLoginGrants(tx, USER, ended, new Date().toISOString()));
    const now = await Promise.all(ids.map((p) => b.ops.get(USER, p.id)));
    expect(now.map((p) => p?.status)).toEqual(want);
  });

  // PostgreSQL only: a store is one connection, on which writes wait for each other anyway.
  it.skipIf(TEST_BACKEND !== "postgres")(
    "two at once on two connections: the second waits for the first, and is not one too many",
    async () => {
      for (let i = 1; i < PENDING_LIMIT; i++) await b.ops.begin(asked());
      const second = await secondConnection(join(root, String(n - 1)));
      try {
        let release!: () => void;
        const gate = new Promise<void>((r) => {
          release = r;
        });
        let reached!: () => void;
        const there = new Promise<void>((r) => {
          reached = r;
        });
        // The last there is room for, recorded and not yet committed.
        const held = new ControlPendingOperations({
          write: (fn) =>
            db.write(async (tx) => {
              const r = await fn(tx);
              reached();
              await gate;
              return r;
            }),
        });
        const first = held.begin(asked());
        await there;
        let answered = false;
        const other = new ControlPendingOperations(second)
          .begin(asked({ asker: viewer("s2") }))
          .catch((e: unknown) => e)
          .finally(() => {
            answered = true;
          });
        await new Promise((r) => setTimeout(r, 300));
        const waited = !answered;
        release();
        await first;
        expect([waited, await other]).toEqual([true, refused("limit")]);
        expect(await b.ops.waiting(USER)).toHaveLength(PENDING_LIMIT);
      } finally {
        await second.close();
      }
    },
  );

  it("a sign-out and a request at once leave nothing waiting", async () => {
    for (let i = 0; i < 5; i++) {
      await db.write((tx) =>
        tx.query(
          `INSERT INTO web_sessions (token_hash, user_id, login, name, code_hash, established_at,
               expires_at) VALUES ($1, $2, $1, 'someone', $1, $3, $4)`,
          [`r${i}`, USER, "2026-11-21T08:00:00.000Z", FAR],
        ),
      );
      const [made] = await Promise.allSettled([
        b.ops.begin(asked({ asker: viewer(`r${i}`) })),
        db.write((tx) => voidLoginGrants(tx, USER, { login: `r${i}` }, new Date().toISOString())),
      ]);
      if (made?.status === "rejected") expect(made.reason).toEqual(refused("session_ended"));
      expect(await b.ops.waiting(USER)).toEqual([]);
    }
  });

  it("revoke-all voids every one waiting, with the web tables or without them", async () => {
    await b.ops.begin(asked());
    await b.ops.begin(asked({ user: OTHER, asker: viewer("s3") }));
    expect(await revokeAllWebSessions(db)).toEqual({
      sessions: 3,
      codes: 0,
      pending: 2,
      public: 0,
    });
    await db.write(async (tx) => {
      await tx.query("UPDATE pending_operations SET state = 'waiting', ended_at = NULL");
      await tx.query("DROP TABLE web_sessions");
      await tx.query("DROP TABLE web_codes");
      await tx.query("DELETE FROM control_meta WHERE key LIKE 'web\\_%'");
    });
    expect(await revokeAllWebSessions(db)).toEqual({
      sessions: 0,
      codes: 0,
      pending: 2,
      public: 0,
    });
  });

  it("revoke-all while one is executing voids it once released", async () => {
    const p = await b.ops.begin(asked());
    await b.ops.claim(USER, p.id);
    expect((await revokeAllWebSessions(db)).pending).toBe(0);
    await b.ops.release(p.id);
    expect((await b.ops.get(USER, p.id))?.status).toBe("voided");
  });

  it("a session swept after its 12 hours is no sign-out: one released waits again", async () => {
    const p = await b.ops.begin(asked());
    await b.ops.claim(USER, p.id);
    await db.write((tx) => tx.query("DELETE FROM web_sessions WHERE token_hash = 's1'"));
    await b.ops.release(p.id);
    expect((await b.ops.get(USER, p.id))?.status).toBe("waiting");
  });

  it("the sweep keeps one for a day after it ended, or expired", async () => {
    const [ended, expired] = [await b.ops.begin(asked()), await b.ops.begin(asked())];
    await b.ops.reject(USER, ended.id);
    const sweep = () => oauth.sweep(new Date().toISOString());
    const left = async () =>
      (await db.read((tx) => tx.query<{ id: string }>("SELECT id FROM pending_operations"))).rows
        .map((r) => r.id)
        .sort();
    await b.pass(PENDING_KEPT_SECONDS - 30);
    await sweep();
    expect(await left()).toEqual([ended.id, expired.id].sort());
    await b.pass(60);
    await sweep();
    expect(await left()).toEqual([expired.id]);
    await b.pass(PENDING_SECONDS);
    await sweep();
    expect(await left()).toEqual([]);
  });

  describe("asked for by a console session", () => {
    const GRANT = "og_1";
    const console = (grant = GRANT, sid = "p1"): Asker => ({ from: "console", grant, sid });
    const grant = (id: string, o: { user?: string; sid?: string } = {}) =>
      db.write((tx) =>
        tx.query(
          `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
               login_sid) VALUES ($1, 'session', $2, $3, 'saveslot-console', 'r', $4, $5)`,
          [id, o.user ?? USER, TENANT, "2026-11-21T08:00:00.000Z", o.sid ?? "p1"],
        ),
      );
    const signOut = (ended: Parameters<typeof voidLoginGrants>[2]) =>
      db.write((tx) => voidLoginGrants(tx, USER, ended, new Date().toISOString()));
    const statusOf = async (id: string) => (await b.ops.get(USER, id))?.status;
    beforeEach(() => grant(GRANT));

    it("is recorded with its grant and its platform session, and nothing of a web session", async () => {
      const p = await b.ops.begin(asked({ asker: console() }));
      expect(p.asker).toEqual(console());
      expect((await b.ops.get(USER, p.id))?.asker).toEqual(console());
    });

    it("not for a grant voided, gone, of another user, or of another platform session", async () => {
      await grant("og_other", { user: OTHER });
      for (const asker of [console("og_none"), console("og_other"), console(GRANT, "p2")])
        await expect(b.ops.begin(asked({ asker }))).rejects.toEqual(refused("session_ended"));
      await oauth.voidGrant(GRANT, new Date().toISOString());
      await expect(b.ops.begin(asked({ asker: console() }))).rejects.toEqual(
        refused("session_ended"),
      );
    });

    it("the key holds within the platform session, whichever console session sends it", async () => {
      const key = { key: "k-1", fingerprint: "f-1" };
      const p = await b.ops.begin(asked({ asker: console(), key }));
      await grant("og_2");
      expect((await b.ops.begin(asked({ asker: console("og_2"), key }))).id).toBe(p.id);
      await grant("og_3", { sid: "p2" });
      expect((await b.ops.begin(asked({ asker: console("og_3", "p2"), key }))).id).not.toBe(p.id);
      expect((await b.ops.begin(asked({ key }))).id).not.toBe(p.id);
    });

    it("outlives the console session, and ends with the platform session, its grant cleared away or not", async () => {
      await grant("og_2", { sid: "p2" });
      const p = await b.ops.begin(asked({ asker: console() }));
      const q = await b.ops.begin(asked({ asker: console("og_2", "p2") }));
      await oauth.voidGrant(GRANT, new Date().toISOString());
      expect(await statusOf(p.id)).toBe("waiting");
      await db.write((tx) => tx.query("DELETE FROM oauth_grants WHERE id = $1", [GRANT]));
      expect(await statusOf(p.id)).toBe("waiting");
      await signOut({ login: "l1" });
      expect(await statusOf(p.id)).toBe("waiting");
      expect(await signOut({ sid: "p1" })).toMatchObject({ grants: 0 });
      expect([await statusOf(p.id), await statusOf(q.id)]).toEqual(["voided", "waiting"]);
      await signOut({ all: true });
      expect(await statusOf(q.id)).toBe("voided");
    });

    it("another user's of the same platform session's name is left", async () => {
      await grant("og_other", { user: OTHER });
      const p = await b.ops.begin(asked({ user: OTHER, asker: console("og_other") }));
      await signOut({ sid: "p1" });
      expect((await b.ops.get(OTHER, p.id))?.status).toBe("waiting");
    });

    it("one executing at the sign-out is voided if it is released", async () => {
      const p = await b.ops.begin(asked({ asker: console() }));
      await b.ops.claim(USER, p.id);
      await signOut({ sid: "p1" });
      expect(await statusOf(p.id)).toBe("executing");
      await b.ops.release(p.id);
      expect(await statusOf(p.id)).toBe("voided");
    });

    it("a sign-out and a request at once leave nothing waiting", async () => {
      for (let i = 0; i < 5; i++) {
        await grant(`og_r${i}`, { sid: `r${i}` });
        const [made] = await Promise.allSettled([
          b.ops.begin(asked({ asker: console(`og_r${i}`, `r${i}`) })),
          signOut({ sid: `r${i}` }),
        ]);
        if (made?.status === "rejected") expect(made.reason).toEqual(refused("session_ended"));
        expect(await b.ops.waiting(USER)).toEqual([]);
      }
    });

    it("whose grant a credential is of: a console session, the command line's, or one ended", async () => {
      expect(await oauth.consoleSession(GRANT)).toEqual(console());
      await db.write((tx) =>
        tx.query(
          `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
               login, login_sid) VALUES ('og_cli', 'session', $1, $2, 'saveslot-cli', 'r', $3, 'l1', 'p1')`,
          [USER, TENANT, "2026-11-21T08:00:00.000Z"],
        ),
      );
      expect(await oauth.consoleSession("og_cli")).toBeUndefined();
      await oauth.voidGrant(GRANT, new Date().toISOString());
      expect(await oauth.consoleSession(GRANT)).toBe("ended");
      expect(await oauth.consoleSession("og_none")).toBe("ended");
    });
  });

  describe("carried out from its page", () => {
    const NOW = "2026-11-21T08:00:05.000Z";
    const SHOWN = "2026-11-21T08:00:01.000Z";
    /** One waiting, with its link shown and its form handed out. */
    const shown = async (tag: string) => {
      const p = await b.ops.begin(asked());
      await db.write(async (tx) => {
        await tx.query("INSERT INTO web_forms (hash, bound_to, expires_at) VALUES ($1, $2, $3)", [
          `form-${tag}`,
          `page-${tag}`,
          FAR,
        ]);
        await tx.query(
          `INSERT INTO confirmations (hash, id, key_id, return_hash, account, tenant, kind, object,
               version, issuer, issued_at, expires_at, shown_at)
             VALUES ($1, $1, 'k1', $2, $3, $4, 'operation', $5, $6, '', $7, $8, $7)`,
          [`link-${tag}`, `back-${tag}`, USER, TENANT, p.id, p.paramsHash, SHOWN, FAR],
        );
      });
      return p.id;
    };
    const claim = (tag: string, id: string, login: string, o: { shownBy?: string } = {}) =>
      db.write((tx) =>
        claimOnPage(tx, {
          user: USER,
          id,
          login,
          form: { hash: `form-${tag}`, boundTo: `page-${tag}` },
          link: `link-${tag}`,
          now: NOW,
          shownBy: o.shownBy ?? NOW,
        }),
      );
    const not = (why: string) => expect.objectContaining({ name: "PageClaimRefused", why });
    const left = async () =>
      (
        await db.read((tx) =>
          tx.query<{ forms: number; links: number }>(
            `SELECT (SELECT count(*)::int FROM web_forms) AS forms,
               (SELECT count(*)::int FROM confirmations WHERE used_at IS NULL) AS links`,
          ),
        )
      ).rows[0];

    it("takes the operation, the form and the link at once, and once", async () => {
      const id = await shown("a");
      expect((await claim("a", id, "l1")).status).toBe("executing");
      expect(await left()).toEqual({ forms: 0, links: 0 });
      await expect(claim("a", id, "l1")).rejects.toEqual(not("not_waiting"));
    });

    it("one sign-in, one operation: the other still waits, its form and link good, for another sign-in", async () => {
      const [a, c] = [await shown("a"), await shown("c")];
      const both = await Promise.allSettled([claim("a", a, "l1"), claim("c", c, "l1")]);
      expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const lost = both.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(lost.reason).toEqual(not("login_used"));
      expect(await left()).toEqual({ forms: 1, links: 1 });
      const [tag, id] = both[0]?.status === "rejected" ? (["a", a] as const) : (["c", c] as const);
      expect((await b.ops.get(USER, id))?.status).toBe("waiting");
      expect((await claim(tag, id, "l2")).status).toBe("executing");
    });

    it.each([
      ["another page's form", "UPDATE web_forms SET bound_to = 'else'", "form", {}],
      ["a form past its time", `UPDATE web_forms SET expires_at = '${NOW}'`, "form", {}],
      ["a link used", `UPDATE confirmations SET used_at = '${SHOWN}'`, "link", {}],
      ["a link of another operation", "UPDATE confirmations SET object = 'cf_else'", "link", {}],
      ["a click too soon", "SELECT 1", "link", { shownBy: "2026-11-21T08:00:00.500Z" }],
    ] as const)("%s: nothing changes, and it still waits", async (_, sql, why, o) => {
      const id = await shown("a");
      await db.write((tx) => tx.query(sql));
      const before = await left();
      await expect(claim("a", id, "l1", o)).rejects.toEqual(not(why));
      expect((await b.ops.get(USER, id))?.status).toBe("waiting");
      expect(await left()).toEqual(before);
    });

    it("one released frees the sign-in, as nothing was done", async () => {
      const id = await shown("a");
      await claim("a", id, "l1");
      const ops = b.ops as ControlPendingOperations;
      expect(await ops.loginUsed("l1")).toBe(true);
      await ops.release(id);
      expect(await ops.loginUsed("l1")).toBe(false);
    });

    it("a sign-in that came back no newer is recorded on it", async () => {
      const id = await shown("a");
      expect((await b.ops.get(USER, id))?.reloginFailed).toBeUndefined();
      await (b.ops as ControlPendingOperations).reloginFailed(USER, id);
      expect((await b.ops.get(USER, id))?.reloginFailed).toBe(true);
    });
  });
});
