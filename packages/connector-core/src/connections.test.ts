// Connections and accounts: who a credential reports for, what stops it, and that one account
// never reaches another's sources, connections or subscriptions.

import { beforeEach, describe, expect, it } from "vitest";
import type { ConnectorCore } from "./index.ts";
import {
  type Clock,
  call,
  clock,
  connected,
  layoutDocument,
  newCore,
  nightOp,
  revokeOp,
  sleepTable,
  type TestDatabase,
  write,
} from "./testing/core.fixture.ts";

let core: ConnectorCore;
let pg: TestDatabase;
let time: Clock;

beforeEach(async () => {
  time = clock();
  ({ core, pg } = await newCore({ now: () => time.now }));
});

/** What a 401 looks like, whatever made it. */
const UNAUTHENTICATED = {
  status: 401,
  body: {
    error: {
      code: "unauthenticated",
      message: "the credential is missing, expired or revoked",
    },
  },
};

describe("a credential", () => {
  it("is refused when there is no Authorization header", async () => {
    expect(await call(core, "GET", "/v1/slots/health")).toEqual(UNAUTHENTICATED);
  });

  it("is refused when the header is not a bearer token", async () => {
    const { token } = await connected(core);
    for (const authorization of [
      token,
      `Basic ${token}`,
      `Bearer`,
      `Bearer `,
      `Bearer ${token} extra`,
      `Bearer${token}`,
    ]) {
      expect(
        await call(core, "GET", "/v1/slots/health", { headers: { authorization } }),
        authorization,
      ).toEqual(UNAUTHENTICATED);
    }
  });

  it("is taken whatever the case of the scheme", async () => {
    const { token } = await connected(core);
    const r = await call(core, "GET", "/v1/slots/health", {
      headers: { authorization: `bearer ${token}` },
    });
    expect(r.status).toBe(200);
  });

  it("is refused when nobody was given it", async () => {
    await connected(core);
    expect(await call(core, "GET", "/v1/slots/health", { token: "cc_not_issued" })).toEqual(
      UNAUTHENTICATED,
    );
  });

  it("is refused once its connection was disconnected, and what it reported is kept", async () => {
    const { token, connection } = await connected(core);
    await write(core, token, [nightOp("n1")]);
    await core.disconnect("acc_ada", connection);
    expect(await call(core, "GET", "/v1/slots/health", { token })).toEqual(UNAUTHENTICATED);
    expect(
      await call(core, "POST", "/v1/writes", { token, body: { ops: [nightOp("n2")] } }),
    ).toEqual(UNAUTHENTICATED);
    const [c] = await core.connections("acc_ada");
    expect(c).toMatchObject({ id: connection, status: "disconnected" });
    expect((await core.sources("acc_ada"))[0]?.records).toBe(1);
  });

  it("is replaced by connecting the same installation again: the old one is refused, the new one works", async () => {
    const first = await connected(core);
    const again = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a (renamed)",
    });
    expect(again.token).not.toBe(first.token);
    expect(again.connection.id).toBe(first.connection);
    expect(again.connection.label).toBe("Pixel 9a (renamed)");
    expect(await call(core, "GET", "/v1/slots/health", { token: first.token })).toEqual(
      UNAUTHENTICATED,
    );
    expect((await call(core, "GET", "/v1/slots/health", { token: again.token })).status).toBe(200);
    expect(await core.connections("acc_ada")).toHaveLength(1);
  });

  it("works again after a disconnected installation is connected again", async () => {
    const { connection } = await connected(core);
    await core.disconnect("acc_ada", connection);
    const again = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a",
    });
    expect(again.connection).toMatchObject({ id: connection, status: "connected" });
    expect((await call(core, "GET", "/v1/slots/health", { token: again.token })).status).toBe(200);
  });

  it("is answered 401 the same way on every operation, before anything else is looked at", async () => {
    const { token, connection } = await connected(core);
    await core.disconnect("acc_ada", connection);
    const calls: [string, string, unknown][] = [
      ["GET", "/v1/slots/health", undefined],
      ["GET", "/v1/slots/no_such_slot", undefined],
      ["GET", "/v1/slots/health/tables", undefined],
      ["GET", "/v1/slots/health/tables?tables=sleep", undefined],
      ["POST", "/v1/drafts", layoutDocument("other")],
      ["POST", "/v1/drafts", { not: "a draft" }],
      ["POST", "/v1/writes", { ops: [nightOp("n1")] }],
      ["POST", "/v1/writes", { ops: [] }],
    ];
    for (const t of [undefined, "cc_not_issued", token]) {
      for (const [method, path, body] of calls) {
        const r = await call(core, method, path, {
          ...(t === undefined ? {} : { token: t }),
          ...(body === undefined ? {} : { body }),
        });
        expect(
          r,
          `${method} ${path} with ${t === token ? "a disconnected" : String(t)} token`,
        ).toEqual(UNAUTHENTICATED);
      }
    }
  });

  it("is kept only as a digest", async () => {
    const { token } = await connected(core);
    const { rows } = await pg.query<Record<string, unknown>>(
      "select * from connector_core.connections",
    );
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(token.slice(3));
  });
});

