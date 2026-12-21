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
    "the scheduler's flush the same: the reads written counted",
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

describe("the scheduler's flush, in the store's own turn of its queue", () => {
  const OTHER = `u_${"2".repeat(26)}`;
  const system = () => createOpsContext({ ...ctx(), actor: "system", trigger: "flushReads" });
  /** One read the database can never store (its operation outside read_log's CHECK), kept. */
  const keepBad = (like: ReturnType<ReturnType<typeof readBufferOf>["entries"]>[number]) => {
    const bad = { ...like, read: `rd_${"Z".repeat(16)}`, operation: "not_an_operation" };
    readBufferOf(s.store).record(bad as never);
    return bad.read;
  };
  const storedIn = async (tx: ReadTx, id: string) =>
    Number(
      (await tx.query<{ n: string }>("SELECT count(*) AS n FROM read_log WHERE read_id = $1", [id]))
        .rows[0]?.n,
    );
  /** The store's COMMITs while `fn` runs, whichever backend (PGlite's worker, PostgreSQL's connection). */
  const commitsIn = async <R>(fn: () => Promise<R>): Promise<[R, number]> => {
    const o = s.store as Any;
    const pglite = typeof o._call === "function";
    const name = pglite ? "_call" : "_run";
    const own = Object.hasOwn(o, name);
    const was = o[name];
    let n = 0;
    o[name] = function (this: unknown, ...a: Any[]) {
      if (pglite ? a[0]?.kind === "commit" : a[0] === "COMMIT") n += 1;
      return was.apply(this, a);
    };
    try {
      return [await fn(), n];
    } finally {
      if (own) o[name] = was;
      else delete o[name];
    }
  };

  it(
    "falling back to one transaction per read, no write of another caller runs between them",
    async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await query(s.store, ctx(), { table: "diary.notes" });
        const [good] = readBufferOf(s.store).entries();
        keepBad(good as never);
        const flushed = flushReads(s.store, system());
        // Queued right after the flush: the good read is already stored when it runs.
        const seen = await s.store.write(async (tx) => ({
          stored: await storedIn(tx, good?.read as string),
          buffered: readBufferOf(s.store).size,
        }));
        expect(seen).toEqual({ stored: 1, buffered: 0 });
        expect(await flushed).toEqual({ flushed: 1 });
      } finally {
        logged.mockRestore();
      }
    },
    T,
  );

  it(
    "end to end: a write without sv, made while the flush falls back, finds the read made before it",
    async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        // A second version of the slot: a write without `sv` needs the caller's, by its last read.
        const d = (await schemaDraft(s.store, ctx(), {
          document: {
            slot: "diary",
            base_version: 1,
            timezone: "UTC",
            tables: [
              {
                ...NOTES,
                id: "t1",
                fields: [
                  { ...NOTES.fields[0], id: "f1" },
                  { name: "mood", type: "text", required: false, description: "how it felt" },
                ],
              },
            ],
          },
        })) as Any;
        if (d.item !== undefined) {
          await resolve(s.store, ctx(), {
            id: d.item.id,
            decision: "confirm",
            item_ver: d.item.item_ver,
          } as never);
        }
        await flushReads(s.store, system());
        // A principal that never wrote reads the table: its read only says which version it saw.
        const as = () => ({ ...ctx(), actor: OTHER as never });
        await query(s.store, as(), { table: "diary.notes" });
        const [good] = readBufferOf(s.store).entries();
        keepBad(good as never);
        const flushed = flushReads(s.store, system());
        const out = await write(s.store, as(), {
          evidence: [{ kind: "user_message", text: "sun today" }],
          ops: [{ intent: "insert", table: "diary.notes", set: { what: "sun" } }],
        }).then(
          (r) => ({ ok: r }),
          (e: Any) => ({ refused: { code: e.code, ...e.detail } }),
        );
        expect(out).toMatchObject({ ok: {} });
        expect(await flushed).toEqual({ flushed: 1 });
      } finally {
        logged.mockRestore();
      }
    },
    T,
  );

  it(
    "another failure in the middle of the fallback: that read and those after it kept, in order, the error up",
    async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      // A failure of no class 22/23 (P0001, raise_exception), for one read only.
      const failing = `rd_${"F".repeat(16)}`;
      await s.store.write((tx) =>
        tx.exec(`
          CREATE FUNCTION fail_one_read() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW.read_id = '${failing}' THEN RAISE EXCEPTION 'not now'; END IF;
            RETURN NEW;
          END $$;
          CREATE TRIGGER fail_one_read BEFORE INSERT ON read_log
            FOR EACH ROW EXECUTE FUNCTION fail_one_read();
        `),
      );
      try {
        await query(s.store, ctx(), { table: "diary.notes" });
        const [good] = readBufferOf(s.store).take();
        const after = `rd_${"A".repeat(16)}`;
        const buffer = readBufferOf(s.store);
        buffer.record(good as never);
        keepBad(good as never);
        buffer.record({ ...good, read: failing } as never);
        buffer.record({ ...good, read: after } as never);
        const out = await flushReads(s.store, system()).then(
          () => "flushed",
          (e: unknown) => String(e),
        );
        expect(out).toContain("not now");
        expect(buffer.entries().map((e) => e.read)).toEqual([failing, after]);
        expect(
          await s.store.read(async (tx) => [
            await storedIn(tx, good?.read as string),
            await storedIn(tx, failing),
            await storedIn(tx, after),
          ]),
        ).toEqual([1, 0, 0]);
      } finally {
        readBufferOf(s.store).take();
        await s.store.write((tx) =>
          tx.exec(
            "DROP TRIGGER IF EXISTS fail_one_read ON read_log; DROP FUNCTION IF EXISTS fail_one_read()",
          ),
        );
        logged.mockRestore();
      }
    },
    T,
  );

  it(
    "with nothing refused, one transaction: the reads written in it, counted",
    async () => {
      await query(s.store, ctx(), { table: "diary.notes" });
      await query(s.store, ctx(), { table: "ledger.notes" });
      const [out, commits] = await commitsIn(() => flushReads(s.store, system()));
      expect({ out, commits }).toEqual({ out: { flushed: 2 }, commits: 1 });
      expect(readBufferOf(s.store).size).toBe(0);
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
