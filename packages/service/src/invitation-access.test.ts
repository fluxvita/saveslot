// Giving the access an accepted invitation is for, and ending it (02-architecture §9 «Inviting and
// confirming»), with a kind of access that only this file defines: a row in the control database
// and a result in the tenant, both of which it takes to have the access.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import type { TenantEntry, TenantId, UserId } from "./control-plane.ts";
import { InvitationAccess, type InvitationAccessDeps } from "./invitation-access.ts";
import { createTestKindTables, endResult, testKind } from "./invitation-kind.fixture.ts";
import { Invitations } from "./invitations.ts";
import { initLocalAccounts } from "./local-accounts.ts";
import { initControlPlane } from "./server-control-plane.ts";
import { type OpenTenant, TenantPoolError } from "./tenant-pool.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-invitation-access-"));
const dir = join(root, "control");
const id = (p: string, c: string) => `${p}_${c.repeat(26)}`;
const TENANT = id("tn", "1") as TenantId;
const [OWNER, ANN, BEN, CAT] = ["1", "2", "3", "4"].map((c) => id("u", c)) as [
  UserId,
  UserId,
  UserId,
  UserId,
];

let db: TenantStore;
let store: TenantStore;
let invitations: Invitations;
/** What happens in the kind's write, before and after the result is written. */
let before: () => Promise<void> = async () => {};
let after: () => Promise<void> = async () => {};
/** What is given is as it was, or has changed. */
let version = 1;
let there = true;
/** How often the tenant was restored, which the row of this kind records. */
let restores = 0;
let reading: () => Promise<void> = async () => {};
let opens = true;

const kind = testKind({
  before: () => before(),
  after: () => after(),
  reading: () => reading(),
  get version() {
    return version;
  },
  get there() {
    return there;
  },
  get restores() {
    return restores;
  },
});

const entry = (database = "d"): TenantEntry => ({
  id: TENANT,
  owner: OWNER,
  ref: { kind: "postgres", cell: "c", database },
  state: "active",
});
/** The databases the pool was asked to lend. */
let lent: string[] = [];
const deps = (more: Partial<InvitationAccessDeps> = {}): InvitationAccessDeps => ({
  db,
  connect: async () =>
    TEST_BACKEND === "postgres"
      ? secondConnection(dir)
      : { write: (fn) => db.write(fn), close: async () => {} },
  control: { tenant: async () => entry() },
  pool: {
    use: async (tenant, fn, o) => {
      if (!opens) throw new TenantPoolError("unknown_tenant", "cannot be opened");
      if (o?.entry?.ref.kind === "postgres") lent.push(o.entry.ref.database);
      return fn({ tenant, store } as OpenTenant);
    },
  },
  kinds: { artifact: kind },
  invitations,
  ...more,
});
let access: InvitationAccess;

const sql = (text: string, values: readonly unknown[] = []) =>
  db.write((tx) => tx.query<Record<string, unknown>>(text, values as never));
const results = async () =>
  (await store.read((tx) => tx.query("SELECT id, person, ended FROM test_result ORDER BY id")))
    .rows as { id: string; person: string; ended: boolean }[];
/** Who has the access: the row in the control database, and its result valid in the tenant. */
const having = async () => {
  const valid = new Set((await results()).filter((r) => !r.ended).map((r) => r.id));
  const rows = (await sql("SELECT result, person FROM test_access ORDER BY person")).rows;
  return rows.filter((r) => valid.has(r["result"] as string)).map((r) => r["person"]);
};
const row = async (invitation: string) =>
  (await sql("SELECT * FROM invitations WHERE id = $1", [invitation])).rows[0] ?? {};
const past = (invitation: string, at = "2020-01-01T00:00:00.000Z") =>
  sql("UPDATE invitations SET expires_at = $2 WHERE id = $1", [invitation, at]);

/** One sent and accepted, and what its confirmation carries. */
async function accepted(user = ANN) {
  const { invitation, token } = await invitations.send({
    tenant: TENANT,
    by: OWNER,
    kind: "artifact",
    given: { artifact: "ar_1" },
  });
  await invitations.accept(token, user, "A name");
  const listed = await access.list(TENANT, "artifact");
  const acceptance = listed.find((x) => x.invitation.id === invitation.id)?.acceptance as string;
  return { id: invitation.id, confirmation: { tenant: TENANT, id: invitation.id, acceptance } };
}
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "done",
    (e: { code?: string; detail?: { reason?: string } }) => e.detail?.reason ?? e.code,
  );

