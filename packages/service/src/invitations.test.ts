// Inviting another account (02-architecture §9 «Inviting and confirming»), as far as sending,
// accepting, listing and withdrawing go, with a kind of access that only this file defines.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import type { TenantId, UserId } from "./control-plane.ts";
import {
  type AccessKind,
  acceptanceOf,
  type Invitation,
  Invitations,
  OPEN_INVITATIONS,
  shortCode,
} from "./invitations.ts";
import { initLocalAccounts } from "./local-accounts.ts";
import { initControlPlane } from "./server-control-plane.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-invitations-"));
const dir = join(root, "control");
const id = (p: string, c: string) => `${p}_${c.repeat(26)}`;
const TENANT = id("tn", "1") as TenantId;
const [OWNER, ANN, BEN] = ["1", "2", "3"].map((c) => id("u", c)) as [UserId, UserId, UserId];

let db: TenantStore;
let open: Invitations;

const what = (i: Invitation) => i.given["artifact"] as string;

/** What this file's kind has in the control database: a table of its own. */
const kind: AccessKind = {
  kind: "artifact",
  newResultId: () => "r1",
  control: {
    has: async (tx, i) =>
      (await tx.query("SELECT 1 FROM test_access WHERE result = $1", [i.resultId ?? null])).rows
        .length > 0,
    other: async (tx, i, user) =>
      (
        await tx.query<{ result: string }>(
          "SELECT result FROM test_access WHERE tenant = $1 AND what = $2 AND person = $3 AND result IS DISTINCT FROM $4",
          [i.tenant, what(i), user, i.resultId ?? null],
        )
      ).rows[0]?.result,
    put: async (tx, i, user, result) => {
      await tx.query("INSERT INTO test_access VALUES ($1, $2, $3, $4)", [
        result,
        i.tenant,
        what(i),
        user,
      ]);
    },
    remove: async (tx, i) => {
      await tx.query("DELETE FROM test_access WHERE result = $1", [i.resultId ?? null]);
    },
  },
  tenant: {
    covers: async (_, i) => what(i),
    state: async () => "absent",
    check: async () => {},
    write: async () => {},
    end: async () => "absent",
  },
};

beforeAll(async () => {
  db = await testBackend().open({ kind: "pglite", dir }, { create: true });
  await initControlPlane(db);
  await initLocalAccounts(db);
  await db.write((tx) =>
    tx.exec("CREATE TABLE test_access (result text, tenant text, what text, person text)"),
  );
  open = new Invitations(db, { artifact: kind });
}, T);
afterAll(async () => {
  await db?.close();
  await rm(root, { recursive: true, force: true });
}, T);

const sql = (text: string, values: readonly unknown[] = []) =>
  db.write((tx) => tx.query<Record<string, unknown>>(text, values as never));

beforeEach(async () => {
  await db.write((tx) =>
    tx.exec(
      "DELETE FROM invitations; DELETE FROM test_access; DELETE FROM tenants; DELETE FROM accounts",
    ),
  );
  for (const [i, u] of [OWNER, ANN, BEN].entries()) {
    await sql(
      "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, $2, 'x', 'active')",
      [u, `person${i}`],
    );
  }
  await sql(
    "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'd', 'active')",
    [TENANT, OWNER],
  );
}, T);

const send = (artifact = "ar_1") =>
  open.send({ tenant: TENANT, by: OWNER, kind: "artifact", given: { artifact } });
const past = (invitation: string) =>
  sql("UPDATE invitations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = $1", [invitation]);
/** As a confirmation leaves it once it has written in the control database. */
const stall = async (invitation: string, user: UserId, result = "r1") => {
  await sql("UPDATE invitations SET status = 'used', result_id = $2 WHERE id = $1", [
    invitation,
    result,
  ]);
  await sql("INSERT INTO test_access VALUES ($1, $2, 'ar_1', $3)", [result, TENANT, user]);
};
const states = async () => (await open.list(TENANT, "artifact")).map((i) => i.state);