describe("the counts of a source account's records", () => {
  /** Naps, whose time can be left out: a nap with none has no event time. */
  const naps = {
    ...sleepTable("naps"),
    fields: sleepTable().fields.map((f) =>
      f.name === "started_at" ? { ...f, required: false } : f,
    ),
  };

  /** The counts kept, and the same counted from the records. */
  async function counts(): Promise<{ kept: unknown[]; counted: unknown[] }> {
    const kept = await pg.query(
      `select slot, table_name, live::int as live, deleted::int as deleted, timed::int as timed
       from connector_core.record_counts where live <> 0 or deleted <> 0 or timed <> 0 order by 1, 2`,
    );
    const counted = await pg.query(
      `select slot, table_name, (count(*) filter (where not deleted))::int as live,
              (count(*) filter (where deleted))::int as deleted,
              (count(*) filter (where event_at is not null))::int as timed
       from connector_core.records group by 1, 2 order by 1, 2`,
    );
    return { kept: kept.rows, counted: counted.rows };
  }

  it("follow every write: made, changed in time, deleted, made again, refused", async () => {
    const { token } = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a",
    });
    const made = await call(core, "POST", "/v1/drafts", {
      token,
      body: layoutDocument("health", [sleepTable(), naps]),
    });
    expect(made.status).toBe(200);
    const nap = (id: string, set: Record<string, unknown>) => ({
      intent: "update",
      table: "health.naps",
      external_key: { record_id: id },
      set,
    });
    const steps: unknown[][] = [
      [nightOp("n1"), nightOp("n2"), nap("p1", { minutes: 20 })],
      // A time given, a value changed, the same record twice in one write.
      [
        nap("p1", { started_at: "2026-12-01T13:00:00+08:00[Asia/Shanghai]" }),
        nightOp("n1", { minutes: 400 }),
      ],
      [nap("p2", { minutes: 10 }), nap("p2", { minutes: 15 })],
      // A time taken away, deletions, a deletion of what is not there.
      [
        nap("p1", { started_at: null }),
        revokeOp("n2"),
        revokeOp("p2", "health.naps"),
        revokeOp("n9"),
      ],
      // Made again after its deletion.
      [nightOp("n2"), revokeOp("p1", "health.naps")],
    ];
    for (const ops of steps) {
      await write(core, token, ops);
      const { kept, counted } = await counts();
      expect(kept).toEqual(counted);
    }
    const before = await counts();
    // A write refused as a whole changes no count.
    const refused = await call(core, "POST", "/v1/writes", {
      token,
      body: { ops: [nightOp("n3"), nightOp("n4", { minutes: "long" })] },
    });
    expect(refused.status).toBe(422);
    expect(await counts()).toEqual(before);
    expect(before.kept).toEqual([
      { slot: "health", table_name: "naps", live: 0, deleted: 2, timed: 0 },
      { slot: "health", table_name: "sleep", live: 2, deleted: 0, timed: 2 },
    ]);
    const [source] = await core.sources("acc_ada");
    expect(source?.records).toBe(2);
    expect(source?.layouts[0]?.counts).toEqual({
      sleep: { records: 2, deleted: 0 },
      naps: { records: 0, deleted: 2 },
    });
  });

  it("go with the source account", async () => {
    const { token, sourceAccount } = await connected(core);
    await write(core, token, [nightOp("n1")]);
    await core.forgetSourceAccount("acc_ada", sourceAccount);
    expect((await counts()).kept).toEqual([]);
  });
});

