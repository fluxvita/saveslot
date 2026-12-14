// A write to an entity of a state table a carried-out deletion touched, read as written: its
// existence items take their status as the source table holds it (as on the other tables), and
// where the row so read still differs from what the version table holds for it, the write reports
// `not_implemented` (`executed_deletion_on_row`): across an execution an answer may only become
// more conservative (07-scope-v1 §3.4), never one judged on a state that is not stored. Fictional
// names and values.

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
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let s: ReusableStore;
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
    now: `2026-11-10T08:${String(++minute).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-write-executed-state-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-executed-state-anchor-"));
  return () => rmSync(dir, { recursive: true, force: true });
});

async function setup(table: Any) {
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "ledger", base_version: null, timezone: "UTC", tables: [table] },
  });
  const w = (ops: unknown[], text: string, key?: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops,
      ...(key !== undefined ? { idempotency_key: key } : {}),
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
    return d.deletion.id as string;
  };
  const shown = async () => ((await query(s.store, ctx(), { table: table.name })) as Any).rows;
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-12T09:00:00.000Z" as never,
    });
  return { w, del, execute, shown };
}

const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    return e;
  }
  return undefined;
};

/** The version table's name, and the current version of the store (its latest cell). */
const verTable = () =>
  s.store.read(
    async (tx) =>
      (
        await tx.query<{ table_name: string }>(
          "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
        )
      ).rows[0]?.table_name as string,
  );
const currentVer = async () => {
  const t = await verTable();
  const v = await s.store.read(
    async (tx) =>
      (await tx.query<{ v: unknown }>(`SELECT max(rec_from) AS v FROM "${t}"`)).rows[0]?.v,
  );
  return `v${Number(v)}.0`;
};
const answer = (r: Any): Any =>
  r === undefined
    ? { code: "applied" }
    : { code: r.code, kind: r.detail?.kind, reason: r.detail?.reason };

const PLANS = {
  name: "plans",
  kind: "base",
  description: "plans",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "a", type: "text", required: true, description: "a" },
    { name: "c", type: "text", description: "c" },
  ],
};

for (const mode of ["pending", "carried out"] as const) {
  it(
    `a stale revoke a candidate, its rival's source deleted (${mode}): a write of c alone where the entity has ended is refused for the required field, and leaves no cell`,
    async () => {
      const { w, del, execute } = await setup(PLANS);
      const r1 = await w(
        [{ table: "plans", intent: "insert", set: { a: "1" }, valid_from: "2026-10-01" }],
        "J01 one",
      );
      const entity = r1.ops[0].target.entity as string;
      await w(
        [
          {
            table: "plans",
            intent: "update",
            entity,
            ver: r1.ops[0].ver,
            set: { a: "3" },
            valid_from: "2026-10-10",
          },
        ],
        "J02 three",
      );
      const rv = await w(
        [
          {
            table: "plans",
            intent: "revoke",
            entity,
            ver: r1.ops[0].ver,
            valid_from: "2026-10-10",
          },
        ],
        "J03 gone",
      );
      expect(
        Object.values(rv.ops[0].fields as Record<string, { result: string }[]>)
          .flat()
          .map((x) => x.result),
      ).toContain("candidate");
      // The replay puts the revoke in effect: the entity ends at 10-10.
      const d = await del("J02 three");
      if (mode === "carried out") await execute(d);
      const c5 = () =>
        w(
          [
            {
              table: "plans",
              intent: "update",
              entity,
              ver: ver,
              set: { c: "5" },
              valid_from: "2026-10-12",
              valid_to: "2026-10-14",
            },
          ],
          "J05 five",
        );
      let ver = await currentVer();
      const e = await thrown(c5);
      expect({ ...answer(e), field: e?.detail?.details?.[0]?.field }).toEqual({
        code: "validation_failed",
        kind: undefined,
        reason: "write",
        field: "a",
      });
      // Nothing of it stored, and a later write of a alone over that stretch does not bring it.
      const t = await verTable();
      const cells = await s.store.read(
        async (tx) =>
          (
            await tx.query<{ n: unknown }>(
              `SELECT count(*) AS n FROM "${t}" WHERE row_id = $1 AND f_f2 IS NOT NULL`,
              [entity],
            )
          ).rows[0]?.n,
      );
      expect(Number(cells)).toBe(0);
      ver = await currentVer();
      await thrown(() =>
        w(
          [
            {
              table: "plans",
              intent: "update",
              entity,
              ver,
              set: { a: "9" },
              valid_from: "2026-10-12",
              valid_to: "2026-10-14",
            },
          ],
          "J06 nine",
        ),
      );
      const shown = (await query(s.store, ctx(), {
        table: "plans",
        valid_during: ["2026-09-01", "2027-01-01"],
      } as never)) as Any;
      expect(shown.rows.map((x: Any) => x.values.c)).not.toContain("5");
    },
    T,
  );
}

