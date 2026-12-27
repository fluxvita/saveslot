// A row a deletion in its grace period affects, as a caller is told of it (03-deletion «Cancelling a
// deletion and the grace period»): a read marks it `pending_deletion`, and the receipt of a write to
// it says that the deletion, due when, can no longer be cancelled; which is then so. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancelDeletion, history, query, write } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Clock,
  clock,
  contextOf,
  KINDS,
  type Kind,
  type Row,
  type Tenant,
  tenantOf,
  writeOn,
} from "./testing/gone-row.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 240_000;
let live: ReusableStore;
let dir: string;
let now: Clock;
let t: Tenant;
let cancel: (id: string) => Promise<Any>;

beforeAll(async () => {
  live = await openReusable("saveslot-deletion-told-");
}, T);
afterAll(async () => {
  await live?.close();
}, T);
beforeEach(async () => {
  await live.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-deletion-told-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  now = clock("2026-11-10T08:00:00.000Z");
  t = tenantOf(live.store, anchor, now);
  cancel = (id) =>
    cancelDeletion(live.store, anchor, contextOf(now()), {
      id,
      request: { content: `cancel ${id}` },
    } as never);
  await t.setUp();
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

let n = 0;
/** One request of these ops, and what its receipt warns of a pending deletion. */
const told = async (...ops: object[]) => {
  const r: Any = await write(live.store, contextOf(now()), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `said ${++n}` }],
    ops,
  } as never);
  return ((r.warnings ?? []) as Any[]).filter((w) => w.code === "pending_deletion_on_target");
};
const place = (r: Row, to: string) => ({
  table: `meals_${r.kind}`,
  intent: "update",
  ...r.on,
  ...(r.kind === "state" ? { valid_from: "2026-10-01" } : {}),
  set: { place: to },
});
const dueOf = async (id: string) =>
  (
    (await live.store.read((tx) =>
      tx.query("SELECT due_at FROM deletions WHERE id = $1", [id] as never),
    )) as { rows: { due_at: string }[] }
  ).rows[0]?.due_at;
/** The mark of each row of the table, by its place. */
const marks = async (kind: Kind) =>
  Object.fromEntries((await t.shown(kind)).map((x) => [x.values.place, x.marks?.pending_deletion]));