describe("connecting", () => {
  it("makes one connection per installation, both reporting into one source account", async () => {
    const pixel = await connected(core, "acc_ada", "inst_pixel");
    const tablet = await connected(core, "acc_ada", "inst_tablet");
    expect(tablet.connection).not.toBe(pixel.connection);
    expect(tablet.sourceAccount).toBe(pixel.sourceAccount);
    const list = await core.connections("acc_ada");
    expect(list.map((c) => c.installation).sort()).toEqual(["inst_pixel", "inst_tablet"]);
    const sources = await core.sources("acc_ada");
    expect(sources).toHaveLength(1);
    // The tablet sees the layout the phone made, and a record from either is the same record.
    expect((await call(core, "GET", "/v1/slots/health", { token: tablet.token })).status).toBe(200);
    await write(core, pixel.token, [nightOp("n1")]);
    const again = await write(core, tablet.token, [nightOp("n1")]);
    expect(again["external_key_summary"]).toMatchObject({ created: 0, unchanged: 1 });
    expect((await core.sources("acc_ada"))[0]?.records).toBe(1);
  });

  it("makes a source account per kind of source", async () => {
    await connected(core, "acc_ada", "inst_pixel", "health-connect");
    await connected(core, "acc_ada", "inst_mail", "mailbox");
    const sources = await core.sources("acc_ada");
    expect(sources.map((s) => s.source).sort()).toEqual(["health-connect", "mailbox"]);
    expect(new Set(sources.map((s) => s.id)).size).toBe(2);
  });

  it("gives a view of the connection, with when it last reported", async () => {
    const { connection, token } = await core.connect({
      account: "acc_ada",
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a",
    });
    expect(connection).toMatchObject({
      source: "health-connect",
      installation: "inst_pixel",
      label: "Pixel 9a",
      status: "connected",
      createdAt: "2026-12-01T08:00:00.000Z",
      lastReportAt: null,
    });
    expect(token).toMatch(/^cc_[A-Za-z0-9_-]{43}$/);
  });
});

describe("when a connection last reported", () => {
  it("moves on each write, and not on reads or drafts", async () => {
    const { token } = await connected(core);
    await call(core, "GET", "/v1/slots/health", { token });
    expect((await core.connections("acc_ada"))[0]?.lastReportAt).toBeNull();
    time.advance(60_000);
    await write(core, token, [nightOp("n1")]);
    expect((await core.connections("acc_ada"))[0]?.lastReportAt).toBe("2026-12-01T08:01:00.000Z");
    time.advance(60_000);
    // A write that changes nothing is still a report.
    await write(core, token, [nightOp("n1")]);
    expect((await core.connections("acc_ada"))[0]?.lastReportAt).toBe("2026-12-01T08:02:00.000Z");
    time.advance(60_000);
    await call(core, "GET", "/v1/slots/health/tables", { token });
    expect((await core.connections("acc_ada"))[0]?.lastReportAt).toBe("2026-12-01T08:02:00.000Z");
  });

  it("does not move on a write that was refused", async () => {
    const { token } = await connected(core);
    await call(core, "POST", "/v1/writes", {
      token,
      body: { ops: [nightOp("n1", { not_a_field: 1 })] },
    });
    expect((await core.connections("acc_ada"))[0]?.lastReportAt).toBeNull();
  });
});