const BUDGETS = {
  name: "budgets",
  kind: "base",
  description: "a budget over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "amount", type: "text", required: true, description: "how much" },
    { name: "place", type: "text", description: "where it is spent" },
  ],
};
const U2 = `u_${"2".repeat(26)}`;

it(
  "an amount another principal confirmed with its own words, the first words deleted and carried out: a write the version table can take is not refused as falling where there is no value",
  async () => {
    const { w, del, execute } = await setup(BUDGETS);
    const w2 = (ops: unknown[], text: string): Promise<Any> =>
      write(
        s.store,
        createOpsContext({
          tenant: TENANT,
          actor: U2,
          trigger: null,
          task: "w",
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now: `2026-11-10T08:${String(++minute).padStart(2, "0")}:00.000Z`,
          confirmation: null,
        }),
        { sv: 1, evidence: [{ kind: "user_message", text }], ops },
      );
    await w(
      [{ intent: "insert", table: "budgets", valid_from: "2026-11-01", set: { amount: "9" } }],
      "another one, 9",
    );
    const r0 = await w(
      [
        {
          intent: "insert",
          table: "budgets",
          valid_from: "2026-11-01",
          set: { amount: "12", place: "home" },
        },
      ],
      "step 0: the first, 12 at home",
    );
    const entity = r0.ops[0].target.entity as string;
    const r1 = await w2(
      [
        {
          intent: "update",
          table: "budgets",
          entity,
          ver: r0.ops[0].ver,
          valid_from: "2026-11-01",
          set: { amount: "12" },
          evidence_by_field: { amount: [0] },
        },
      ],
      "step 1: the amount is indeed 12",
    );
    const v1 = r1.ops[0].ver ?? r0.ops[0].ver;
    await w(
      [
        {
          intent: "update",
          table: "budgets",
          entity,
          ver: v1,
          valid_from: "2026-11-01",
          set: { place: "v2" },
        },
      ],
      "step 2: the place is v2",
    );
    const d = await del("step 0: the first, 12 at home");
    const probe = (ver: string) =>
      thrown(() =>
        w(
          [
            {
              intent: "update",
              table: "budgets",
              entity,
              ver,
              valid_from: "2026-11-01",
              set: { place: "probed" },
            },
          ],
          "a probe",
        ),
      );
    await execute(d);
    // The amount is still stored from 11-01 (step 1's words); read as written, the entity has none
    // there. The two readings differ: not judged in this version.
    expect(answer(await probe(await currentVer()))).toEqual({
      code: "internal",
      kind: "executed_deletion_on_row",
      reason: "not_implemented",
    });
    // A write that missed the carried-out deletion names its kind as well.
    expect(answer(await probe(r0.ops[0].ver))).toEqual({
      code: "internal",
      kind: "executed_deletion_on_row",
      reason: "not_implemented",
    });
  },
  T,
);

it(
  "the same amount, the place never given: a write of the place, empty as stored and as read, is refused where only whether the amount has a value differs",
  async () => {
    const { w, del, execute } = await setup(BUDGETS);
    const w2 = (ops: unknown[], text: string): Promise<Any> =>
      write(
        s.store,
        createOpsContext({
          tenant: TENANT,
          actor: U2,
          trigger: null,
          task: "w",
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now: `2026-11-10T08:${String(++minute).padStart(2, "0")}:00.000Z`,
          confirmation: null,
        }),
        { sv: 1, evidence: [{ kind: "user_message", text }], ops },
      );
    const r0 = await w(
      [{ intent: "insert", table: "budgets", valid_from: "2026-11-01", set: { amount: "12" } }],
      "step 0: the first, 12",
    );
    const entity = r0.ops[0].target.entity as string;
    await w2(
      [
        {
          intent: "update",
          table: "budgets",
          entity,
          ver: r0.ops[0].ver,
          valid_from: "2026-11-01",
          set: { amount: "12" },
          evidence_by_field: { amount: [0] },
        },
      ],
      "step 1: the amount is indeed 12",
    );
    const d = await del("step 0: the first, 12");
    await execute(d);
    const currentVerSync = await currentVer();
    // The place is empty both as stored and as read as written; the amount, which decides whether
    // the entity has a value, is stored from 11-01 and read as written has none there. The check of
    // intervals without a value would read it wrong: not judged.
    const e = await thrown(() =>
      w(
        [
          {
            intent: "update",
            table: "budgets",
            entity,
            ver: currentVerSync,
            valid_from: "2026-11-01",
            set: { place: "probed" },
          },
        ],
        "a probe",
      ),
    );
    expect(answer(e)).toEqual({
      code: "internal",
      kind: "executed_deletion_on_row",
      reason: "not_implemented",
    });
  },
  T,
);