describe.each(KINDS)("on a table of time %s", (kind) => {
  it(
    "the affected row only is marked and warned of, in a request that writes several; the deletion then cannot be cancelled",
    async () => {
      const [r, other] = [await t.row(kind), await t.row(kind)];
      await t.send(`meals_${kind}`, place(other, "east"));
      const later = await t.send(`meals_${kind}`, place(r, "south"));
      expect(await marks(kind)).toEqual({ east: undefined, south: undefined });
      const id = await t.remove(later.words);
      expect(await marks(kind)).toEqual({ east: undefined, north: { item: id } });
      const asOf: Any = await history(live.store, contextOf(now()), {
        table: `meals_${kind}`,
        ...r.on,
        mode: "as_of",
        as_of: later.seq - 1,
      } as never);
      expect(asOf.rows[0].marks.pending_deletion).toEqual({ item: id });

      const due = await dueOf(id);
      expect(
        await told(place(other, "west"), place(r, "up"), { ...place(r, "down"), ver: undefined }),
      ).toEqual([{ code: "pending_deletion_on_target", op: 1, item: id, expires_at: due }]);
      await expect(cancel(id)).rejects.toMatchObject({ detail: { kind: "ops_after_deletion" } });
      // Still affected until it is carried out, and not after.
      expect(await marks(kind)).toEqual({ west: undefined, down: { item: id } });
      await t.carryOut();
      expect(await marks(kind)).toEqual({ west: undefined, down: undefined });
      expect(await told(place(r, "back"))).toEqual([]);
    },
    T,
  );

  it(
    "a write that names the affected row as a premise, on another row or a new one, is warned of: the deletion then cannot be cancelled",
    async () => {
      const table = `meals_${kind}`;
      for (const create of [false, true]) {
        const [r, other] = [await t.row(kind), await t.row(kind)];
        const later = await t.send(table, place(r, "south"));
        const id = await t.remove(later.words);
        const seen: Any = await query(live.store, contextOf(now()), { table } as never);
        const on = Object.values(r.on)[0];
        const ver = seen.rows.find((x: Any) => (x.row ?? x.entity) === on).ver;
        const premises = [{ table, ...r.on, ver }];
        const op = create
          ? {
              table,
              intent: "insert",
              ...(kind === "state" ? { valid_from: "2026-10-01" } : {}),
              set: {
                name: "a new one",
                amount: "5",
                ...(kind === "event" ? { on: "2026-10-02" } : {}),
              },
              premises,
            }
          : { ...place(other, "west"), premises };
        // Without the premise the write takes nothing away.
        expect(await told(place(other, "east"))).toEqual([]);
        expect(await told({ ...place(other, "up"), ver: undefined }, op)).toEqual([
          { code: "pending_deletion_on_target", op: 1, item: id, expires_at: await dueOf(id) },
        ]);
        await expect(cancel(id)).rejects.toMatchObject({ detail: { kind: "premise" } });
      }
    },
    T,
  );

  it(
    "a write that changes nothing on the affected row but declares a premise is warned of: the deletion then cannot be cancelled",
    async () => {
      const table = `meals_${kind}`;
      const [r, other] = [await t.row(kind), await t.row(kind)];
      const later = await t.send(table, place(r, "south"));
      const id = await t.remove(later.words);
      const seen: Any = await query(live.store, contextOf(now()), { table } as never);
      const on = Object.values(other.on)[0];
      const ver = seen.rows.find((x: Any) => (x.row ?? x.entity) === on).ver;
      expect(await told({ ...place(r, "north"), premises: [{ table, ...other.on, ver }] })).toEqual(
        [{ code: "pending_deletion_on_target", op: 0, item: id, expires_at: await dueOf(id) }],
      );
      await expect(cancel(id)).rejects.toMatchObject({ detail: { kind: "premise" } });
    },
    T,
  );

  it(
    "each deletion on the row is given once; the mark names the one due last",
    async () => {
      const r = await t.row(kind);
      const a = await t.send(`meals_${kind}`, place(r, "south"));
      const b = await t.send(`meals_${kind}`, place(r, "west"));
      const first = await t.remove(a.words);
      now.pass(0.25);
      const second = await t.remove(b.words);
      expect(await marks(kind)).toEqual({ north: { item: second } });
      expect(await told(place(r, "up"))).toEqual([
        {
          code: "pending_deletion_on_target",
          op: 0,
          item: first,
          expires_at: await dueOf(first),
        },
        {
          code: "pending_deletion_on_target",
          op: 0,
          item: second,
          expires_at: await dueOf(second),
        },
      ]);
    },
    T,
  );
});

it(
  "a write that became a candidate is warned of too: the deletion cannot be cancelled either",
  async () => {
    const r = await t.row("event");
    const later = await writeOn(t, r, "update");
    const changed = await writeOn(t, r, "correct");
    const id = await t.remove(changed.words);
    const w = await told({ ...place(r, "up"), ver: r.ver });
    expect(w).toMatchObject([{ item: id }]);
    expect(later.seq).toBeLessThan(changed.seq);
    await expect(cancel(id)).rejects.toMatchObject({ detail: { kind: "ops_after_deletion" } });
  },
  T,
);

it(
  "a write that changes nothing: warned exactly when the deletion can no longer be cancelled",
  async () => {
    const r = await t.row("none");
    const later = await t.send("meals_none", place(r, "south"));
    const id = await t.remove(later.words);
    const w = await told(place(r, "north"));
    const refused = await cancel(id).then(
      () => false,
      () => true,
    );
    expect(w.length > 0).toBe(refused);
  },
  T,
);

it(
  "a row no pending deletion affects carries no mark, a deletion pending elsewhere",
  async () => {
    const [r, other] = [await t.row("event"), await t.row("event")];
    await t.remove(r.words);
    const rows = (
      (await query(live.store, contextOf(now()), { table: "meals_event" } as never)) as Any
    ).rows as Any[];
    expect(rows.map((x) => [x.row, x.marks?.pending_deletion])).toEqual([
      [(other.on as { row: string }).row, undefined],
    ]);
  },
  T,
);
