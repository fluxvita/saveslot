// Reading a source's records: what a host shows the person, read-only. One table of the account's
// own source account at a time, opened with the host key, deleted records marked, in pages that
// visit every record once.

import { beforeEach, describe, expect, it } from "vitest";
import { type ConnectorCore, CoreError, type RecordView } from "./index.ts";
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

/** The error `records` throws, as code and reason. */
async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    if (err instanceof CoreError) return { status: err.status, code: err.code, ...err.extra };
    throw err;
  }
  throw new Error("not refused");
}

/** Every record of the table, page by page. */
async function allPages(
  sourceAccount: string,
  limit: number,
): Promise<{ records: RecordView[]; pages: number }> {
  const records: RecordView[] = [];
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit,
      ...(cursor === undefined ? {} : { cursor }),
    });
    records.push(...page.records);
    pages++;
    cursor = page.next ?? undefined;
  } while (cursor !== undefined);
  return { records, pages };
}

describe("records", () => {
  it("gives each record's key and fields, opened with the host key", async () => {
    const { token, sourceAccount } = await connected(core);
    await write(core, token, [nightOp("n1", { app: "Sleep as Android" }), nightOp("n2")]);
    const page = await core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep" });
    expect(page).toEqual({
      table: sleepTable(),
      records: [
        {
          key: { record_id: "n1" },
          fields: {
            record_id: "n1",
            started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]",
            minutes: 420,
            app: "Sleep as Android",
          },
          deleted: false,
          updatedAt: "2026-12-01T08:00:00.000Z",
          seq: expect.any(Number),
        },
        {
          key: { record_id: "n2" },
          fields: {
            record_id: "n2",
            started_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]",
            minutes: 420,
          },
          deleted: false,
          updatedAt: "2026-12-01T08:00:00.000Z",
          seq: expect.any(Number),
        },
      ],
      next: null,
    });
    // What is kept is sealed: the values are not in the database as they were written.
    const { rows } = await pg.query<{ data: string }>(
      "select data from connector_core.records order by record_key",
    );
    expect(rows.map((r) => r.data).join()).not.toContain("Sleep as Android");
  });

  it("includes records the source deleted, marked, with their key only", async () => {
    const { token, sourceAccount } = await connected(core);
    await write(core, token, [nightOp("n1"), nightOp("n2", { minutes: 300 })]);
    time.advance(60_000);
    await write(core, token, [revokeOp("n2")]);
    const { records } = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
    });
    expect(records.map((r) => [r.key, r.deleted, r.fields["minutes"], r.updatedAt])).toEqual([
      [{ record_id: "n1" }, false, 420, "2026-12-01T08:00:00.000Z"],
      [{ record_id: "n2" }, true, undefined, "2026-12-01T08:01:00.000Z"],
    ]);
    // What the source deleted is not kept: only the key is left to show.
    expect(records[1]?.fields).toEqual({ record_id: "n2" });
    const [n1, n2] = records;
    expect(n2?.seq).toBeGreaterThan(n1?.seq ?? Number.POSITIVE_INFINITY);
  });

  it("finds the slot and the table whatever their case", async () => {
    const { token, sourceAccount } = await connected(core);
    await write(core, token, [nightOp("n1")]);
    const page = await core.records("acc_ada", sourceAccount, { slot: "Health", table: "SLEEP" });
    expect(page.records).toHaveLength(1);
  });

  it("gives one table's records only", async () => {
    const { token, sourceAccount } = await core
      .connect({
        account: "acc_ada",
        source: "health-connect",
        installation: "inst_pixel",
        label: "Pixel 9a",
      })
      .then((c) => ({ token: c.token, sourceAccount: c.connection.sourceAccount }));
    const made = await call(core, "POST", "/v1/drafts", {
      token,
      body: layoutDocument("health", [sleepTable(), sleepTable("naps")]),
    });
    expect(made.status).toBe(200);
    await write(core, token, [nightOp("n1"), nightOp("p1", {}, "health.naps")]);
    const naps = await core.records("acc_ada", sourceAccount, { slot: "health", table: "naps" });
    expect(naps.records.map((r) => r.key)).toEqual([{ record_id: "p1" }]);
  });

  it("is empty for a table nothing was reported to", async () => {
    const { sourceAccount } = await connected(core);
    expect(
      await core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep" }),
    ).toEqual({ table: sleepTable(), records: [], next: null });
  });
});

