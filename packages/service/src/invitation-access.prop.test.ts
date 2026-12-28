// Confirmations, withdrawals, the listing, the scan and the kind's own operations meeting in any
// order (02-architecture §9 «Inviting and confirming»). Each stops before every step it takes in a
// database, and one at a time goes on, as the schedule drawn says; or it never goes on, as when its
// process ends there. In the end nobody has an access that was not confirmed or was taken away, and
// the tenant has no valid result without a row.
//
// A fixed seed by default, one under which both wrong orders of the kind's operation fail (the row
// deleted first; the tenant asked before the invitation is read). The soak (scripts/soak-props.ts,
// which sets PROP_COVERAGE) and PROP_SEED take others. PROP_RUNS sets how many schedules.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { TenantEntry, TenantId, UserId } from "./control-plane.ts";
import { InvitationAccess } from "./invitation-access.ts";
import { createTestKindTables, endResult, testKind } from "./invitation-kind.fixture.ts";
import { Invitations, lockAccess } from "./invitations.ts";
import { initLocalAccounts } from "./local-accounts.ts";
import { type ControlDb, initControlPlane } from "./server-control-plane.ts";
import type { OpenTenant } from "./tenant-pool.ts";

const RUNS = Number(process.env["PROP_RUNS"]) > 0 ? Number(process.env["PROP_RUNS"]) : 300;
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] !== undefined
      ? undefined
      : 11;
const PATH = process.env["PROP_PATH"];

const T = 300_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-invitation-orders-"));
const id = (p: string, c: string) => `${p}_${c.repeat(26)}`;
const TENANT = id("tn", "1") as TenantId;
const [OWNER, ANN, BEN] = ["1", "2", "3"].map((c) => id("u", c)) as [UserId, UserId, UserId];

