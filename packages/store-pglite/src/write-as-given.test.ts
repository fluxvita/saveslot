// A write to a row a deletion touched, judged on the row as the log last gave it (09-event-format
// §5.7; 07-scope-v1 §3.4): carried out, the answer and what is stored after it are those of the same
// history without the write whose words were deleted, and so while the deletion is pending (but for
// an undo of an item the deletion restates, refused then). Each history three ways; every row a
// deletion lists held to storage after each step. Fictional names and values.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { expectAsGiven } from "./testing/as-given.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const TENANT = `tn_${"7".repeat(26)}`;
const U1 = `u_${"1".repeat(26)}`;
const U2 = `ci_${"2".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let s: ReusableStore;
let minute = 0;
let hour = 8;
const ctx = (actor = U1) => {
  if (++minute > 59) {
    minute = 0;
    hour++;
  }
  return createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
};
beforeAll(async () => {
  s = await openReusable("saveslot-write-as-given-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  minute = 0;
  hour = 8;
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-as-given-anchor-"));
  return () => rmSync(dir, { recursive: true, force: true });
});

const TABLE = {
  name: "plans",
  kind: "base",
  description: "plans",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "a", type: "text", required: true, description: "a" },
    { name: "c", type: "text", description: "c" },
    { name: "d", type: "date", description: "d" },
    { name: "z", type: "zoned_datetime", description: "z" },
    {
      name: "q",
      type: "quantity",
      unit: "CNY",
      description: "q",
    },
    { name: "n", type: "integer", description: "n" },
  ],
};

async function setup() {
  // A register for each history: a case empties the store and builds a second one in it, and a
  // confirmation is refused when the register has a deletion the log has not.
  const anchor = openFileAnchorStore(join(mkdtempSync(join(dir, "h-")), "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [U2]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "ledger", base_version: null, timezone: "UTC", tables: [TABLE] },
  });
  let n = 0;
  const w = (ops: Any[], text: string, actor = U1): Promise<Any> =>
    write(s.store, ctx(actor), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops: ops.map((o) => ({ table: "plans", ...o })),
      idempotency_key: `k${++n}`,
    });
  const del = async (text: string) => {
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          [`%${text}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    const d = (await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${text.replaceAll(" ", "_")}`,
    })) as Any;
    await expectAsGiven(s.store, "after a confirmation");
    return d.deletion.id as string;
  };
  const execute = async (id: string) => {
    await executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-12T09:00:00.000Z" as never,
    });
    await expectAsGiven(s.store, "after an execution");
  };
  const ver = async (entity: string) =>
    (
      (await query(s.store, ctx(), {
        table: "plans",
        valid_during: ["2026-01-01", "2028-01-01"],
      } as never)) as Any
    ).rows.find((x: Any) => x.entity === entity)?.ver as string;
  const shown = async (entity: string) =>
    (
      (await query(s.store, ctx(), {
        table: "plans",
        valid_during: ["2026-01-01", "2028-01-01"],
      } as never)) as Any
    ).rows
      .filter((x: Any) => x.entity === entity)
      .map((x: Any) => [x.valid_from, x.valid_to ?? null, x.values]);
  return { w, del, execute, ver, shown, anchor };
}

/** A write's answer without what differs between histories by construction (IDs, versions). */
const attempt = async (f: () => Promise<Any>): Promise<Any> => {
  try {
    const r = await f();
    // A resolution's answer holds the write it made.
    return (r.ops ?? r.write?.ops ?? []).map((o: Any) =>
      Object.fromEntries(
        Object.entries(o.fields ?? {}).map(([k, v]) => [
          k,
          (Array.isArray(v) ? v : [v]).map((x: Any) => ({
            result: x.result,
            ...(x.after !== undefined ? { after: x.after } : {}),
            ...(x.valid !== undefined ? { valid: x.valid } : {}),
          })),
        ]),
      ),
    );
  } catch (e) {
    const x = e as Any;
    return { code: x.code, kind: x.detail?.kind, reason: x.detail?.reason };
  }
};

type Mode = "control" | "pending" | "executed";
type H = Awaited<ReturnType<typeof setup>>;
interface History {
  /** Builds the history; `skip` leaves out the write whose words are deleted. Returns the entity. */
  build: (h: H, skip: boolean) => Promise<{ entity: string; extra?: Any }>;
  /** The words deleted. */
  deleted: string;
  /** The writes probed, each on a fresh copy of the history. */
  probes: Record<string, (h: H, entity: string, ver: string, extra: Any) => Promise<Any>>;
}

const up = (entity: string, ver: string | undefined, set: Any, from?: string, to?: string) => ({
  intent: "update",
  entity,
  ...(ver !== undefined ? { ver } : {}),
  set,
  ...(from !== undefined ? { valid_from: from } : {}),
  ...(to !== undefined ? { valid_to: to } : {}),
});

const HISTORIES: Record<string, History> = {
  // A1 and A2: an entity whose two readings are the same; a deletion erased another field's day.
  typed: {
    deleted: "K02",
    build: async (h, skip) => {
      const r = await h.w(
        [
          {
            intent: "insert",
            set: {
              a: "1",
              d: "2026-01-02",
              z: "2026-12-04T23:00:00+08:00[Asia/Shanghai]",
              q: { value: "45", unit: "CNY" },
              n: 3,
            },
            valid_from: "2026-10-01",
          },
        ],
        "K01 all",
      );
      const entity = r.ops[0].target.entity as string;
      if (!skip)
        await h.w(
          [up(entity, r.ops[0].ver, { c: "1" }, "2026-10-05", "2026-10-06")],
          "K02 one day",
        );
      return { entity };
    },
    probes: {
      date: (h, e, v) => h.w([up(e, v, { d: "2026-01-03" }, "2026-10-08", "2026-10-09")], "P d"),
      zoned: (h, e, v) =>
        h.w(
          [up(e, v, { z: "2026-12-05T23:00:00+08:00[Asia/Shanghai]" }, "2026-10-08", "2026-10-09")],
          "P z",
        ),
      quantity: (h, e, v) =>
        h.w([up(e, v, { q: { value: "46", unit: "CNY" } }, "2026-10-08", "2026-10-09")], "P q"),
      integer: (h, e, v) => h.w([up(e, v, { n: 4 }, "2026-10-08", "2026-10-09")], "P n"),
      twoOpsSameField: (h, e, v) =>
        h.w(
          [up(e, v, { c: "5" }, "2026-10-12"), up(e, undefined, { c: "6" }, "2026-10-20")],
          "P two",
        ),
      writeThenRevoke: (h, e, v) =>
        h.w(
          [
            up(e, v, { c: "5" }, "2026-10-12"),
            { intent: "revoke", entity: e, valid_from: "2026-11-01", valid_to: "2026-11-05" },
          ],
          "P wr",
        ),
    },
  },
  // A3: high impact (1) reads the segment next to the write's stretch.
  adjoining: {
    deleted: "L02",
    build: async (h, skip) => {
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "L01 a",
      );
      const entity = r.ops[0].target.entity as string;
      let v = r.ops[0].ver as string;
      if (!skip) {
        const x = await h.w([up(entity, v, { c: "1" }, "2026-10-05")], "L02 c one");
        v = x.ops[0].ver ?? v;
      }
      const y = await h.w(
        [{ ...up(entity, v, { c: "1" }, "2026-10-05"), evidence_by_field: { c: [0] } }],
        "L03 c one indeed",
        U2,
      );
      v = y.ops[0].ver ?? v;
      await h.w([up(entity, await h.ver(entity), { c: "3" }, "2026-10-20")], "L04 c three");
      return { entity };
    },
    probes: {
      startSideClosed: (h, e, v) => h.w([up(e, v, { c: "1" }, "2026-10-20", "2026-10-25")], "P s1"),
      startSideOpen: (h, e, v) => h.w([up(e, v, { c: "1" }, "2026-10-20")], "P s2"),
      endSide: (h, e, v) => h.w([up(e, v, { c: "3" }, "2026-10-15", "2026-10-20")], "P e1"),
      // A resolution on the row: the awaiting write confirmed (resolve loads the row as a write).
      confirmed: async (h, e, v) => {
        const r = await h.w([up(e, v, { c: "1" }, "2026-10-20", "2026-10-25")], "P conf");
        const item = r.pending?.[0];
        if (item === undefined) return r;
        return resolve(s.store, ctx(), {
          id: item.id,
          decision: "confirm",
          item_ver: item.item_ver,
        });
      },
    },
  },
  // A4: an undo reads the value under the write it undoes.
  undo: {
    deleted: "M02",
    build: async (h, skip) => {
      const r = await h.w(
        [{ intent: "insert", set: { a: "0" }, valid_from: "2026-10-01" }],
        "M01 zero",
      );
      const entity = r.ops[0].target.entity as string;
      const v0 = r.ops[0].ver as string;
      if (!skip) await h.w([up(entity, v0, { a: "3" }, "2026-10-10")], "M02 three");
      await h.w([up(entity, v0, { a: "4" }, "2026-10-10", "2026-10-20")], "M03 four");
      const five = await h.w(
        [up(entity, await h.ver(entity), { a: "5" }, "2026-10-10", "2026-10-20")],
        "M04 five",
      );
      await h.w(
        [up(entity, await h.ver(entity), { a: "6" }, "2026-10-01", "2026-10-10")],
        "M05 six",
      );
      await h.w(
        [up(entity, await h.ver(entity), { a: "6" }, "2026-10-20", "2026-12-01")],
        "M06 six",
      );
      return { entity, extra: { five: five.seq } };
    },
    probes: {
      undoFive: (h, e, v, x) => h.w([{ entity: e, ver: v, revert: { undo: x.five } }], "P undo"),
    },
  },
  // The open end: a write with no end over a candidate the deletion put in effect.
  openEnd: {
    deleted: "N02",
    build: async (h, skip) => {
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "N01 a",
      );
      const entity = r.ops[0].target.entity as string;
      const v0 = r.ops[0].ver as string;
      if (!skip) await h.w([up(entity, v0, { c: "3" }, "2026-10-10")], "N02 three");
      await h.w([up(entity, v0, { c: "4" }, "2026-10-10", "2026-10-20")], "N03 four");
      return { entity };
    },
    probes: {
      fromFifth: (h, e, v) => h.w([up(e, v, { c: "8" }, "2026-10-05")], "P open"),
    },
  },
  // (b) An interval block cleared, the item's other blocks there: a write with a default end that
  // rested on the deleted write's start, given its interval again by the deletion's restatement.
  restatedInterval: {
    deleted: "R02",
    build: async (h, skip) => {
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "R01 a",
      );
      const entity = r.ops[0].target.entity as string;
      if (!skip) await h.w([up(entity, r.ops[0].ver, { c: "3" }, "2026-10-10")], "R02 three");
      await h.w([up(entity, await h.ver(entity), { c: "1" }, "2026-10-05")], "R03 one");
      return { entity };
    },
    probes: {
      inside: (h, e, v) => h.w([up(e, v, { c: "7" }, "2026-10-12", "2026-10-14")], "P inside"),
      over: (h, e, v) => h.w([up(e, v, { c: "2" }, "2026-10-05")], "P over"),
    },
  },
  // (c) A candidate taken, its words then deleted: the take's write-back read as restated.
  takenCandidate: {
    deleted: "T03",
    build: async (h, skip) => {
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "T01 a",
      );
      const entity = r.ops[0].target.entity as string;
      const v0 = r.ops[0].ver as string;
      await h.w([up(entity, v0, { c: "2" }, "2026-10-05")], "T02 two");
      if (!skip) {
        const c = await h.w([up(entity, v0, { c: "3" }, "2026-10-05")], "T03 three", U2);
        const item = c.pending[0];
        await resolve(s.store, ctx(), {
          id: item.id,
          decision: "take_candidate",
          item_ver: item.item_ver,
        });
      }
      return { entity };
    },
    probes: {
      inside: (h, e, v) => h.w([up(e, v, { c: "9" }, "2026-10-12", "2026-10-14")], "P take"),
    },
  },
  // S1, first history: a stale revoke a candidate, its rival's words deleted.
  s1revoke: {
    deleted: "J02",
    build: async (h, skip) => {
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "J01 one",
      );
      const entity = r.ops[0].target.entity as string;
      const v0 = r.ops[0].ver as string;
      if (!skip) await h.w([up(entity, v0, { a: "3" }, "2026-10-10")], "J02 three");
      await h.w([{ intent: "revoke", entity, ver: v0, valid_from: "2026-10-10" }], "J03 gone");
      return { entity };
    },
    probes: {
      cAlone: (h, e, v) => h.w([up(e, v, { c: "5" }, "2026-10-12", "2026-10-14")], "P c"),
      aAndC: (h, e, v) => h.w([up(e, v, { a: "9", c: "5" }, "2026-10-12", "2026-10-14")], "P ac"),
    },
  },
  // S1, second history: a value another principal confirmed with its own words.
  s1corroborated: {
    deleted: "Q01",
    build: async (h, skip) => {
      let entity: string;
      let v: string;
      if (!skip) {
        const r = await h.w(
          [{ intent: "insert", set: { a: "12", c: "home" }, valid_from: "2026-11-01" }],
          "Q01 twelve at home",
        );
        entity = r.ops[0].target.entity as string;
        v = r.ops[0].ver as string;
        const y = await h.w(
          [{ ...up(entity, v, { a: "12" }, "2026-11-01"), evidence_by_field: { a: [0] } }],
          "Q02 twelve indeed",
          U2,
        );
        v = y.ops[0].ver ?? v;
      } else {
        const r = await h.w(
          [{ intent: "insert", set: { a: "12" }, valid_from: "2026-11-01" }],
          "Q02 twelve indeed",
          U2,
        );
        entity = r.ops[0].target.entity as string;
        v = r.ops[0].ver as string;
      }
      await h.w([up(entity, await h.ver(entity), { c: "v2" }, "2026-11-01")], "Q03 place v2");
      return { entity };
    },
    probes: {
      place: (h, e, v) => h.w([up(e, v, { c: "probed" }, "2026-11-01")], "P place"),
      placeLater: (h, e, v) =>
        h.w([up(e, v, { c: "probed" }, "2026-11-20", "2026-11-25")], "P place2"),
    },
  },
};

/** The answers of each probe: without the deleted write, with the deletion pending, carried out. */
const run = async (hist: History, probe: string) => {
  const out: Record<Mode, { answer: Any; after: Any }> = {} as never;
  for (const mode of ["control", "pending", "executed"] as Mode[]) {
    await s.reset();
    minute = 0;
    hour = 8;
    const h = await setup();
    const { entity, extra } = await hist.build(h, mode === "control");
    if (mode !== "control") {
      const d = await h.del(hist.deleted);
      if (mode === "executed") await h.execute(d);
    }
    const ver = await h.ver(entity);
    const answer = await attempt(() => (hist.probes[probe] as Any)(h, entity, ver, extra));
    await expectAsGiven(s.store, `after ${probe}`);
    out[mode] = { answer, after: await h.shown(entity) };
  }
  return out;
};

const REFUSED_PENDING = new Set(["undo/undoFive", "adjoining/confirmed"]);

for (const [name, hist] of Object.entries(HISTORIES)) {
  for (const probe of Object.keys(hist.probes)) {
    it(
      `${name} / ${probe}: carried out, as without the deleted write; pending, the same`,
      async () => {
        const r = await run(hist, probe);
        expect(r.executed).toEqual(r.control);
        // An undo, or a resolution, on a row a pending deletion targets is refused while it is
        // pending (03-deletion «Cancelling a deletion and the grace period»).
        if (REFUSED_PENDING.has(`${name}/${probe}`))
          expect(r.pending.answer).toMatchObject({
            code: "invalid_argument",
            reason: "pending_deletion_target",
          });
        else expect(r.pending).toEqual(r.control);
      },
      T,
    );
  }
}

it(
  "undo / undoFive: carried out, the undo writes back 4, the candidate the deletion put in effect",
  async () => {
    const r = await run(HISTORIES["undo"] as History, "undoFive");
    expect(r.executed.after).toContainEqual([
      "2026-10-10",
      "2026-10-20",
      expect.objectContaining({ a: "4" }),
    ]);
  },
  T,
);

/** A deletion cancelled (`resolve`, `deletion` · `cancel`), the anchor store serving it. */
const cancel = async (h: { anchor: unknown }, id: string) => {
  await resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor: h.anchor } as never);
  await expectAsGiven(s.store, "after a cancellation");
};

it(
  "a cancelled deletion's restatements are not read: a candidate taken back to the previous value, that value's words deleted, the deletion cancelled",
  async () => {
    // The cancellation gives back what the deletion took (03-deletion «Cancelling a deletion»): the
    // row as the log last gave it leaves the cancelled deletion's restatements out, and is what
    // `apply` stored. A write after it answers as in the history never deleted.
    const run = async (deleted: boolean) => {
      await s.reset();
      minute = 0;
      hour = 8;
      const h = await setup();
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "C01 one",
      );
      const entity = r.ops[0].target.entity as string;
      const v0 = r.ops[0].ver as string;
      await h.w([up(entity, v0, { a: "2" }, "2026-10-05")], "C02 two");
      const c = await h.w([up(entity, v0, { a: "3" }, "2026-10-05")], "C03 three", U2);
      const item = c.pending?.[0];
      expect(item?.type).toBe("conflict");
      await resolve(s.store, ctx(), {
        id: item.id,
        decision: "take_previous",
        item_ver: item.item_ver,
      } as never);
      if (deleted) await cancel(h, await h.del("C02 two"));
      const at = await h.ver(entity);
      const answer = await attempt(() =>
        h.w([up(entity, at, { a: "9" }, "2026-10-12", "2026-10-14")], "P nine"),
      );
      await expectAsGiven(s.store, "after the probe");
      return { answer, after: await h.shown(entity) };
    };
    expect(await run(true)).toEqual(await run(false));
  },
  T,
);

it(
  "of two standing deletions restating one item, the latest restatement is read",
  async () => {
    // R03, written after R02 (10-10) and R04 (10-20), ends by default at R02's start. D1 deletes
    // R02: R03 is restated to end at R04's start. D2 deletes R04: R03 is restated again, open.
    // Both carried out, the row reads R03 open, as stored, and a write answers as in the history
    // without R02 and R04.
    const run = async (deleted: boolean) => {
      await s.reset();
      minute = 0;
      hour = 8;
      const h = await setup();
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "R01 a",
      );
      const entity = r.ops[0].target.entity as string;
      if (deleted) {
        await h.w([up(entity, r.ops[0].ver, { c: "3" }, "2026-10-10")], "R02 three");
        await h.w([up(entity, await h.ver(entity), { c: "5" }, "2026-10-20")], "R04 five");
      }
      await h.w([up(entity, await h.ver(entity), { c: "1" }, "2026-10-05")], "R03 one");
      if (deleted) {
        // Both confirmed before either is carried out: a deletion on a row a carried-out deletion
        // touched is refused in this version (07-scope-v1 §7).
        const d1 = await h.del("R02 three");
        const d2 = await h.del("R04 five");
        await h.execute(d1);
        await h.execute(d2);
      }
      const at = await h.ver(entity);
      const answer = await attempt(() =>
        h.w([up(entity, at, { c: "7" }, "2026-10-25", "2026-10-28")], "P seven"),
      );
      await expectAsGiven(s.store, "after the probe");
      return { answer, after: await h.shown(entity) };
    };
    expect(await run(true)).toEqual(await run(false));
  },
  T,
);

it(
  "a cancellation's restatement after a standing deletion's of the same item is read, the latest in log order",
  async () => {
    // R03, written after R02 (10-10) and R04 (10-20), ends by default at R02's start. D0 deletes
    // R02: R03 is restated to end at R04's start. D1 deletes R04: R03 is restated open. Cancelling
    // D0 restates R03 to end at R02's start again, while D1's restatement stands and stays
    // readable: a cancellation lists no `positions`, so nothing hides the earlier restatement, and
    // only log order puts the cancellation's last. Stored, R03 ends at 10-10; the first readable
    // restatement would leave it open. D1 carried out, a write answers as in the history without R04.
    const run = async (deleted: boolean) => {
      await s.reset();
      minute = 0;
      hour = 8;
      const h = await setup();
      const r = await h.w(
        [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "R01 a",
      );
      const entity = r.ops[0].target.entity as string;
      await h.w([up(entity, r.ops[0].ver, { c: "3" }, "2026-10-10")], "R02 three");
      if (deleted)
        await h.w([up(entity, await h.ver(entity), { c: "5" }, "2026-10-20")], "R04 five");
      await h.w([up(entity, await h.ver(entity), { c: "1" }, "2026-10-05")], "R03 one");
      if (deleted) {
        const d0 = await h.del("R02 three");
        const d1 = await h.del("R04 five");
        await cancel(h, d0);
        await h.execute(d1);
      }
      const after = await h.shown(entity);
      expect(after.find((x: Any) => x[0] === "2026-10-05")?.[1]).toBe("2026-10-10");
      const at = await h.ver(entity);
      const answer = await attempt(() =>
        h.w([up(entity, at, { c: "7" }, "2026-10-25", "2026-10-28")], "P seven"),
      );
      await expectAsGiven(s.store, "after the probe");
      return { answer, after: await h.shown(entity) };
    };
    expect(await run(true)).toEqual(await run(false));
  },
  T,
);

it(
  "the guard: the source table edited by hand under a row a deletion touched, the next write is refused and reading again does not lift it",
  async () => {
    const h = await setup();
    const r = await h.w(
      [{ intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
      "G01 one",
    );
    const entity = r.ops[0].target.entity as string;
    await h.w([up(entity, r.ops[0].ver, { a: "2" }, "2026-10-10")], "G02 two");
    await h.execute(await h.del("G02 two"));
    // What `apply` stored, changed behind its back: the insert's item no longer in effect.
    await s.store.write((tx) =>
      tx.query("UPDATE base_sources SET status = 'corroborated' WHERE row_id = $1", [entity]),
    );
    const probe = async () =>
      attempt(async () =>
        h.w([up(entity, await h.ver(entity), { a: "9" }, "2026-10-12", "2026-10-14")], "P nine"),
      );
    for (const answer of [await probe(), await probe()])
      expect(answer).toEqual({
        code: "internal",
        kind: "executed_deletion_on_row",
        reason: "not_implemented",
      });
  },
  T,
);

it(
  "an undo's write-back whose value the deletion took: read from the restatement alone",
  async () => {
    const h = await setup();
    const day = "2026-10-01";
    const values = async (e: string) =>
      (await h.shown(e)).map(([from, to, v]: Any) => [from, to, { a: v.a, c: v.c, n: v.n }]);
    const r = await h.w([{ intent: "insert", set: { a: "1", c: "1" }, valid_from: day }], "R01");
    const entity = r.ops[0].target.entity as string;
    await h.w([up(entity, r.ops[0].ver, { c: "2" }, day)], "R02 two");
    const three = await h.w([up(entity, await h.ver(entity), { c: "3" }, day)], "R03 three");
    const undone = await h.w(
      [{ entity, ver: await h.ver(entity), revert: { undo: three.seq } }],
      "R04 undo",
    );
    expect(await values(entity)).toEqual([[day, null, { a: "1", c: "2", n: null }]]);
    // The undo gives back the 2; its words deleted, it gives back the 1 in its place.
    const id = await h.del("R02 two");
    expect(await values(entity)).toEqual([[day, null, { a: "1", c: "1", n: null }]]);
    await h.execute(id);
    // No block of the write-back is left but the restatement.
    const blocks = await s.store.read((tx) =>
      tx.query<{ path: string }>(
        `SELECT x.path FROM log_events e JOIN log_content x ON x.seq = e.seq
         WHERE e.type LIKE 'write.%' AND COALESCE(e.op, e.seq) = $1 AND x.body IS NOT NULL
           AND x.path LIKE 'fields/%'`,
        [undone.seq],
      ),
    );
    expect(blocks.rows).toEqual([]);
    await h.w([up(entity, await h.ver(entity), { n: 7 }, day)], "R05 seven");
    await expectAsGiven(s.store, "after a write");
    expect(await values(entity)).toEqual([[day, null, { a: "1", c: "1", n: "7" }]]);
  },
  T,
);
