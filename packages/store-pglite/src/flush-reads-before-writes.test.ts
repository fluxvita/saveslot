// Local mode keeps its reads in a buffer, and writes them before any write transaction, in a
// transaction of their own (02-architecture §7 «Durability of read_log»): at the one place every
// write transaction starts from, the store's write, so that no operation can miss it. Through the
// real operations. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  flushReads,
  inCommitCount,
  issueConnection,
  policySet,
  previewDeletion,
  query,
  READ_BUFFER_MAX,
  type ReadTx,
  readBufferOf,
  readTail,
  removeSlot,
  resolve,
  revokeConnection,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-flush-reads-");
  // The local mode's way: reads kept in the buffer, not written at once.
  s.buffered(true);
}, T);
afterAll(async () => {
  s?.buffered(false);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-flush-reads-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  for (const slot of ["diary", "ledger"]) {
    await schemaDraft(s.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables: [NOTES] },
    });
  }
  await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "rain today" }],
    ops: [{ intent: "insert", table: "diary.notes", set: { what: "rain" } }],
  });
  await flushReads(s.store, createOpsContext({ ...ctx(), actor: "system", trigger: "flushReads" }));
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const recorded = (store: TenantStore = s.store) =>
  store.read(async (tx: ReadTx) =>
    Number((await tx.query<{ n: string }>("SELECT count(*) AS n FROM read_log")).rows[0]?.n),
  );
const tail = () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const slotId = async (name: string) =>
  (
    await s.store.read(
      async (tx) =>
        (
          await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name])
        ).rows,
    )
  )[0]?.id as string;