describe("two accounts", () => {
  it("never see each other's sources, connections or subscriptions", async () => {
    const ada = await connected(core, "acc_ada");
    const bo = await connected(core, "acc_bo");
    expect(bo.sourceAccount).not.toBe(ada.sourceAccount);
    await write(core, ada.token, [nightOp("n1"), nightOp("n2")]);
    await write(core, bo.token, [nightOp("n1")]);
    expect((await core.sources("acc_ada")).map((s) => [s.id, s.records])).toEqual([
      [ada.sourceAccount, 2],
    ]);
    expect((await core.sources("acc_bo")).map((s) => [s.id, s.records])).toEqual([
      [bo.sourceAccount, 1],
    ]);
    expect((await core.connections("acc_ada")).map((c) => c.id)).toEqual([ada.connection]);
    expect((await core.connections("acc_bo")).map((c) => c.id)).toEqual([bo.connection]);
    expect(await core.subscriptions("acc_ada")).toEqual([]);
    expect(await core.sources("acc_cy")).toEqual([]);
    expect(await core.connections("acc_cy")).toEqual([]);
  });

  it("keep records of the same source key apart", async () => {
    const ada = await connected(core, "acc_ada");
    const bo = await connected(core, "acc_bo");
    await write(core, ada.token, [nightOp("n1", { minutes: 100 })]);
    const r = await write(core, bo.token, [nightOp("n1", { minutes: 100 })]);
    // A record of the same key in another account is a new one, not unchanged.
    expect(r["external_key_summary"]).toMatchObject({ created: 1, unchanged: 0 });
  });

  it("cannot disconnect each other's connections", async () => {
    const ada = await connected(core, "acc_ada");
    await expect(core.disconnect("acc_bo", ada.connection)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
      extra: { reason: "connection" },
    });
    expect((await call(core, "GET", "/v1/slots/health", { token: ada.token })).status).toBe(200);
    await expect(core.disconnect("acc_ada", "cn_no_such")).rejects.toMatchObject({ status: 404 });
  });

  it("cannot subscribe to each other's source accounts", async () => {
    const ada = await connected(core, "acc_ada");
    await expect(
      core.subscribe({
        account: "acc_bo",
        sourceAccount: ada.sourceAccount,
        sourceSlot: "health",
        sourceTable: "sleep",
        fields: ["minutes"],
        targetSlot: "sleep",
        connection: { token: "sls_not_used", id: "cn_not_used" },
      }),
    ).rejects.toMatchObject({ status: 404, extra: { reason: "source_table" } });
  });

  it("cannot unsubscribe each other's subscriptions", async () => {
    await expect(core.unsubscribe("acc_bo", "sb_no_such")).rejects.toMatchObject({
      status: 404,
      extra: { reason: "subscription" },
    });
  });
});

describe("forgetting an account", () => {
  it("removes everything kept for it, and nothing of another's", async () => {
    const ada = await connected(core, "acc_ada");
    await connected(core, "acc_ada", "inst_mail", "mailbox");
    const bo = await connected(core, "acc_bo");
    await write(core, ada.token, [nightOp("n1")], "run-1");
    await write(core, bo.token, [nightOp("n1")], "run-1");
    await pg.query(
      `insert into connector_core.subscriptions (id, account, source_account_id, source_slot, source_table, fields,
         target_slot, target_table, kernel_token, created_at)
       values ('sb_ada', 'acc_ada', $1, 'health', 'sleep', '["minutes"]', 'sleep', 'sleep', 'sealed', now()),
              ('sb_bo', 'acc_bo', $2, 'health', 'sleep', '["minutes"]', 'sleep', 'sleep', 'sealed', now())`,
      [ada.sourceAccount, bo.sourceAccount],
    );
    await pg.query(
      `insert into connector_core.row_map (subscription_id, record_key, row_id, ver)
       values ('sb_ada', '["n1"]', 'r_1', 'v1'), ('sb_bo', '["n1"]', 'r_2', 'v1')`,
    );
    // Kept after a subscription is gone: an earlier one of each account's.
    await pg.query(
      `insert into connector_core.sync_connections values ('acc_ada', 'kc_ada'), ('acc_bo', 'kc_bo')`,
    );
    const counts = async () => {
      const out: Record<string, number> = {};
      for (const t of [
        "source_accounts",
        "connections",
        "layouts",
        "layout_tables",
        "records",
        "idempotency",
        "subscriptions",
        "row_map",
        "sync_connections",
      ]) {
        const { rows } = await pg.query<{ n: number }>(
          `select count(*)::int as n from connector_core.${t}`,
        );
        out[t] = rows[0]?.n ?? -1;
      }
      return out;
    };
    expect(await counts()).toEqual({
      source_accounts: 3,
      connections: 3,
      layouts: 3,
      layout_tables: 3,
      records: 2,
      idempotency: 2,
      subscriptions: 2,
      row_map: 2,
      sync_connections: 2,
    });

    await core.forgetAccount("acc_ada");
    expect(await counts()).toEqual({
      source_accounts: 1,
      connections: 1,
      layouts: 1,
      layout_tables: 1,
      records: 1,
      idempotency: 1,
      subscriptions: 1,
      row_map: 1,
      sync_connections: 1,
    });
    expect(await core.sources("acc_ada")).toEqual([]);
    expect(await core.connections("acc_ada")).toEqual([]);
    expect(await core.subscriptions("acc_ada")).toEqual([]);
    expect(await call(core, "GET", "/v1/slots/health", { token: ada.token })).toEqual(
      UNAUTHENTICATED,
    );
    // The other account goes on as before.
    expect((await core.sources("acc_bo"))[0]?.records).toBe(1);
    expect((await core.subscriptions("acc_bo")).map((s) => s.id)).toEqual(["sb_bo"]);
    expect((await call(core, "GET", "/v1/slots/health", { token: bo.token })).status).toBe(200);
  });

  it("is fine for an account with nothing kept", async () => {
    await expect(core.forgetAccount("acc_nobody")).resolves.toEqual({ connections: [] });
  });
});