describe("paging", () => {
  it("visits every record once, in the order of the source key", async () => {
    const { token, sourceAccount } = await connected(core);
    const ids = Array.from({ length: 23 }, (_, i) => `n${String(i).padStart(2, "0")}`);
    await write(
      core,
      token,
      [...ids].reverse().map((id) => nightOp(id)),
    );
    const { records, pages } = await allPages(sourceAccount, 5);
    expect(pages).toBe(5);
    expect(records.map((r) => r.key["record_id"])).toEqual(ids);
  });

  it("gives no next page when the last page is full", async () => {
    const { token, sourceAccount } = await connected(core);
    await write(
      core,
      token,
      ["a", "b", "c", "d"].map((id) => nightOp(id)),
    );
    const first = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit: 2,
    });
    expect(first.next).toEqual(expect.any(String));
    const second = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit: 2,
      cursor: first.next ?? "",
    });
    expect(second.records.map((r) => r.key["record_id"])).toEqual(["c", "d"]);
    expect(second.next).toBeNull();
  });

  it("keeps a record's place when it changes between pages", async () => {
    const { token, sourceAccount } = await connected(core);
    await write(
      core,
      token,
      ["a", "b", "c", "d"].map((id) => nightOp(id)),
    );
    const first = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit: 2,
    });
    // Changed, deleted and new records after the first page: each is seen once, where its key is.
    await write(core, token, [nightOp("a", { minutes: 1 }), nightOp("c", { minutes: 2 })]);
    await write(core, token, [revokeOp("d"), nightOp("e")]);
    const second = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit: 2,
      cursor: first.next ?? "",
    });
    expect(second.records.map((r) => [r.key["record_id"], r.deleted])).toEqual([
      ["c", false],
      ["d", true],
    ]);
    const third = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit: 2,
      cursor: second.next ?? "",
    });
    expect(third.records.map((r) => r.key["record_id"])).toEqual(["e"]);
    expect(third.next).toBeNull();
  });

  it("gives 50 records a page when the host does not say, and up to 200", async () => {
    const { token, sourceAccount } = await connected(core);
    const ids = Array.from({ length: 201 }, (_, i) => `n${String(i).padStart(3, "0")}`);
    for (let i = 0; i < ids.length; i += 100) {
      await write(
        core,
        token,
        ids.slice(i, i + 100).map((id) => nightOp(id)),
      );
    }
    const byDefault = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
    });
    expect(byDefault.records).toHaveLength(50);
    const most = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit: 200,
    });
    expect(most.records).toHaveLength(200);
    expect(most.next).not.toBeNull();
  });

  it("refuses a limit out of bounds", async () => {
    const { sourceAccount } = await connected(core);
    for (const limit of [0, -1, 201, 1.5, Number.NaN]) {
      expect(
        await refusal(
          core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep", limit }),
        ),
        String(limit),
      ).toEqual({ status: 400, code: "invalid_argument", reason: "limit" });
    }
  });

  it("refuses a cursor that is not one of this table's pages", async () => {
    const { token, sourceAccount } = await connected(core);
    await write(
      core,
      token,
      ["a", "b", "c"].map((id) => nightOp(id)),
    );
    const first = await core.records("acc_ada", sourceAccount, {
      slot: "health",
      table: "sleep",
      limit: 1,
    });
    const cursorOf = (fields: Record<string, unknown>) =>
      Buffer.from(
        JSON.stringify({ a: sourceAccount, s: "health", t: "sleep", k: '["a"]', ...fields }),
      ).toString("base64url");
    const otherTable = cursorOf({ t: "naps" });
    const unbound = cursorOf({ a: undefined });
    for (const cursor of ["", "not a cursor", "e30", otherTable, unbound]) {
      expect(
        await refusal(
          core.records("acc_ada", sourceAccount, { slot: "health", table: "sleep", cursor }),
        ),
        cursor,
      ).toEqual({ status: 400, code: "invalid_argument", reason: "cursor" });
    }
    expect(first.next).not.toBeNull();
  });
});

describe("whose records", () => {
  it("refuses a cursor of another source account's table of the same name", async () => {
    // Two sources of the person's, each with a health layout and its sleep table.
    const phone = await connected(core, "acc_ada", "inst_pixel", "health-connect");
    const watch = await connected(core, "acc_ada", "inst_watch", "watch-health");
    expect(watch.sourceAccount).not.toBe(phone.sourceAccount);
    await write(core, phone.token, [nightOp("a"), nightOp("b")]);
    await write(core, watch.token, [nightOp("a"), nightOp("b")]);
    const query = { slot: "health", table: "sleep", limit: 1 };
    const fromPhone = await core.records("acc_ada", phone.sourceAccount, query);
    const cursor = fromPhone.next as string;
    expect(cursor).not.toBeNull();
    expect(
      await refusal(
        core.records("acc_ada", watch.sourceAccount, {
          ...query,
          cursor,
        }),
      ),
    ).toEqual({ status: 400, code: "invalid_argument", reason: "cursor" });
    const second = await core.records("acc_ada", phone.sourceAccount, {
      ...query,
      cursor,
    });
    expect(second.records.map((r) => r.key)).toEqual([{ record_id: "b" }]);
  });

  it("refuses another account's source account as if it were not there", async () => {
    const ada = await connected(core, "acc_ada");
    await write(core, ada.token, [nightOp("n1")]);
    await connected(core, "acc_bo", "inst_bo");
    expect(
      await refusal(core.records("acc_bo", ada.sourceAccount, { slot: "health", table: "sleep" })),
    ).toEqual({ status: 404, code: "not_found", reason: "source_account" });
    expect(
      await refusal(core.records("acc_ada", "sa_nothing", { slot: "health", table: "sleep" })),
    ).toEqual({ status: 404, code: "not_found", reason: "source_account" });
  });

  it("refuses a slot or a table the layout does not have", async () => {
    const { sourceAccount } = await connected(core);
    for (const [slot, table] of [
      ["health", "steps"],
      ["mail", "sleep"],
    ] as const) {
      expect(
        await refusal(core.records("acc_ada", sourceAccount, { slot, table })),
        `${slot}.${table}`,
      ).toEqual({ status: 404, code: "not_found", reason: "source_table" });
    }
  });
});

describe("sources", () => {
  it("counts each table's records, kept and deleted", async () => {
    const { token } = await connected(core);
    await write(core, token, [nightOp("n1"), nightOp("n2"), nightOp("n3")]);
    await write(core, token, [revokeOp("n3")]);
    const [source] = await core.sources("acc_ada");
    expect(source?.records).toBe(2);
    expect(source?.layouts).toEqual([
      {
        slot: "health",
        tables: [expect.objectContaining({ name: "sleep" })],
        counts: { sleep: { records: 2, deleted: 1 } },
      },
    ]);
  });
});