const sourceId = async (text: string) =>
  (
    await s.store.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${text}%`],
          )
        ).rows,
    )
  )[0]?.source_id as string;
/** One read kept in the buffer, not yet written: the number of reads written so far. */
const keepOne = async (through: TenantStore = s.store): Promise<number> => {
  const before = await recorded();
  await query(through, ctx(), { table: "diary.notes" });
  expect(readBufferOf(s.store).size).toBe(1);
  expect(await recorded()).toBe(before);
  return before;
};
/** The read written before `op`'s transaction: in the table, the buffer empty, whatever `op` gave. */
const writtenFirst = async (op: () => Promise<unknown>) => {
  const before = await keepOne();
  await op().catch(() => {});
  expect(readBufferOf(s.store).size).toBe(0);
  expect(await recorded()).toBe(before + 1);
};

describe("each write operation of local mode writes the reads kept before it", () => {
  const ops: [string, () => Promise<unknown>][] = [
    [
      "schemaDraft",
      () =>
        schemaDraft(s.store, ctx(), {
          document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES] },
        }),
    ],
    ["policySet", () => policySet(s.store, ctx(), { slot: "diary", undo_revoke_others: "apply" })],
    [
      "issueConnection",
      () =>
        issueConnection(s.store, ctx(), {
          name: "helper",
          scopes: ["saveslot.read"],
          slots: [],
          via: "token",
        } as never),
    ],
    [
      "revokeConnection",
      async () => {
        const c = (await issueConnection(s.store, ctx(), {
          name: "helper",
          scopes: ["saveslot.read"],
          slots: [],
          via: "token",
        } as never)) as Any;
        // The issue flushed the read: keep another before the revoke.
        await query(s.store, ctx(), { table: "diary.notes" });
        return revokeConnection(s.store, anchor, ctx(), { id: c.id });
      },
    ],
    [
      "removeSlot",
      async () => removeSlot(s.store, ctx(), { slot_id: (await slotId("ledger")) as never }),
    ],
    [
      "confirmDeletion",
      async () => {
        const p = await previewDeletion(s.store, { sources: [await sourceId("rain")] });
        return confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle: "dc_rain" });
      },
    ],
  ];
  for (const [name, op] of ops) {
    it(name, async () => writtenFirst(op), T);
  }

  it(
    "cancelling and carrying out a deletion",
    async () => {
      const p = await previewDeletion(s.store, { sources: [await sourceId("rain")] });
      const d = (await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding,
        handle: "dc_rain",
      })) as Any;
      await writtenFirst(() =>
        resolve(
          s.store,
          ctx(),
          { id: d.deletion.id, decision: "cancel" } as never,
          {
            anchor,
          } as never,
        ),
      );
      const p2 = await previewDeletion(s.store, { sources: [await sourceId("rain")] });
      const d2 = (await confirmDeletion(s.store, anchor, ctx(), {
        binding: p2.binding,
        handle: "dc_rain2",
      })) as Any;
      await writtenFirst(() =>
        executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: d2.deletion.id,
          now: "2026-11-20T00:00:00.000Z",
        } as never),
      );
    },
    T,
  );

  it(
    "the reads' transaction is not counted against the call: the same count with reads kept or none",
    async () => {
      const counted = () =>
        inCommitCount(async (c) => {
          await schemaDraft(s.store, ctx(), {
            document: { slot: "diary", base_version: null, timezone: "UTC", tables: [NOTES] },
          }).catch(() => {});
          return { ...c };
        });
      const none = await counted();
      await keepOne();
      const kept = await counted();
      expect(readBufferOf(s.store).size).toBe(0);
      expect(kept).toEqual(none);
    },
    T,
  );

  it(
    "an operation refused: the reads are written all the same, in their own transaction",
    async () => {
      const at = await tail();
      await writtenFirst(() =>
        schemaDraft(s.store, ctx(), {
          document: { slot: "diary", base_version: null, timezone: "UTC", tables: [NOTES] },
        }),
      );
      expect(await tail()).toBe(at);
    },
    T,
  );
});

describe("the reads not written: the operation is not carried out", () => {
  it(
    "the reads back in the buffer, nothing of the operation written, and written by the next write",
    async () => {
      // `read_log` out of the way: writing the reads fails.
      await s.store.write((tx) => tx.query("ALTER TABLE read_log RENAME TO read_log_away"));
      await query(s.store, ctx(), { table: "diary.notes" });
      expect(readBufferOf(s.store).size).toBe(1);
      const at = await tail();
      const out = await schemaDraft(s.store, ctx(), {
        document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES] },
      }).then(
        () => "carried out",
        () => "refused",
      );
      expect(out).toBe("refused");
      expect(await tail()).toBe(at);
      expect(readBufferOf(s.store).size).toBe(1);
      // Back in place (the buffer held aside meanwhile, as the rename is a write too): the next
      // write has the read written first, then itself.
      const held = readBufferOf(s.store).take();
      await s.store.write((tx) => tx.query("ALTER TABLE read_log_away RENAME TO read_log"));
      readBufferOf(s.store).restore(held as never);
      const before = await recorded();
      await schemaDraft(s.store, ctx(), {
        document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES] },
      });
      expect(readBufferOf(s.store).size).toBe(0);
      expect(await recorded()).toBe(before + 1);
      expect(await tail()).toBeGreaterThan(at);
    },
    T,
  );
});

describe("one buffer for the store, through a proxy or not", () => {
  // The service and the daemon hand the kernel a store in a proxy; its own write sees itself.
  const proxied = (store: TenantStore): TenantStore =>
    new Proxy(store, {
      get(target, k) {
        const v = Reflect.get(target, k);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });

  it(
    "read through the proxy, written directly: the read written first",
    async () => {
      const p = proxied(s.store);
      const before = await keepOne(p);
      expect(readBufferOf(p).size).toBe(1);
      await schemaDraft(s.store, ctx(), {
        document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES] },
      });
      expect(readBufferOf(p).size).toBe(0);
      expect(await recorded()).toBe(before + 1);
    },
    T,
  );

  it(
    "read directly, written through the proxy: the read written first",
    async () => {
      const p = proxied(s.store);
      const before = await keepOne();
      await schemaDraft(p, ctx(), {
        document: { slot: "garden", base_version: null, timezone: "UTC", tables: [NOTES] },
      });
      expect(readBufferOf(s.store).size).toBe(0);
      expect(await recorded()).toBe(before + 1);
    },
    T,
  );
});

describe("a kept read the database refuses for itself: dropped, not held against the writes after it", () => {
  /** A read kept, and one the database can never store (its operation outside read_log's CHECK). */
  const keepOneGoodOneBad = async () => {
    await query(s.store, ctx(), { table: "diary.notes" });
    const [good] = readBufferOf(s.store).entries();
    const bad = { ...good, read: `rd_${"Z".repeat(16)}`, operation: "not_an_operation" };
    readBufferOf(s.store).record(bad as never);
    return { good: good?.read as string, bad: bad.read };
  };
  const stored = async (id: string) =>
    Number(
      (
        await s.store.read((tx: ReadTx) =>
          tx.query<{ n: string }>("SELECT count(*) AS n FROM read_log WHERE read_id = $1", [id]),
        )
      ).rows[0]?.n,
    );

  it(
    "revoking a connection and carrying out a deletion go through; the good read written, the bad one dropped and logged",
    async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const c = (await issueConnection(s.store, ctx(), {
          name: "helper",
          scopes: ["saveslot.read"],
          slots: [await slotId("diary")],
          via: "token",
        } as never)) as Any;
        const first = await keepOneGoodOneBad();
        await revokeConnection(s.store, anchor, ctx(), { id: c.id });
        expect(readBufferOf(s.store).size).toBe(0);
        expect([await stored(first.good), await stored(first.bad)]).toEqual([1, 0]);
        expect(logged.mock.calls.map((x) => String(x[0])).join("\n")).toContain(first.bad);
        // A deletion confirmed, then carried out with another bad read kept.
        const p = await previewDeletion(s.store, { sources: [await sourceId("rain")] });
        const d = (await confirmDeletion(s.store, anchor, ctx(), {
          binding: p.binding,
          handle: "dc_rain",
        })) as Any;
        const second = await keepOneGoodOneBad();
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: d.deletion.id,
          now: "2026-11-20T00:00:00.000Z",
        } as never);
        expect(readBufferOf(s.store).size).toBe(0);
        expect([await stored(second.good), await stored(second.bad)]).toEqual([1, 0]);
      } finally {
        logged.mockRestore();
      }
    },
    T,
  );

  it(
    "the scheduler's flush the same, in one write transaction: the reads written counted",
    async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const kept = await keepOneGoodOneBad();
        const out = await flushReads(
          s.store,
          createOpsContext({ ...ctx(), actor: "system", trigger: "flushReads" }),
        );
        // The good read written; the bad one dropped, not counted.
        expect(out).toEqual({ flushed: 1 });
        expect([await stored(kept.good), await stored(kept.bad)]).toEqual([1, 0]);
      } finally {
        logged.mockRestore();
      }
    },
    T,
  );
});

describe("the read buffer is bounded", () => {
  it("past its bound the oldest reads are dropped, and logged", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await query(s.store, ctx(), { table: "diary.notes" });
      const [one] = readBufferOf(s.store).take();
      const buffer = readBufferOf({});
      for (let i = 0; i < READ_BUFFER_MAX + 5; i++)
        buffer.record({ ...one, read: `rd_${String(i).padStart(16, "0")}` } as never);
      expect(buffer.size).toBe(READ_BUFFER_MAX);
      expect(buffer.entries()[0]?.read).toBe(`rd_${String(5).padStart(16, "0")}`);
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });
});