describe("forgetting a source account", () => {
  /** Rows per table, of one source account (through its subscriptions where a table has no column for it). */
  const countsOf = async (sourceAccount: string) => {
    const out: Record<string, number> = {};
    const bySource = (t: string) =>
      `select count(*)::int as n from connector_core.${t} where source_account_id = $1`;
    const bySubscription = (t: string) =>
      `select count(*)::int as n from connector_core.${t} x join connector_core.subscriptions s
         on s.id = x.subscription_id where s.source_account_id = $1`;
    const queries: Record<string, string> = {
      source_accounts:
        "select count(*)::int as n from connector_core.source_accounts where id = $1",
      connections: bySource("connections"),
      layouts: bySource("layouts"),
      layout_tables: bySource("layout_tables"),
      records: bySource("records"),
      idempotency: `select count(*)::int as n from connector_core.idempotency i
        join connector_core.connections c on c.id = i.connection_id where c.source_account_id = $1`,
      subscriptions: bySource("subscriptions"),
      row_map: bySubscription("row_map"),
      skipped: bySubscription("skipped"),
    };
    for (const [t, sql] of Object.entries(queries)) {
      const { rows } = await pg.query<{ n: number }>(sql, [sourceAccount]);
      out[t] = rows[0]?.n ?? -1;
    }
    return out;
  };
  const everything = {
    source_accounts: 1,
    connections: 1,
    layouts: 1,
    layout_tables: 1,
    records: 1,
    idempotency: 1,
    subscriptions: 1,
    row_map: 1,
    skipped: 1,
  };
  const nothing = Object.fromEntries(Object.keys(everything).map((k) => [k, 0]));

  /** A subscription on a source account, with a row synced and a record set aside. */
  const subscribed = async (
    id: string,
    account: string,
    sourceAccount: string,
    kernelConnection: string | null,
  ) => {
    await pg.query(
      `insert into connector_core.subscriptions (id, account, source_account_id, source_slot, source_table, fields,
         target_slot, target_table, kernel_connection, kernel_token, created_at)
       values ($1, $2, $3, 'health', 'sleep', '["minutes"]', 'sleep', 'sleep', $4, 'sealed', now())`,
      [id, account, sourceAccount, kernelConnection],
    );
    await pg.query(
      `insert into connector_core.row_map (subscription_id, record_key, row_id, ver) values ($1, '["n1"]', 'r_1', 'v1')`,
      [id],
    );
    await pg.query(
      `insert into connector_core.skipped values ($1, '["n2"]', 1, 'invalid_argument', 'refused', now())`,
      [id],
    );
  };

  it("removes it and everything kept for it, and nothing of the account's other sources or another account's", async () => {
    const phone = await connected(core, "acc_ada");
    const watch = await connected(core, "acc_ada", "inst_watch");
    expect(watch.sourceAccount).toBe(phone.sourceAccount);
    const mail = await connected(core, "acc_ada", "inst_mail", "mailbox");
    const bo = await connected(core, "acc_bo");
    await write(core, phone.token, [nightOp("n1")], "run-1");
    await write(core, mail.token, [nightOp("n1")], "run-1");
    await write(core, bo.token, [nightOp("n1")], "run-1");
    await subscribed("sb_phone", "acc_ada", phone.sourceAccount, "kc_phone");
    // One made by an earlier build, without its service connection's ID: nothing to give back.
    await subscribed("sb_phone_old", "acc_ada", phone.sourceAccount, null);
    await subscribed("sb_mail", "acc_ada", mail.sourceAccount, "kc_mail");
    await subscribed("sb_bo", "acc_bo", bo.sourceAccount, "kc_bo");
    expect(await countsOf(phone.sourceAccount)).toEqual({
      ...everything,
      connections: 2,
      subscriptions: 2,
      row_map: 2,
      skipped: 2,
    });

    expect(await core.forgetSourceAccount("acc_ada", phone.sourceAccount)).toEqual({
      connections: ["kc_phone"],
    });
    expect(await countsOf(phone.sourceAccount)).toEqual(nothing);
    expect(await countsOf(mail.sourceAccount)).toEqual(everything);
    expect(await countsOf(bo.sourceAccount)).toEqual(everything);
    // Its credentials stop working, all of them; the other source's goes on.
    for (const token of [phone.token, watch.token]) {
      expect(await call(core, "GET", "/v1/slots/health", { token })).toEqual(UNAUTHENTICATED);
      expect(
        await call(core, "POST", "/v1/writes", { token, body: { ops: [nightOp("n9")] } }),
      ).toEqual(UNAUTHENTICATED);
    }
    expect((await call(core, "GET", "/v1/slots/health", { token: mail.token })).status).toBe(200);
    expect((await core.sources("acc_ada")).map((s) => [s.id, s.records])).toEqual([
      [mail.sourceAccount, 1],
    ]);
    expect((await core.connections("acc_ada")).map((c) => c.id)).toEqual([mail.connection]);
    expect((await core.subscriptions("acc_ada")).map((s) => s.id)).toEqual(["sb_mail"]);
    await expect(
      core.records("acc_ada", phone.sourceAccount, { slot: "health", table: "sleep" }),
    ).rejects.toMatchObject({ status: 404, extra: { reason: "source_account" } });
    expect((await core.sources("acc_bo"))[0]?.records).toBe(1);
    expect((await core.subscriptions("acc_bo")).map((s) => s.id)).toEqual(["sb_bo"]);
  });

  it("is not_found when made again, with nothing left to revoke", async () => {
    const { sourceAccount } = await connected(core);
    await subscribed("sb_phone", "acc_ada", sourceAccount, "kc_phone");
    expect(await core.forgetSourceAccount("acc_ada", sourceAccount)).toEqual({
      connections: ["kc_phone"],
    });
    await expect(core.forgetSourceAccount("acc_ada", sourceAccount)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
      extra: { reason: "source_account" },
    });
    await expect(core.forgetSourceAccount("acc_ada", "sa_no_such")).rejects.toMatchObject({
      status: 404,
      extra: { reason: "source_account" },
    });
  });

  it("cannot forget another account's source account", async () => {
    const ada = await connected(core, "acc_ada");
    await write(core, ada.token, [nightOp("n1")], "run-1");
    await subscribed("sb_ada", "acc_ada", ada.sourceAccount, "kc_ada");
    await expect(core.forgetSourceAccount("acc_bo", ada.sourceAccount)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
      extra: { reason: "source_account" },
    });
    expect(await countsOf(ada.sourceAccount)).toEqual(everything);
    expect((await call(core, "GET", "/v1/slots/health", { token: ada.token })).status).toBe(200);
  });

  it("leaves a source that connects again empty, under a new source account", async () => {
    const before = await connected(core);
    await write(core, before.token, [nightOp("n1")]);
    await core.forgetSourceAccount("acc_ada", before.sourceAccount);
    const after = await connected(core);
    expect(after.sourceAccount).not.toBe(before.sourceAccount);
    expect((await core.sources("acc_ada")).map((s) => [s.id, s.records])).toEqual([
      [after.sourceAccount, 0],
    ]);
  });
});