/** What a confirmation is refused with; the early check, asked just before, says the same. */
async function refused(o: { tenant: typeof TENANT; id: string; acceptance: string }) {
  const early = await refusal(access.check(o));
  const said = await refusal(access.confirm(o));
  expect(early).toBe(said);
  return said;
}

beforeAll(async () => {
  db = await testBackend().open({ kind: "pglite", dir }, { create: true });
  store = await testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  await initControlPlane(db);
  await initLocalAccounts(db);
  await createTestKindTables(db, store);
  invitations = new Invitations(db, { artifact: kind });
}, T);
afterAll(async () => {
  await db?.close();
  await store?.close();
  await rm(root, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  before = after = reading = async () => {};
  version = 1;
  restores = 0;
  there = opens = true;
  lent = [];
  access = new InvitationAccess(deps());
  await store.write((tx) => tx.exec("DELETE FROM test_result"));
  await db.write((tx) =>
    tx.exec(
      "DELETE FROM invitations; DELETE FROM test_access; DELETE FROM tenants; DELETE FROM accounts",
    ),
  );
  for (const u of [OWNER, ANN, BEN, CAT]) {
    await sql(
      "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, $1, 'x', 'active')",
      [u],
    );
  }
  await sql(
    "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'd', 'active')",
    [TENANT, OWNER],
  );
}, T);

describe("confirming", () => {
  it("gives the access, once; sent again it answers the same", async () => {
    const a = await accepted();
    const before = await row(a.id);
    await access.check(a.confirmation);
    expect([await having(), await row(a.id)]).toEqual([[], before]);
    const first = await access.confirm(a.confirmation);
    expect(first).toMatchObject({ user: ANN, resultId: expect.any(String) });
    expect(first.invitation).toMatchObject({ state: "used" });
    expect(first.invitation).not.toHaveProperty("accountName");
    expect(await having()).toEqual([ANN]);
    expect(await row(a.id)).toMatchObject({ status: "used", account_name: null });
    expect((await access.confirm(a.confirmation)).resultId).toBe(first.resultId);
    expect(await results()).toHaveLength(1);
    expect(await access.list(TENANT, "artifact")).toEqual([]);
  });

  it("refuses what is not to be confirmed, writing nothing", async () => {
    const a = await accepted();
    const no = async (o = a.confirmation) => refused(o);
    expect(await no({ ...a.confirmation, id: "in_none" })).toBe("invitation");
    expect(await no({ ...a.confirmation, acceptance: "other" })).toBe("changed");
    version = 2;
    expect(await no()).toBe("changed");
    version = 1;
    there = false;
    expect(await no()).toBe("artifact");
    there = true;
    await sql("UPDATE accounts SET state = 'disabled' WHERE id = $1", [ANN]);
    expect(await no()).toBe("invitee_unavailable");
    await sql("UPDATE accounts SET state = 'active'");
    await sql(
      "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'e', 'deleting')",
      [id("tn", "2"), ANN],
    );
    expect(await no()).toBe("invitee_unavailable");
    await sql("DELETE FROM tenants WHERE owner = $1", [ANN]);
    await sql("UPDATE invitations SET accepted_by = $1", [OWNER]);
    expect(await no()).toBe("changed");
    const own = (await access.list(TENANT, "artifact"))[0]?.acceptance as string;
    expect(await no({ ...a.confirmation, acceptance: own })).toBe("invitee_is_owner");
    await sql("UPDATE invitations SET accepted_by = NULL, status = 'sent'");
    expect(await no()).toBe("invitation_not_accepted");
    await past(a.id);
    expect(await no()).toBe("invitation_expired");
    await access.withdraw(TENANT, a.id);
    expect(await no()).toBe("invitation_withdrawn");
    expect([await results(), (await sql("SELECT * FROM test_access")).rows]).toEqual([[], []]);
  });

  it("stopped between the two writes: no access, and confirmed again it is finished, with one result", async () => {
    const a = await accepted();
    before = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    expect(await having()).toEqual([]);
    const listed = await access.list(TENANT, "artifact");
    expect(listed.map((x) => x.invitation.state)).toEqual(["stalled"]);
    before = async () => {};
    restores = 1;
    await access.confirm(a.confirmation);
    expect(await having()).toEqual([ANN]);
    expect(await results()).toHaveLength(1);
    // The row is written again, as the tenant is now, and is still one.
    expect((await sql("SELECT restores FROM test_access")).rows).toEqual([{ restores: 1 }]);
  });

  it("stopped before the time was recorded: listing records it, past its time too", async () => {
    const a = await accepted();
    after = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    await past(a.id);
    expect(await access.list(TENANT, "artifact")).toEqual([]);
    expect(await row(a.id)).toMatchObject({ written_at: expect.any(String), account_name: null });
    expect(await having()).toEqual([ANN]);
    after = async () => {};
    expect(await refusal(access.confirm(a.confirmation))).toBe("done");
  });

  it("what is given changed under the write: nothing given, and confirmed again on what it is", async () => {
    const a = await accepted();
    before = async () => {
      version = 2;
    };
    expect(await refusal(access.confirm(a.confirmation))).toBe("changed");
    expect([await having(), await results()]).toEqual([[], []]);
    before = async () => {};
    expect(await refusal(access.confirm(a.confirmation))).toBe("changed");
    const acceptance = (await access.list(TENANT, "artifact"))[0]?.acceptance as string;
    await access.confirm({ ...a.confirmation, acceptance });
    expect(await having()).toEqual([ANN]);
  });

  it("a second invitation to the same person: the one stopped half way first, then they have it already", async () => {
    const [a, b] = [await accepted(), await accepted()];
    before = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    before = async () => {};
    for (const of of ["check", "confirm"] as const)
      await expect(access[of](b.confirmation)).rejects.toMatchObject({
        detail: { reason: "invitation_unfinished", invitation: a.id },
      });
    // The one stopped half way can be confirmed, and once it is, not asked for again.
    await access.check(a.confirmation);
    await access.confirm(a.confirmation);
    expect(await refusal(access.check(a.confirmation))).toBe("invitation_used");
    expect(await refused(b.confirmation)).toBe("already_has_access");
    const other = await accepted(BEN);
    await access.confirm(other.confirmation);
    expect(await having()).toEqual([ANN, BEN]);
  });

  it("access taken away in the tenant: the invitation is not good for it again", async () => {
    const [a, b] = [await accepted(), await accepted()];
    const { resultId } = await access.confirm(a.confirmation);
    await store.write((tx) =>
      tx.query("UPDATE test_result SET ended = true WHERE id = $1", [resultId]),
    );
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_used");
    // The tenant restored to before the result: the same.
    await store.write((tx) => tx.exec("DELETE FROM test_result"));
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_used");
    // Another accepted before gives it, in the place of the first one's row, which gives nothing.
    await access.confirm(b.confirmation);
    expect((await sql("SELECT * FROM test_access")).rows).toHaveLength(1);
    expect(await having()).toEqual([ANN]);
  });

  it("the tenant does not answer in time: nothing is done", async () => {
    const a = await accepted();
    access = new InvitationAccess(deps({ tenantReadWaitMs: 50 }));
    const go = Promise.withResolvers<void>();
    reading = () => go.promise;
    expect(await refusal(access.confirm(a.confirmation))).toBe("unavailable");
    go.resolve();
    expect(await row(a.id)).toMatchObject({ status: "accepted", result_id: null });
  });

  it("one confirmation at a time has a connection; one that waits too long is told so, and the next still waits", async () => {
    const [a, b, c] = [await accepted(), await accepted(BEN), await accepted(CAT)];
    const go = Promise.withResolvers<void>();
    let [now, most] = [0, 0];
    const connect: InvitationAccessDeps["connect"] = async () => {
      most = Math.max(most, ++now);
      // The first holds its connection until it is let go.
      if (most === 1) await go.promise;
      const own = await deps().connect();
      return {
        write: (fn) => own.write(fn),
        close: async () => {
          await own.close();
          now--;
        },
      };
    };
    access = new InvitationAccess(deps({ connect, turnWaitMs: 300 }));
    const first = refusal(access.confirm(a.confirmation));
    expect(await refusal(access.confirm(b.confirmation))).toBe("unavailable");
    const third = refusal(access.confirm(c.confirmation));
    go.resolve();
    expect([await first, await third]).toEqual(["done", "done"]);
    expect(most).toBe(1);
    expect(await having()).toEqual([ANN, CAT]);
  });

  it("the tenant's database was swapped meanwhile: starts over on the one the directory names", async () => {
    const a = await accepted();
    let read = 0;
    access = new InvitationAccess(
      deps({ control: { tenant: async () => entry(read++ === 0 ? "old" : "d") } }),
    );
    await access.confirm(a.confirmation);
    expect(lent.slice(-2)).toEqual(["old", "d"]);
    expect(await having()).toEqual([ANN]);
  });

  it.runIf(TEST_BACKEND === "postgres")(
    "judges the time once it has the locks: one that ran out while it waited is not confirmed",
    async () => {
      const a = await accepted();
      await past(a.id, new Date(Date.now() + 1_500).toISOString());
      const other = await secondConnection(dir);
      try {
        const held = Promise.withResolvers<void>();
        const holding = other.write(async (tx) => {
          await tx.query("SELECT 1 FROM invitations WHERE id = $1 FOR UPDATE", [a.id]);
          held.resolve();
          await tx.query("SELECT pg_sleep(3)");
        });
        await held.promise;
        const said = refusal(access.confirm(a.confirmation));
        await holding;
        expect(await said).toBe("invitation_expired");
        expect(await results()).toEqual([]);
      } finally {
        await other.close();
      }
    },
  );

  it.runIf(TEST_BACKEND === "postgres")(
    "two invitations to one person confirmed at once: one result",
    async () => {
      const [a, b] = [await accepted(), await accepted()];
      const said = await Promise.all([a, b].map((x) => refusal(access.confirm(x.confirmation))));
      expect(said.filter((x) => x === "done")).toHaveLength(1);
      expect(["already_has_access", "invitation_unfinished"]).toContain(
        said.find((x) => x !== "done"),
      );
      expect(await results()).toHaveLength(1);
    },
  );
});

describe("withdrawing", () => {
  it("the write reports an error after it was made, the mark cleared already: the result is ended", async () => {
    const a = await accepted();
    after = async () => {
      await access.withdraw(TENANT, a.id);
      await store.write((tx) => tx.exec("UPDATE test_result SET ended = false"));
      throw new Error("the answer was lost");
    };
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_withdrawn");
    expect(await results()).toMatchObject([{ ended: true }]);
  });

  it("the kind took the access away before the time was recorded: the confirmation does not say it was given", async () => {
    const a = await accepted();
    after = async () => {
      await sql("DELETE FROM test_access");
    };
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_used");
    expect(await results()).toMatchObject([{ ended: true }]);
    expect(await row(a.id)).toMatchObject({ written_at: null });
    after = async () => {};
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_used");
    expect(await having()).toEqual([]);
  });

  it("the result not in the tenant: the mark stays until an hour past the invitation's time", async () => {
    const a = await accepted();
    before = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    await access.withdraw(TENANT, a.id);
    const mark = async (minutes: number) => {
      await past(a.id, new Date(Date.now() - minutes * 60_000).toISOString());
      await access.sweep((e) => {
        throw e;
      });
      return (await row(a.id))["end_result"];
    };
    expect([await mark(50), await mark(70)]).toEqual([true, false]);
  });

  it("while the result is on its way to the tenant: it is ended there, and there is no access", async () => {
    const a = await accepted();
    before = async () => {
      await access.withdraw(TENANT, a.id);
      // The tenant does not have it yet, so it is still to be ended.
      expect(await row(a.id)).toMatchObject({ status: "withdrawn", end_result: true });
    };
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_withdrawn");
    expect(await results()).toMatchObject([{ ended: true }]);
    expect(await row(a.id)).toMatchObject({ end_result: false });
    expect(await having()).toEqual([]);
  });

  it("the control database put back to before the withdrawal: still no access, and none by confirming again", async () => {
    const a = await accepted();
    after = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    after = async () => {};
    expect(await having()).toEqual([ANN]);
    const backup = [await row(a.id), (await sql("SELECT * FROM test_access")).rows[0] ?? {}];
    await access.withdraw(TENANT, a.id);
    expect(await having()).toEqual([]);
    await sql("DELETE FROM invitations");
    for (const [table, r] of [
      ["invitations", backup[0]],
      ["test_access", backup[1]],
    ] as const) {
      const columns = Object.keys(r as object);
      await sql(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(r as object),
      );
    }
    expect(await row(a.id)).toMatchObject({ status: "used", written_at: null });
    expect(await having()).toEqual([]);
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_used");
    expect(await having()).toEqual([]);
  });

  it("the tenant cannot be opened: withdrawn all the same, and the scan ends the result later", async () => {
    const a = await accepted();
    after = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    opens = false;
    const failed: unknown[] = [];
    expect(await access.withdraw(TENANT, a.id, (e) => failed.push(e))).toMatchObject({
      state: "withdrawn",
    });
    expect(failed).toHaveLength(1);
    expect(await having()).toEqual([]);
    await access.sweep((e) => failed.push(e));
    expect(failed).toHaveLength(2);
    expect(await row(a.id)).toMatchObject({ end_result: true });
    opens = true;
    await access.sweep((e) => failed.push(e));
    expect(failed).toHaveLength(2);
    expect(await results()).toMatchObject([{ ended: true }]);
    expect(await row(a.id)).toMatchObject({ end_result: false });
  });
});

describe("the kind's own operation takes the access away", () => {
  const take = (
    resultId: string,
    o: { end?: () => Promise<"ended" | "absent">; remove?: () => Promise<void> } = {},
  ) =>
    access.takeAway({
      tenant: TENANT,
      kind: "artifact",
      resultId,
      end: o.end ?? (() => endResult(store, resultId)),
      remove:
        o.remove ??
        (async () => {
          await sql("DELETE FROM test_access WHERE result = $1", [resultId]);
        }),
    });
  /** No access, no result valid, and no row. */
  const gone = async () => {
    expect((await results()).filter((r) => !r.ended)).toEqual([]);
    expect((await sql("SELECT * FROM test_access")).rows).toEqual([]);
  };

  it("ends the result and then deletes the row; stopped in between, no valid result is without a row", async () => {
    const { resultId } = await access.confirm((await accepted()).confirmation);
    const stop = async () => {
      throw new Error("stopped");
    };
    await expect(take(resultId, { remove: stop })).rejects.toThrow("stopped");
    expect(await results()).toMatchObject([{ ended: true }]);
    expect((await sql("SELECT * FROM test_access")).rows).toHaveLength(1);
    await take(resultId);
    await gone();
  });

  it("the result on its way to the tenant: the invitation is withdrawn, and the confirmation ends it", async () => {
    const a = await accepted();
    before = async () => take((await row(a.id))["result_id"] as string);
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_withdrawn");
    expect(await row(a.id)).toMatchObject({ status: "withdrawn" });
    await gone();
  });

  it("the confirmation finished after the tenant was asked: the result is ended all the same", async () => {
    const a = await accepted();
    before = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    before = async () => {};
    const resultId = (await row(a.id))["result_id"] as string;
    let asked = 0;
    await take(resultId, {
      end: async () => {
        const had = await endResult(store, resultId);
        if (asked++ === 0) await access.confirm(a.confirmation);
        return had;
      },
    });
    expect(await row(a.id)).toMatchObject({ status: "used", written_at: expect.any(String) });
    await gone();
  });

  it("neither the result nor an invitation is there: the row is deleted", async () => {
    await sql("INSERT INTO test_access VALUES ('r_old', $1, 'ar_1', $2, 0)", [TENANT, ANN]);
    await take("r_old");
    await gone();
  });
});

describe("listing and the scan", () => {
  it("a marked result the tenant does not have: not looked for every round", async () => {
    const a = await accepted();
    before = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    await access.withdraw(TENANT, a.id);
    let used = 0;
    const { pool } = deps();
    const counting: InvitationAccessDeps["pool"] = {
      use: (tenant, fn, o) => {
        used++;
        return pool.use(tenant, fn, o);
      },
    };
    access = new InvitationAccess(deps({ pool: counting }));
    const sweep = () =>
      access.sweep((e) => {
        throw e;
      });
    for (let i = 0; i < 3; i++) await sweep();
    expect(used).toBe(1);
    // Past the time the mark is kept for, it is looked for at once, and cleared.
    await past(a.id);
    await sweep();
    expect(used).toBe(2);
    expect(await row(a.id)).not.toMatchObject({ end_result: true });
  });

  it("the tenant cannot be opened: listed as the control database has them", async () => {
    await accepted();
    opens = false;
    expect(await access.list(TENANT, "artifact")).toEqual([
      { invitation: expect.objectContaining({ state: "accepted" }) },
    ]);
  });

  it("stopped half way and past its time: withdrawn with the kind's row when the tenant has no result, recorded when it has", async () => {
    const [none, given] = [await accepted(), await accepted(BEN)];
    before = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(none.confirmation)).rejects.toThrow("stopped");
    before = async () => {};
    after = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(given.confirmation)).rejects.toThrow("stopped");
    const failed: unknown[] = [];
    // Not past their time: left to a person.
    await access.sweep((e) => failed.push(e));
    expect((await row(none.id))["status"]).toBe("used");
    await sql("UPDATE invitations SET expires_at = $1", [
      new Date(Date.now() - 86_400_000).toISOString(),
    ]);
    // The tenant frozen by its deletion: not opened, and nothing told.
    await sql("UPDATE tenants SET state = 'deleting'");
    opens = false;
    await access.sweep((e) => failed.push(e));
    expect(failed).toEqual([]);
    // Not to be opened now: the rows stay for the next round.
    await sql("UPDATE tenants SET state = 'active'");
    await access.sweep((e) => failed.push(e));
    expect(failed).toHaveLength(2);
    expect((await sql("SELECT * FROM test_access")).rows).toHaveLength(2);
    opens = true;
    await access.sweep((e) => failed.push(e));
    expect(failed).toHaveLength(2);
    expect(await row(none.id)).toMatchObject({ status: "withdrawn", end_result: false });
    expect(await row(given.id)).toMatchObject({ status: "used", written_at: expect.any(String) });
    expect((await sql("SELECT person FROM test_access")).rows).toEqual([{ person: BEN }]);
    expect(await having()).toEqual([BEN]);
  });

  it("confirmed in time, the result written just after it: the scan leaves it alone, and it is given", async () => {
    const a = await accepted();
    before = async () => {
      await past(a.id, new Date(Date.now() - 60_000).toISOString());
      await access.sweep((e) => {
        throw e;
      });
    };
    expect(await refusal(access.confirm(a.confirmation))).toBe("done");
    expect(await having()).toEqual([ANN]);
  });

  it("settling after the time was recorded: the access stays", async () => {
    const a = await accepted();
    await access.confirm(a.confirmation);
    await past(a.id, new Date(Date.now() - 86_400_000).toISOString());
    await access.sweep((e) => {
      throw e;
    });
    expect((await row(a.id))["status"]).toBe("used");
    expect(await having()).toEqual([ANN]);
  });

  it("the kind's row gone before the time was recorded: listing ends the result and records nothing", async () => {
    const a = await accepted();
    after = async () => {
      throw new Error("stopped");
    };
    await expect(access.confirm(a.confirmation)).rejects.toThrow("stopped");
    await sql("DELETE FROM test_access");
    await access.list(TENANT, "artifact");
    expect(await results()).toMatchObject([{ ended: true }]);
    expect(await row(a.id)).toMatchObject({ status: "used", written_at: null });
  });

  it("settled while the result is on its way to the tenant: it is ended there", async () => {
    const a = await accepted();
    before = async () => {
      await past(a.id, new Date(Date.now() - 86_400_000).toISOString());
      await access.sweep((e) => {
        throw e;
      });
    };
    expect(await refusal(access.confirm(a.confirmation))).toBe("invitation_withdrawn");
    expect(await results()).toMatchObject([{ ended: true }]);
    expect(await having()).toEqual([]);
  });

  it("empties the name past its time; deletes a row 30 days after it, but one not dealt with", async () => {
    const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const [recent, old, stalled, ending] = [
      await accepted(),
      await accepted(),
      await accepted(),
      await accepted(),
    ];
    await past(recent.id, days(1));
    await past(old.id, days(31));
    await sql("UPDATE invitations SET status = 'used', result_id = 'x1' WHERE id = $1", [
      stalled.id,
    ]);
    await past(stalled.id, days(31));
    await sql(
      "UPDATE invitations SET status = 'withdrawn', result_id = 'x2', end_result = true WHERE id = $1",
      [ending.id],
    );
    await past(ending.id, days(31));
    const failed: unknown[] = [];
    opens = false;
    await access.sweep((e) => failed.push(e));
    const left = (await sql("SELECT id, account_name FROM invitations")).rows;
    expect(new Set(left.map((r) => r["id"]))).toEqual(new Set([recent.id, stalled.id, ending.id]));
    expect(left.map((r) => r["account_name"])).toEqual([null, null, null]);
    // The result is not in the tenant, and past its time nothing can bring it: dealt with.
    opens = true;
    await access.sweep((e) => failed.push(e));
    expect(failed).toHaveLength(2);
    const ids = (await sql("SELECT id FROM invitations")).rows.map((r) => r["id"]);
    expect(ids).toEqual([recent.id]);
  });
});