let db: TenantStore;
let store: TenantStore;
beforeAll(async () => {
  db = await testBackend().open({ kind: "pglite", dir: join(root, "c") }, { create: true });
  store = await testBackend().open({ kind: "pglite", dir: join(root, "t") }, { create: true });
  await initControlPlane(db);
  await initLocalAccounts(db);
  await createTestKindTables(db, store);
  for (const u of [OWNER, ANN, BEN]) {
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
afterAll(async () => {
  await db?.close();
  await store?.close();
  await rm(root, { recursive: true, force: true });
}, T);

const sql = async (text: string, values: readonly unknown[] = []) =>
  (await db.write((tx) => tx.query<Record<string, unknown>>(text, values as never))).rows;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const ACTS = ["confirm", "withdraw", "take", "list", "sweep", "clean", "age"] as const;
interface Actor {
  readonly act: (typeof ACTS)[number];
  readonly which: 0 | 1;
  readonly process: 0 | 1;
}
/** Where an invitation is when the others begin. */
const BEGUN = ["accepted", "half way", "given"] as const;
type Begun = (typeof BEGUN)[number];
interface Pick {
  readonly who: number;
  readonly how: "go" | "die" | "fail";
}

/** Who stands before a step; one goes on at a time, once all the others stand or are done. */
class Schedule {
  readonly #standing: { go: () => void; fail: (e: unknown) => void }[] = [];
  #moving = 0;
  #settled: (() => void) | undefined;

  readonly step = (canFail = false): Promise<void> =>
    new Promise<void>((go, no) => {
      this.#standing.push({ go, fail: canFail ? no : () => go() });
      this.#stopped();
    });
  #stopped(): void {
    if (--this.#moving === 0) this.#settled?.();
  }
  async run(actors: readonly (() => Promise<void>)[], picks: readonly Pick[]): Promise<void> {
    const still = () =>
      new Promise<void>((r) => {
        if (this.#moving === 0) r();
        else this.#settled = r;
      });
    for (const a of actors) {
      this.#moving++;
      void this.step()
        .then(a)
        .finally(() => this.#stopped());
    }
    for (let n = 0; ; n++) {
      await still();
      if (this.#standing.length === 0) return;
      const pick = picks[n] ?? { who: 0, how: "go" };
      const [one] = this.#standing.splice(pick.who % this.#standing.length, 1);
      // Its process ended: it never goes on.
      if (pick.how === "die") continue;
      this.#moving++;
      if (pick.how === "fail") one?.fail(new Error("the answer was lost"));
      else one?.go();
    }
  }
}

async function history(
  actors: readonly Actor[],
  samePerson: boolean,
  begun: readonly [Begun, Begun],
  picks: readonly Pick[],
) {
  await db.write((tx) => tx.exec("DELETE FROM invitations; DELETE FROM test_access"));
  await store.write((tx) => tx.exec("DELETE FROM test_result"));
  const s = new Schedule();
  let free = true;
  let stopping = false;
  const step = (canFail?: boolean) => (free ? Promise.resolve() : s.step(canFail));
  const stepping: ControlDb = {
    read: async (fn) => {
      await step();
      return db.read(fn);
    },
    write: async (fn) => {
      await step();
      return db.write(fn);
    },
  };
  const kind = testKind({
    before: async () => {
      if (stopping) throw new Error("stopped half way");
      await step(true);
    },
    after: () => step(true),
    reading: async () => {},
    version: 1,
    there: true,
    restores: 0,
  });
  const kinds = { artifact: kind };
  const entry: TenantEntry = {
    id: TENANT,
    owner: OWNER,
    ref: { kind: "postgres", cell: "c", database: "d" },
    state: "active",
  };
  const instance = () =>
    new InvitationAccess({
      db: stepping,
      // Step 1 is one transaction: nothing of it is seen half done.
      connect: async () => ({ write: (fn) => db.write(fn), close: async () => {} }),
      control: { tenant: async () => entry },
      pool: { use: async (tenant, fn) => fn({ tenant, store } as OpenTenant) },
      kinds,
      invitations: new Invitations(stepping, kinds),
    });
  const processes = [instance(), instance()] as const;
  const plain = new Invitations(db, kinds);
  const invited: { id: string; acceptance: string }[] = [];
  for (const user of [ANN, samePerson ? ANN : BEN]) {
    const { invitation, token } = await plain.send({
      tenant: TENANT,
      by: OWNER,
      kind: "artifact",
      given: { artifact: "ar_1" },
    });
    await plain.accept(token, user, "A name");
    const listed = await processes[0].list(TENANT, "artifact");
    const mine = listed.find((x) => x.invitation.id === invitation.id);
    invited.push({ id: invitation.id, acceptance: mine?.acceptance as string });
  }
  const resultOf = async (invitation: string) =>
    (await sql("SELECT result_id FROM invitations WHERE id = $1", [invitation]))[0]?.[
      "result_id"
    ] as string | null;
  const deleteRow = async (result: string) => {
    await step();
    await db.write(async (tx) => {
      const r = await tx.query<{ person: UserId }>(
        "SELECT person FROM test_access WHERE result = $1",
        [result],
      );
      if (r.rows[0] !== undefined) await lockAccess(tx, TENANT, r.rows[0].person);
      await tx.query("DELETE FROM test_access WHERE result = $1", [result]);
    });
  };

  const asked = new Set<string>();
  const given = new Set<string>();
  const taking = new Set<string>();
  const taken = new Set<string>();
  const act = (a: Actor) => async () => {
    const p = processes[a.process];
    const i = invited[a.which] as (typeof invited)[number];
    // A refusal is an answer; what holds in the end is looked at below.
    const answered = (x: Promise<unknown>) =>
      x.then(
        () => true,
        () => false,
      );
    if (a.act === "confirm") {
      asked.add(i.id);
      if (await answered(p.confirm({ tenant: TENANT, ...i }))) given.add(i.id);
    } else if (a.act === "withdraw") {
      taking.add(i.id);
      if (await answered(p.withdraw(TENANT, i.id))) taken.add(i.id);
    } else if (a.act === "take") {
      const resultId = await resultOf(i.id);
      if (resultId === null) return;
      taking.add(i.id);
      const end = async () => {
        await step();
        return endResult(store, resultId);
      };
      const remove = () => deleteRow(resultId);
      const done = p.takeAway({ tenant: TENANT, kind: "artifact", resultId, end, remove });
      if (await answered(done)) taken.add(i.id);
    } else if (a.act === "list") await answered(p.list(TENANT, "artifact"));
    else if (a.act === "sweep") await p.sweep(() => {});
    else if (a.act === "clean") {
      // The kind's clean-up: the row, its invitation, and only then the tenant.
      for (const r of await sql("SELECT result FROM test_access")) {
        const result = r["result"] as string;
        await step();
        const [of] = await sql("SELECT written_at FROM invitations WHERE result_id = $1", [result]);
        if (of !== undefined && of["written_at"] === null) continue;
        await step();
        const valid = await store.read((tx) =>
          tx.query("SELECT 1 FROM test_result WHERE id = $1 AND NOT ended", [result]),
        );
        if (valid.rows.length === 0) await deleteRow(result);
      }
    }
    // Past its time, but within the hour that a step 2 is given to end.
    else await sql("UPDATE invitations SET expires_at = $2 WHERE id = $1", [i.id, ago(50)]);
  };
  for (const which of [0, 1] as const) {
    if (begun[which] === "accepted") continue;
    // Refused when the first one gave the same person this access.
    stopping = begun[which] === "half way";
    await act({ act: "confirm", which, process: 0 })();
  }
  stopping = false;
  free = false;
  await s.run(actors.map(act), picks);
  free = true;

  const now = async () => {
    const valid = (
      await store.read((tx) =>
        tx.query<{ id: string }>("SELECT id FROM test_result WHERE NOT ended ORDER BY id"),
      )
    ).rows.map((r) => r.id);
    const rows = new Set((await sql("SELECT result FROM test_access")).map((r) => r["result"]));
    const have = valid.filter((r) => rows.has(r));
    const by: string[] = [];
    for (const i of invited) if (have.includes((await resultOf(i.id)) ?? "")) by.push(i.id);
    return { have: by, alone: valid.filter((r) => !rows.has(r)) };
  };
  const { have } = await now();
  expect(have.filter((i) => !asked.has(i))).toEqual([]);
  expect(have.filter((i) => taken.has(i))).toEqual([]);
  expect([...given].filter((i) => !taking.has(i) && !have.includes(i))).toEqual([]);
  if (samePerson) expect(have.length).toBeLessThan(2);

  // Every one past its time by more than the hour: the scan deals with what is left.
  await sql("UPDATE invitations SET expires_at = $1", [ago(120)]);
  const scan = instance();
  for (let n = 0; n < 2; n++) {
    await scan.sweep((e) => {
      throw e;
    });
  }
  expect(await now()).toEqual({ have, alone: [] });
  const left = await sql(
    `SELECT id FROM invitations WHERE end_result OR account_name IS NOT NULL
       OR (status = 'used' AND written_at IS NULL)`,
  );
  expect(left).toEqual([]);
  return { have: have.length, taken: taken.size, given: given.size };
}

it(
  "in any order, stopped anywhere: no access unconfirmed or taken away, no valid result without a row",
  async () => {
    const seen = { have: 0, taken: 0, given: 0 };
    const actor = fc.record({
      act: fc.oneof(
        { weight: 3, arbitrary: fc.constant("confirm" as const) },
        { weight: 2, arbitrary: fc.constant("take" as const) },
        { weight: 3, arbitrary: fc.constantFrom(...ACTS) },
      ),
      which: fc.constantFrom(0 as const, 1 as const),
      process: fc.constantFrom(0 as const, 1 as const),
    });
    const pick = fc.record({
      who: fc.nat(11),
      how: fc.oneof(
        { weight: 8, arbitrary: fc.constant("go" as const) },
        { weight: 1, arbitrary: fc.constant("die" as const) },
        { weight: 1, arbitrary: fc.constant("fail" as const) },
      ),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.array(actor, { minLength: 2, maxLength: 7 }),
        fc.boolean(),
        fc.tuple(fc.constantFrom(...BEGUN), fc.constantFrom(...BEGUN)),
        fc.array(pick, { minLength: 10, maxLength: 60 }),
        async (actors, samePerson, begun, picks) => {
          const r = await history(actors, samePerson, begun, picks);
          for (const k of ["have", "taken", "given"] as const) seen[k] += r[k];
        },
      ),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(PATH !== undefined ? { path: PATH } : {}),
      },
    );
    // The schedules do get that far; the cases that matter are fixed ones, in the other file.
    if (PATH === undefined)
      for (const n of Object.values(seen)) expect(n).toBeGreaterThan(RUNS / 10);
  },
  T,
);