describe("sending", () => {
  it("keeps the token's hash only, for seven days", async () => {
    const { invitation, token } = await send();
    expect(token.length).toBeGreaterThanOrEqual(22);
    expect(invitation).toMatchObject({
      state: "waiting",
      sentBy: OWNER,
      given: { artifact: "ar_1" },
    });
    expect(Date.parse(invitation.expiresAt) - Date.parse(invitation.createdAt)).toBe(
      7 * 86_400_000,
    );
    expect(JSON.stringify((await sql("SELECT * FROM invitations")).rows)).not.toContain(token);
  });

  it("has twenty open of a kind at most; one withdrawn or past its time makes room", async () => {
    const sent = [];
    for (let i = 0; i < OPEN_INVITATIONS; i++) sent.push((await send()).invitation.id);
    await expect(send()).rejects.toMatchObject({
      code: "rate_limited",
      detail: { reason: "quota", retry_after: expect.any(Number) },
    });
    await open.withdraw(TENANT, sent[0] as string);
    await send();
    await expect(send()).rejects.toMatchObject({ code: "rate_limited" });
    await past(sent[1] as string);
    await send();
  });

  it.runIf(TEST_BACKEND === "postgres")(
    "waits for another being sent, and then counts it",
    async () => {
      for (let i = 0; i < OPEN_INVITATIONS - 1; i++) await send();
      const other = await secondConnection(dir);
      try {
        const [reached, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
        // The twentieth, sent by another process and not committed yet.
        const twentieth = other.write(async (tx) => {
          await tx.query("SELECT 1 FROM tenants WHERE id = $1 FOR NO KEY UPDATE", [TENANT]);
          await tx.query(
            `INSERT INTO invitations (id, tenant, kind, token_hash, sent_by, status, created_at, expires_at, artifact)
               SELECT 'in_other', tenant, kind, 'other', sent_by, status, created_at, expires_at, artifact
                 FROM invitations LIMIT 1`,
          );
          reached.resolve();
          await go.promise;
        });
        await reached.promise;
        const mine = send().then(
          () => "sent",
          (e: { code?: string }) => e.code,
        );
        const early = await Promise.race([mine, new Promise((r) => setTimeout(r, 500, "waiting"))]);
        go.resolve();
        await twentieth;
        expect([early, await mine]).toEqual(["waiting", "rate_limited"]);
      } finally {
        await other.close();
      }
    },
  );

  it("is refused while the tenant is being deleted, and for a kind that is not defined", async () => {
    await sql("UPDATE tenants SET state = 'deleting'");
    await expect(send()).rejects.toMatchObject({ detail: { reason: "account_disabled" } });
    await sql("UPDATE tenants SET state = 'active'");
    await expect(
      open.send({ tenant: TENANT, by: OWNER, kind: "member", given: {} }),
    ).rejects.toThrow(/no kind member/);
    expect(await states()).toEqual([]);
  });
});

describe("accepting", () => {
  it("is for one person, who then sees the code the sender's list gives; nobody has access by it", async () => {
    const { invitation, token } = await send();
    expect(await open.look(token, ANN)).toMatchObject({ is: "open" });
    const code = shortCode(invitation.id, ANN);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(await open.accept(token, ANN, "Ann")).toMatchObject({ is: "accepted", code });
    expect(await open.accept(token, ANN, "Ann")).toMatchObject({ is: "accepted", code });
    expect(await open.accept(token, BEN, "Ben")).toEqual({ is: "gone" });
    expect(await open.list(TENANT, "artifact")).toMatchObject([
      { state: "accepted", acceptedBy: ANN, accountName: "Ann" },
    ]);
    expect(shortCode(invitation.id, BEN)).not.toBe(code);
    expect((await sql("SELECT * FROM test_access")).rows).toEqual([]);
  });

  it("tells apart only what is about the person: their own tenant, and what they have already", async () => {
    const { invitation, token } = await send();
    expect(await open.accept(token, OWNER, "o")).toEqual({ is: "own" });
    await sql("INSERT INTO test_access VALUES ('r0', $1, 'ar_1', $2)", [TENANT, ANN]);
    expect(await open.accept(token, ANN, "Ann")).toEqual({ is: "has_already", kind: "artifact" });
    expect(await open.look("no-such-token", ANN)).toEqual({ is: "gone" });
    await past(invitation.id);
    expect(await open.accept(token, BEN, "Ben")).toEqual({ is: "gone" });
    const second = await send();
    await open.withdraw(TENANT, second.invitation.id);
    expect(await open.accept(second.token, BEN, "Ben")).toEqual({ is: "gone" });
  });

  it.runIf(TEST_BACKEND === "postgres")(
    "judges the time once it has the locks: one that ran out while it waited is not accepted",
    async () => {
      const { invitation, token } = await send();
      await sql("UPDATE invitations SET expires_at = $2 WHERE id = $1", [
        invitation.id,
        new Date(Date.now() + 1_500).toISOString(),
      ]);
      const other = await secondConnection(dir);
      try {
        const held = Promise.withResolvers<void>();
        const holding = other.write(async (tx) => {
          await tx.query("SELECT 1 FROM invitations WHERE id = $1 FOR UPDATE", [invitation.id]);
          held.resolve();
          await tx.query("SELECT pg_sleep(3)");
        });
        await held.promise;
        // Begun while the invitation is good: the row is locked for longer than that.
        const accepted = open.accept(token, ANN, "Ann");
        await holding;
        expect(await accepted).toEqual({ is: "gone" });
        expect(await states()).toEqual(["expired"]);
      } finally {
        await other.close();
      }
    },
  );

  it("writes nothing for an account that is gone or disabled, or while the tenant is being deleted", async () => {
    const { token } = await send();
    await sql("UPDATE accounts SET state = 'disabled' WHERE id = $1", [ANN]);
    expect(await open.accept(token, ANN, "Ann")).toEqual({ is: "gone" });
    await sql("DELETE FROM accounts WHERE id = $1", [ANN]);
    expect(await open.accept(token, ANN, "Ann")).toEqual({ is: "gone" });
    await sql("UPDATE tenants SET state = 'purging'");
    expect(await open.accept(token, BEN, "Ben")).toEqual({ is: "unavailable" });
    expect(await states()).toEqual(["waiting"]);
  });

  it("opens no link of a kind that is not defined", async () => {
    const { token } = await send();
    expect(await new Invitations(db, {}).look(token, ANN)).toEqual({ is: "gone" });
  });
});

describe("withdrawing", () => {
  it("answers the same again, and forgets the account name", async () => {
    const { invitation, token } = await send();
    await open.accept(token, ANN, "Ann");
    const first = await open.withdraw(TENANT, invitation.id);
    expect(first).toMatchObject({ endResult: false, invitation: { state: "withdrawn" } });
    expect(first.invitation.accountName).toBeUndefined();
    expect(await open.withdraw(TENANT, invitation.id)).toEqual(first);
    expect(await open.look(token, ANN)).toEqual({ is: "gone" });
    expect(await states()).toEqual([]);
  });

  it("one stopped half way: the kind's row goes at once, and the result is marked to be ended", async () => {
    const { invitation, token } = await send();
    await open.accept(token, ANN, "Ann");
    await stall(invitation.id, ANN);
    expect(await states()).toEqual(["stalled"]);
    expect(await open.look(token, ANN)).toMatchObject({ is: "accepted" });
    expect(await open.withdraw(TENANT, invitation.id)).toMatchObject({ endResult: true });
    expect((await sql("SELECT * FROM test_access")).rows).toEqual([]);
    expect((await sql("SELECT end_result FROM invitations")).rows).toEqual([{ end_result: true }]);
  });

  it("is refused once written to the tenant, for another tenant's and for one not there", async () => {
    const { invitation, token } = await send();
    await open.accept(token, ANN, "Ann");
    await stall(invitation.id, ANN);
    await sql("UPDATE invitations SET written_at = 't' WHERE id = $1", [invitation.id]);
    await expect(open.withdraw(TENANT, invitation.id)).rejects.toMatchObject({
      detail: { reason: "invitation_used" },
    });
    expect((await sql("SELECT person FROM test_access")).rows).toEqual([{ person: ANN }]);
    for (const [t, i] of [
      [id("tn", "2"), invitation.id],
      [TENANT, "in_none"],
    ] as const) {
      await expect(open.withdraw(t as TenantId, i)).rejects.toMatchObject({
        code: "not_found",
        detail: { reason: "invitation" },
      });
    }
  });
});

it("past its time it is expired, one stopped half way too, and still to be withdrawn", async () => {
  const [a, b] = [await send(), await send()];
  await open.accept(b.token, ANN, "Ann");
  await stall(b.invitation.id, ANN);
  await past(a.invitation.id);
  await past(b.invitation.id);
  expect(await states()).toEqual(["expired", "expired"]);
  expect(await open.withdraw(TENANT, b.invitation.id)).toMatchObject({ endResult: true });
});

it("binds a confirmation to the person, and to what the kind adds", async () => {
  const { invitation } = await send();
  const of = (user: UserId, covers: unknown) => acceptanceOf(invitation, user, covers);
  expect(new Set([of(ANN, "h1"), of(BEN, "h1"), of(ANN, "h2")]).size).toBe(3);
  expect(of(ANN, { a: 1, b: 2 })).toBe(of(ANN, { b: 2, a: 1 }));
});
