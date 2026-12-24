// An Artifact whose slot is frozen by a whole slot's deletion, or removed, while a call is under way
// (12-artifacts/04-lifecycle §2, §3; 04-contract §18 «Health check», «Visibility»):
// - a health check that read the slot live, then ran its queries on a slot gone, stores
//   `source_removed`, as the freezing or removal wrote, not `broken`;
// - a connection sending again a request it made before the slot went is answered `not_found`
//   (`artifact`), as every read of it is, not given the Artifact back.
// The freezing or removal is done between the call's reads, through the service as the user calls
// it. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  issueConnection,
  readBufferOf,
  type StorageBackend,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
import type { ServedTenant } from "../callers.ts";
import { ContractError } from "../contract-error.ts";
import { CursorKeys } from "../cursor.ts";
import { controlDir } from "../local-control-plane.ts";
import { type HomeLock, initLocalHome } from "../local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "../local-tenant.ts";
import { runOperation } from "../operations.ts";
import { slotDeletedArtifacts } from "./affected.ts";
import { CheckIntervals } from "./interval.ts";
import {
  type ArtifactCall,
  artifactEvaluate,
  artifactGet,
  artifactHealth,
  artifactList,
} from "./reads.ts";
import { artifactCreate, artifactDelete, artifactRestore, artifactUpdate } from "./writes.ts";

/** A result read loosely, as a caller of the contract does. */
type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-14T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-frozen-races-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let t: LocalTenant;
let keys: CursorKeys;
let register: FileArtifactRegister;
let laptop: `ci_${string}`;

const served = (store = t.store): ServedTenant => ({
  tenant: t.tenant,
  store,
  anchor: t.anchor,
  connections: {} as never,
  artifacts: { mode: "local", role: DEFAULT_APP_ROLE, intervals: new CheckIntervals(), register },
});

let tasks = 0;
/** A call as the user session, or as `laptop` (every slot), with a task of its own or `task`. */
const call = (
  params: Record<string, unknown>,
  o: {
    as?: "user" | "connection";
    task?: string;
    store?: LocalTenant["store"];
    /** A connection's range: every slot unless given. */
    slots?: string[];
  } = {},
): ArtifactCall => {
  const task = o.task ?? `task-${++tasks}`;
  return {
    tenant: served(o.store),
    ctx:
      o.as === "connection"
        ? createOpsContext({
            tenant: t.tenant,
            actor: laptop,
            trigger: null,
            task,
            visibility:
              o.slots === undefined
                ? { kind: "all" }
                : { kind: "scoped", slots: o.slots.map((slot) => ({ slot })) },
            idempotency_window: 600_000,
            idempotency_key_window: 86_400_000,
            now: NOW,
            confirmation: null,
          } as never)
        : { ...localUserContext(t, { now: NOW }), task },
    principal: o.as ?? "user",
    cursors: keys,
    params,
  };
};

/** An operation as the user session calls it, a whole slot's deletion let through. */
const op = (operation: string, params: Record<string, unknown>): Promise<Loose> =>
  runOperation({
    tenant: served(),
    cursors: keys,
    operation: operation as never,
    call: {
      ctx: { ...localUserContext(t, { now: NOW }), task: `task-${++tasks}` },
      params,
      scopes: ["saveslot.delete"],
    },
    warn: () => {},
  });

/** How a slot goes: its whole deletion confirmed (frozen), or removed (an empty slot only). */
const GOES = {
  frozen: async (slot: string) => {
    const preview = await op("deletion_preview", { kind: "slot", slot_id: slot });
    await op("delete", { confirm: preview.confirm });
  },
  removed: async (slot: string) => {
    await op("slots.remove", { slot_id: slot });
  },
} as const;

/** A slot of one table, with one row or none; its ID. */
async function slotWith(name: string, rows: number): Promise<string> {
  const ctx = () => localUserContext(t, { now: NOW });
  const made = (await schemaDraft(t.store, ctx(), {
    document: {
      slot: name,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "spend",
          kind: "base",
          description: "one row per purchase",
          time: { type: "none" },
          fields: [
            { name: "item", type: "text", required: true, description: "what" },
            { name: "amount", type: "decimal", scale: 2, description: "how much" },
          ],
        },
      ],
    },
  } as never)) as unknown as { slot_id: string };
  for (let i = 0; i < rows; i++) {
    await write(t.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "groceries" }],
      ops: [
        { table: `${name}.spend`, intent: "insert", set: { item: "groceries", amount: "40.00" } },
      ],
    } as never);
  }
  return made.slot_id;
}

/** A Spec over `spend` of slot `name`. */
const spend = (name: string) => ({
  slot: name,
  spec: {
    spec_version: 1,
    title: `Spending in ${name}`,
    queries: { total: { sql: "SELECT count(*) AS n FROM spend" } },
    blocks: [
      { id: "kpis", type: "stats", query: "total", items: [{ label: "Rows", column: "n" }] },
    ],
  },
});

/** The health stored for `id`, as application-layer storage holds it. */
const storedHealth = (id: string) =>
  t.store.read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
      const r = await a.query<{ health: string }>(
        `SELECT health FROM ${APP_SCHEMA}.artifacts WHERE id = $1`,
        [id],
      );
      return r.rows[0]?.health;
    }),
  );

/** The store, with `then` run before its read number `at`, once: between a call's reads. */
function between(at: number, then: () => Promise<void>): LocalTenant["store"] {
  let n = 0;
  return new Proxy(t.store, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (prop === "read")
        return async (f: never) => {
          if (++n === at) await then();
          return (v as (f: never) => unknown).call(target, f);
        };
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** The store, with `then` run before its first write, once: after a save's trial run, before it is saved. */
function beforeWrite(then: () => Promise<void>, at = 1): LocalTenant["store"] {
  let done = false;
  let n = 0;
  return new Proxy(t.store, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (prop === "write")
        return async (f: never) => {
          if (!done && ++n === at) {
            done = true;
            await then();
          }
          return (v as (f: never) => unknown).call(target, f);
        };
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** The Artifacts and revisions stored, by ID: what a refused save must leave as it was. */
const stored = () =>
  t.store.read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
      const r = await a.query<{ id: string; rev: number }>(
        `SELECT artifact_id AS id, rev FROM ${APP_SCHEMA}.artifact_revisions ORDER BY artifact_id, rev`,
      );
      return r.rows.map((x) => `${x.id}@${x.rev}`);
    }),
  );

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ContractError) return { code: e.code, ...e.detail };
    throw e;
  }
  return undefined;
};

/** Sets the health stored for `id`: the freezing's marking undone, or as it lands. */
const setStoredHealth = (id: string, health: string) =>
  t.store.write((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
      a.query(`UPDATE ${APP_SCHEMA}.artifacts SET health = $2 WHERE id = $1`, [id, health]),
    ),
  );

/** The store, its write number `at` failing (as a health write can), once; `then` run before it. */
function failingWrite(then: () => Promise<void>, at = 1): LocalTenant["store"] {
  let n = 0;
  return new Proxy(t.store, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (prop === "write")
        return async (f: never) => {
          if (++n === at) {
            await then();
            throw Object.assign(new Error("injected"), { code: "57P01" });
          }
          return (v as (f: never) => unknown).call(target, f);
        };
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** A call's whole answer, or its refusal: what the same call a moment later is compared with. */
const answer = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ContractError) return { code: e.code, ...e.detail };
    throw e;
  }
};

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  register = new FileArtifactRegister(artifactRegisterFile(controlDir(home)));
  laptop = (
    await issueConnection(t.store, localUserContext(t, { now: NOW }), {
      name: "laptop",
      via: "token",
    })
  ).id;
}, T);

afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("a health check across its slot going (04-lifecycle §2, §3)", () => {
  // A deletion freezes a slot with data; removal takes an empty one.
  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `${how} between its reads: source_removed stored, not broken`,
      async () => {
        const name = `health_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        const id = made.artifact.id as string;
        expect(await storedHealth(id)).toBe("ok");
        // Its first read sees the slot live (`seen`); the slot goes before the next, its queries.
        const answered = (await artifactHealth(
          call({ artifact: id }, { store: between(2, () => GOES[how](slot)) }),
        )) as Loose;
        // Answered by what the transaction that wrote the health found, as a call a moment later
        // would be: the slot gone; what queries on a slot gone concluded is neither stored nor said.
        expect(answered).toEqual({ health: "source_removed" });
        expect(await storedHealth(id)).toBe("source_removed");
      },
      T,
    );
  }
});

describe("a connection's request sent again once its slot is gone (04-contract §18 «Visibility»)", () => {
  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `${how}: not_found (artifact), the Artifact not handed back; before, replayed`,
      async () => {
        const name = `replay_${how}`;
        const slot = await slotWith(name, rows);
        const request = { ...spend(name), idempotency_key: `make-${how}` };
        const made = (await artifactCreate(call(request, { as: "connection" }))) as Loose;
        expect(made.replayed).toBeUndefined();
        // Sent again while the slot is there: the first receipt.
        expect(await artifactCreate(call(request, { as: "connection" }))).toMatchObject({
          replayed: true,
          artifact: { id: made.artifact.id },
        });
        await GOES[how](slot);
        const again = await refusal(artifactCreate(call(request, { as: "connection" })));
        // The very refusal a read of it gets.
        const read = await refusal(
          artifactGet(call({ artifact: made.artifact.id }, { as: "connection" })),
        );
        expect(read).toMatchObject({ code: "not_found", reason: "artifact" });
        expect(again).toEqual(read);
        expect(JSON.stringify(again)).not.toContain(made.artifact.id);
      },
      T,
    );
  }
});

describe("the same request sent again, by others or on a slot still there", () => {
  it(
    "the user session: replayed, its slot frozen or not (the user sees it always)",
    async () => {
      const name = "replay_user";
      const slot = await slotWith(name, 1);
      const request = { ...spend(name), idempotency_key: "make-user" };
      const made = (await artifactCreate(call(request))) as Loose;
      await GOES.frozen(slot);
      expect(await artifactCreate(call(request))).toMatchObject({
        replayed: true,
        artifact: { id: made.artifact.id },
      });
    },
    T,
  );

  it(
    "a connection whose range no longer holds the slot, still there: not_found (artifact), as its reads",
    async () => {
      const name = "replay_range";
      const slot = await slotWith(name, 1);
      const request = { ...spend(name), idempotency_key: "make-range" };
      const made = (await artifactCreate(call(request, { as: "connection" }))) as Loose;
      const narrow = { as: "connection" as const, slots: [`sl_${"0".repeat(16)}`] };
      const again = await refusal(artifactCreate(call(request, narrow)));
      const read = await refusal(artifactGet(call({ artifact: made.artifact.id }, narrow)));
      expect(read).toMatchObject({ code: "not_found", reason: "artifact" });
      expect(again).toEqual(read);
      expect(slot).toMatch(/^sl_/);
    },
    T,
  );
});

describe("a save across its slot going: nothing saved (04-lifecycle §2, §3)", () => {
  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `${how} between a create's trial run and its save: not_found (slot), no Artifact and no revision added`,
      async () => {
        const name = `save_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        const before = await stored();
        // Create: its trial run reads the slot live; the slot goes before the save's transaction.
        const created = await refusal(
          artifactCreate(
            call(
              { ...spend(name), spec: { ...spend(name).spec, title: "Another" } },
              { store: beforeWrite(() => GOES[how](slot)) },
            ),
          ),
        );
        expect(created).toMatchObject({ code: "not_found", reason: "slot" });
        expect(await stored()).toEqual(before);
        expect(await storedHealth(made.artifact.id)).toBe("source_removed");
      },
      T,
    );

    it(
      `${how} between an update's trial run and its save: not_found (artifact), no revision added`,
      async () => {
        const name = `update_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        const before = await stored();
        const updated = await refusal(
          artifactUpdate(
            call(
              {
                artifact: made.artifact.id,
                base_rev: made.artifact.rev_token,
                spec: { ...spend(name).spec, title: "Renamed" },
              },
              { store: beforeWrite(() => GOES[how](slot)) },
            ),
          ),
        );
        expect(updated).toMatchObject({ code: "not_found", reason: "artifact" });
        expect(await stored()).toEqual(before);
      },
      T,
    );
  }
});

describe("where the health's slot check is made: in the transaction that writes it", () => {
  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `${how} just before the health is written, its queries run on a live slot: source_removed stored and answered`,
      async () => {
        const name = `health_late_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        // The queries ran while the slot was there (ok); it goes as the health is about to be
        // written: only a check inside that transaction sees it.
        const answered = (await artifactHealth(
          call({ artifact: made.artifact.id }, { store: beforeWrite(() => GOES[how](slot)) }),
        )) as Loose;
        expect(answered).toEqual({ health: "source_removed" });
        expect(await storedHealth(made.artifact.id)).toBe("source_removed");
      },
      T,
    );
  }

  it(
    "a connection's health check across the freezing: not_found (artifact), as a read a moment later",
    async () => {
      const name = "health_connection";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name), { as: "connection" }))) as Loose;
      const answered = await refusal(
        artifactHealth(
          call(
            { artifact: made.artifact.id },
            { as: "connection", store: between(2, () => GOES.frozen(slot)) },
          ),
        ),
      );
      const read = await refusal(
        artifactGet(call({ artifact: made.artifact.id }, { as: "connection" })),
      );
      expect(answered).toEqual(read);
      expect(await storedHealth(made.artifact.id)).toBe("source_removed");
    },
    T,
  );
});

describe("a restore across its slot going: nothing saved", () => {
  it(
    "frozen between a restore's trial run and its save: not_found (artifact), no revision added",
    async () => {
      const name = "restore_frozen";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const second = (await artifactUpdate(
        call({
          artifact: made.artifact.id,
          base_rev: made.artifact.rev_token,
          spec: { ...spend(name).spec, title: "Second" },
        }),
      )) as Loose;
      const before = await stored();
      const restored = await refusal(
        artifactRestore(
          call(
            { artifact: made.artifact.id, base_rev: second.artifact.rev_token, to_rev: 1 },
            { store: beforeWrite(() => GOES.frozen(slot)) },
          ),
        ),
      );
      expect(restored).toMatchObject({ code: "not_found", reason: "artifact" });
      expect(await stored()).toEqual(before);
    },
    T,
  );
});

describe("a connection's update, restore and delete sent again once the slot is frozen", () => {
  it(
    "each: not_found (artifact), the refusal a read gets; replayed before",
    async () => {
      const name = "replay_each";
      const slot = await slotWith(name, 1);
      const as = { as: "connection" as const };
      const made = (await artifactCreate(call(spend(name), as))) as Loose;
      const update = {
        artifact: made.artifact.id,
        base_rev: made.artifact.rev_token,
        spec: { ...spend(name).spec, title: "Second" },
        idempotency_key: "update-each",
      };
      const updated = (await artifactUpdate(call(update, as))) as Loose;
      const restore = {
        artifact: made.artifact.id,
        base_rev: updated.artifact.rev_token,
        to_rev: 1,
        idempotency_key: "restore-each",
      };
      const restored = (await artifactRestore(call(restore, as))) as Loose;
      // Another Artifact on the slot, deleted by the connection.
      const other = (await artifactCreate(
        call({ ...spend(name), spec: { ...spend(name).spec, title: "Other" } }, as),
      )) as Loose;
      const del = {
        artifact: other.artifact.id,
        base_rev: other.artifact.rev_token,
        idempotency_key: "delete-each",
      };
      await artifactDelete(call(del, as));
      for (const [f, p] of [
        [artifactUpdate, update],
        [artifactRestore, restore],
      ] as const)
        expect(await f(call(p, as))).toMatchObject({ replayed: true });
      await GOES.frozen(slot);
      const read = await refusal(artifactGet(call({ artifact: made.artifact.id }, as)));
      expect(read).toMatchObject({ code: "not_found", reason: "artifact" });
      expect(await refusal(artifactUpdate(call(update, as)))).toEqual(read);
      expect(await refusal(artifactRestore(call(restore, as)))).toEqual(read);
      // A deleted Artifact's replay gives its ref (04-contract §18), the slot gone or not.
      expect(await artifactDelete(call(del, as))).toMatchObject({
        artifact: { id: other.artifact.id },
        replayed: true,
      });
      expect(restored.rev).toBe(3);
    },
    T,
  );
});

describe("a request sent twice at once, its slot frozen between them: one answer (04-contract §14)", () => {
  for (const as of ["user", "connection"] as const) {
    it(
      `${as}: the later one answers as the request sent again does`,
      async () => {
        const name = `twice_${as}`;
        const slot = await slotWith(name, 1);
        const request = { ...spend(name), idempotency_key: `twice-${as}` };
        let first: Loose;
        // The later call has looked for its key and found none; before it saves, the earlier one
        // completes and the slot is frozen.
        const later = await refusal(
          artifactCreate(
            call(request, {
              as,
              store: beforeWrite(async () => {
                first = await artifactCreate(call(request, { as }));
                await GOES.frozen(slot);
              }),
            }),
          ),
        ).catch((e: unknown) => e);
        const again = await refusal(artifactCreate(call(request, { as })));
        if (as === "user") {
          // Replayed, as the request sent again is.
          expect(later).toBeUndefined();
          expect(again).toBeUndefined();
          expect((first as Loose).artifact.id).toMatch(/^ar_/);
        } else {
          expect(again).toMatchObject({ code: "not_found", reason: "artifact" });
          expect(later).toEqual(again);
        }
      },
      T,
    );
  }
});

describe("a delete across its slot going", () => {
  it(
    "a connection's: not_found (artifact), the Artifact kept; the user session's: deleted",
    async () => {
      const name = "delete_frozen";
      const slot = await slotWith(name, 1);
      const mine = (await artifactCreate(call(spend(name), { as: "connection" }))) as Loose;
      const theirs = (await artifactCreate(
        call({ ...spend(name), spec: { ...spend(name).spec, title: "User's" } }),
      )) as Loose;
      const before = await stored();
      const refused = await refusal(
        artifactDelete(
          call(
            { artifact: mine.artifact.id, base_rev: mine.artifact.rev_token },
            { as: "connection", store: beforeWrite(() => GOES.frozen(slot)) },
          ),
        ),
      );
      expect(refused).toMatchObject({ code: "not_found", reason: "artifact" });
      expect(await stored()).toEqual(before);
      // The user session deletes an Artifact of a frozen slot all the same.
      expect(
        await artifactDelete(
          call({ artifact: theirs.artifact.id, base_rev: theirs.artifact.rev_token }),
        ),
      ).toMatchObject({ artifact: { id: theirs.artifact.id } });
    },
    T,
  );
});

describe("an update, a restore or a delete sent twice at once, its slot frozen between them: one answer", () => {
  /**
   * `send` twice with one key: the later call has looked for its key and found none; before it
   * saves, the earlier one completes and the slot is frozen. The later call's answer, and a resend's.
   */
  async function twice(
    as: "user" | "connection",
    slot: string,
    send: (o: { as: "user" | "connection"; store?: LocalTenant["store"] }) => Promise<unknown>,
  ) {
    const later = await refusal(
      send({
        as,
        store: beforeWrite(async () => {
          await send({ as });
          await GOES.frozen(slot);
        }),
      }),
    );
    const again = await refusal(send({ as }));
    return { later, again };
  }

  /** A slot and an Artifact on it with two revisions, made by `as`. */
  async function setUp(name: string, as: "user" | "connection") {
    const slot = await slotWith(name, 1);
    const made = (await artifactCreate(call(spend(name), { as }))) as Loose;
    const second = (await artifactUpdate(
      call(
        {
          artifact: made.artifact.id,
          base_rev: made.artifact.rev_token,
          spec: { ...spend(name).spec, title: "Second" },
        },
        { as },
      ),
    )) as Loose;
    return { slot, id: made.artifact.id as string, token: second.artifact.rev_token as string };
  }

  for (const as of ["user", "connection"] as const) {
    it(
      `an update, ${as}: the later one answers as the request sent again does`,
      async () => {
        const a = await setUp(`twice_update_${as}`, as);
        const p = {
          artifact: a.id,
          base_rev: a.token,
          spec: { ...spend(`twice_update_${as}`).spec, title: "Third" },
          idempotency_key: `twice-update-${as}`,
        };
        const { later, again } = await twice(as, a.slot, (o) => artifactUpdate(call(p, o)));
        if (as === "user") {
          expect([later, again]).toEqual([undefined, undefined]);
        } else {
          expect(again).toMatchObject({ code: "not_found", reason: "artifact" });
          expect(later).toEqual(again);
        }
      },
      T,
    );

    it(
      `a restore, ${as}: the later one answers as the request sent again does`,
      async () => {
        const a = await setUp(`twice_restore_${as}`, as);
        const p = {
          artifact: a.id,
          base_rev: a.token,
          to_rev: 1,
          idempotency_key: `twice-restore-${as}`,
        };
        const { later, again } = await twice(as, a.slot, (o) => artifactRestore(call(p, o)));
        if (as === "user") {
          expect([later, again]).toEqual([undefined, undefined]);
        } else {
          expect(again).toMatchObject({ code: "not_found", reason: "artifact" });
          expect(later).toEqual(again);
        }
      },
      T,
    );
  }

  it(
    "a connection's delete: the later one answers as the request sent again does (the deleted Artifact's ref)",
    async () => {
      const a = await setUp("twice_delete", "connection");
      const p = { artifact: a.id, base_rev: a.token, idempotency_key: "twice-delete" };
      let answers: unknown[] = [];
      const { later, again } = await twice("connection", a.slot, async (o) => {
        const r = await artifactDelete(call(p, o));
        answers = [...answers, r];
        return r;
      });
      expect([later, again]).toEqual([undefined, undefined]);
      // The earlier one deleted it; the later one and the resend are its replay, alike.
      expect(answers).toHaveLength(3);
      expect(answers[1]).toEqual(answers[2]);
      expect(answers[1]).toMatchObject({ artifact: { id: a.id }, replayed: true });
    },
    T,
  );
});

describe("an evaluation across the slot going: answered by the check made where its health is written", () => {
  // The queries run on a live slot; the slot goes just before the health is written. The call's
  // own answer is that check's: each query's source gone to the user session, the read's refusal
  // to a connection.
  const ENTRY = {
    "artifact.evaluate": (p: Record<string, unknown>, o: Parameters<typeof call>[1]) =>
      artifactEvaluate(call(p, o)),
    "artifact.get with evaluate": (p: Record<string, unknown>, o: Parameters<typeof call>[1]) =>
      artifactGet(call({ ...p, evaluate: true }, o)),
  } as const;
  for (const [entry, run] of Object.entries(ENTRY))
    for (const as of ["user", "connection"] as const) {
      it(
        `${entry}, ${as}`,
        async () => {
          const name = `eval_${entry.length}_${as}`;
          const slot = await slotWith(name, 1);
          const made = (await artifactCreate(call(spend(name), { as }))) as Loose;
          const id = made.artifact.id as string;
          const o = { as, store: beforeWrite(() => GOES.frozen(slot)) };
          if (as === "user") {
            const r = (await run({ artifact: id }, o)) as Loose;
            const evaluation = entry === "artifact.evaluate" ? r : r.evaluation;
            expect(Object.values(evaluation.queries).map((q) => (q as Loose).status)).toEqual([
              "source_removed",
            ]);
          } else {
            const refused = await refusal(run({ artifact: id }, o));
            const read = await refusal(artifactGet(call({ artifact: id }, { as })));
            expect(read).toMatchObject({ code: "not_found", reason: "artifact" });
            expect(refused).toEqual(read);
          }
          expect(await storedHealth(id)).toBe("source_removed");
        },
        T,
      );
    }
});

describe("a get with evaluation, or an evaluation that writes no health, across the slot's freezing", () => {
  /** A Spec with a parameter, so that an evaluation with other than the defaults writes no health. */
  const withParam = (name: string) => ({
    slot: name,
    spec: {
      spec_version: 1,
      title: `Spending in ${name}`,
      params: {
        what: {
          kind: "choice",
          label: "What",
          value_type: "text",
          options: [
            { value: "groceries", label: "Groceries" },
            { value: "other", label: "Other" },
          ],
          default: "groceries",
        },
      },
      queries: {
        total: {
          sql: "SELECT count(*) AS n FROM spend WHERE item = $1",
          args: [{ param: "what" }],
        },
      },
      blocks: [
        { id: "kpis", type: "stats", query: "total", items: [{ label: "Rows", column: "n" }] },
      ],
    },
  });
  const statuses = (evaluation: Loose) =>
    Object.values(evaluation.queries).map((q) => (q as Loose).status);

  for (const [how, rows] of [
    ["frozen", 1],
    ["removed", 0],
  ] as const) {
    it(
      `a user session's get with evaluate and check, ${how} before the queries: the whole answer as the same call a moment later`,
      async () => {
        const name = `get_summary_${how}`;
        const slot = await slotWith(name, rows);
        const made = (await artifactCreate(call(spend(name)))) as Loose;
        const p = { artifact: made.artifact.id, evaluate: true, check: true };
        const r = (await artifactGet(
          call(p, { store: between(2, () => GOES[how](slot)) }),
        )) as Loose;
        expect(statuses(r.evaluation)).toEqual(["source_removed"]);
        expect(r.health).toBe("source_removed");
        expect(r.artifact).not.toHaveProperty("slot_name");
        expect(r.artifact.health).toBe("source_removed");
        expect(r).toEqual(await answer(artifactGet(call(p))));
      },
      T,
    );
  }

  it(
    "a user session's get with check only, frozen before its queries: the whole answer as the same call a moment later",
    async () => {
      const name = "get_check_only";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const p = { artifact: made.artifact.id, check: true };
      const r = (await artifactGet(
        call(p, { store: between(2, () => GOES.frozen(slot)) }),
      )) as Loose;
      expect(r.health).toBe("source_removed");
      expect(r).not.toHaveProperty("problems");
      expect(r.artifact).not.toHaveProperty("slot_name");
      expect(r.artifact.health).toBe("source_removed");
      expect(r).toEqual(await answer(artifactGet(call(p))));
    },
    T,
  );

  it(
    "a user session's get with evaluate and check, frozen between the evaluation and the check: the whole answer as the same call a moment later",
    async () => {
      const name = "get_between";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const p = { artifact: made.artifact.id, evaluate: true, check: true };
      // The evaluation wrote its health (the first write); the slot goes before the check writes its.
      const r = (await artifactGet(
        call(p, { store: beforeWrite(() => GOES.frozen(slot), 2) }),
      )) as Loose;
      expect(r.health).toBe("source_removed");
      expect(statuses(r.evaluation)).toEqual(["source_removed"]);
      expect(r.artifact).not.toHaveProperty("slot_name");
      expect(r).toEqual(await answer(artifactGet(call(p))));
    },
    T,
  );

  for (const as of ["user", "connection"] as const) {
    it(
      `an evaluation that writes no health, ${as}: other than the default parameters`,
      async () => {
        const name = `nohealth_${as}`;
        const slot = await slotWith(name, 1);
        const made = (await artifactCreate(call(withParam(name), { as }))) as Loose;
        const id = made.artifact.id as string;
        const p = { artifact: id, params: { what: "other" } };
        const evaluated = await answer(
          artifactEvaluate(call(p, { as, store: between(2, () => GOES.frozen(slot)) })),
        );
        if (as === "user") expect(statuses(evaluated)).toEqual(["source_removed"]);
        else expect(evaluated).toMatchObject({ code: "not_found", reason: "artifact" });
        expect(evaluated).toEqual(await answer(artifactEvaluate(call(p, { as }))));
      },
      T,
    );

    it(
      `a get with evaluate of an older revision across the freezing, ${as}`,
      async () => {
        const name = `oldrev_${as}`;
        const slot = await slotWith(name, 1);
        const made = (await artifactCreate(call(spend(name), { as }))) as Loose;
        const id = made.artifact.id as string;
        await artifactUpdate(
          call(
            {
              artifact: id,
              base_rev: made.artifact.rev_token,
              spec: { ...spend(name).spec, title: "Second" },
            },
            { as },
          ),
        );
        const p = { artifact: id, rev: 1, evaluate: true };
        const r = await answer(
          artifactGet(call(p, { as, store: between(2, () => GOES.frozen(slot)) })),
        );
        if (as === "user") {
          expect(statuses((r as Loose).evaluation)).toEqual(["source_removed"]);
          expect((r as Loose).artifact).not.toHaveProperty("slot_name");
        } else expect(r).toMatchObject({ code: "not_found", reason: "artifact" });
        expect(r).toEqual(await answer(artifactGet(call(p, { as }))));
      },
      T,
    );
  }

  it(
    "a health write failing after the slot froze: the answer as for the slot gone, not what queries on it concluded",
    async () => {
      const name = "write_fails";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const p = { artifact: made.artifact.id, evaluate: true };
      // Frozen before the queries; the health write after them fails.
      let froze = false;
      const store = failingWrite(async () => {
        if (!froze) {
          froze = true;
          await GOES.frozen(slot);
        }
      });
      const r = (await artifactGet(call(p, { store }))) as Loose;
      expect(statuses(r.evaluation)).toEqual(["source_removed"]);
      expect(r.artifact.health).toBe("source_removed");
      expect(r).toEqual(await answer(artifactGet(call(p))));
    },
    T,
  );
});

describe("a slot frozen before the call, the freezing's marking of the stored health not landed (04-lifecycle §2)", () => {
  it(
    "get with and without evaluation or check, with other parameters or an older revision, and list: the summary's health source_removed, the whole answer as once the marking landed",
    async () => {
      const name = "not_marked";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const id = made.artifact.id as string;
      await artifactUpdate(
        call({ artifact: id, base_rev: made.artifact.rev_token, spec: spend(name).spec }),
      );
      await GOES.frozen(slot);
      const calls: [string, () => Promise<unknown>][] = [
        ["get", () => artifactGet(call({ artifact: id }))],
        ["get check", () => artifactGet(call({ artifact: id, check: true }))],
        ["get evaluate", () => artifactGet(call({ artifact: id, evaluate: true }))],
        ["get evaluate rev", () => artifactGet(call({ artifact: id, rev: 1, evaluate: true }))],
        [
          "get evaluate check",
          () => artifactGet(call({ artifact: id, evaluate: true, check: true })),
        ],
        ["list", () => artifactList(call({ slot }))],
      ];
      const unmarked: unknown[] = [];
      for (const [, f] of calls) {
        // The marking undone before each call: a call at the defaults writes the health itself.
        await setStoredHealth(id, "ok");
        unmarked.push(await answer(f()));
      }
      await setStoredHealth(id, "source_removed");
      const marked: unknown[] = [];
      for (const [, f] of calls) marked.push(await answer(f()));
      for (const [i, [what]] of calls.entries()) {
        const u = unmarked[i] as Loose;
        const summary = what === "list" ? u.artifacts[0] : u.artifact;
        expect([what, summary.health]).toEqual([what, "source_removed"]);
        expect([what, u]).toEqual([what, marked[i]]);
      }
    },
    T,
  );
});

describe("a check with an incomplete conclusion across the slot's freezing: no health written, the slot read again", () => {
  /** A clock that jumps past every budget after its first reading: the check's conclusion incomplete. */
  const jumping = () => {
    let n = 0;
    return () => (n++ === 0 ? 0 : 1e9);
  };
  for (const as of ["user", "connection"] as const)
    for (const [what, f, params] of [
      ["artifact.health", artifactHealth, {}],
      ["get with check", artifactGet, { check: true }],
      ["get with evaluate and check", artifactGet, { evaluate: true, check: true }],
    ] as const)
      it(
        `${what}, ${as}, frozen before its queries: the whole answer as the same call a moment later`,
        async () => {
          const name = `incomplete_${as}_${what.replace(/\W+/g, "_")}`;
          const slot = await slotWith(name, 1);
          const made = (await artifactCreate(call(spend(name), { as }))) as Loose;
          const p = { artifact: made.artifact.id, ...params };
          const r = await answer(
            f({
              ...call(p, { as, store: between(2, () => GOES.frozen(slot)) }),
              clock: jumping(),
            }),
          );
          if (as === "connection")
            expect(r).toMatchObject({ code: "not_found", reason: "artifact" });
          else expect((r as Loose).health).toBe("source_removed");
          expect(r).toEqual(await answer(f({ ...call(p, { as }), clock: jumping() })));
        },
        T,
      );
});

describe("a slot frozen and its deletion cancelled while the call is under way: nothing worked out on the frozen slot is stored or answered (04-lifecycle §2)", () => {
  /** Confirms the slot's whole deletion; its ID, for the cancellation. */
  const freeze = async (slot: string): Promise<string> => {
    const preview = await op("deletion_preview", { kind: "slot", slot_id: slot });
    return (await op("delete", { confirm: preview.confirm })).deletion.id as string;
  };
  const cancel = (deletion: string) => op("slots.cancel_deletion", { deletion });

  /**
   * The store, the slot frozen before the call's read number `at` and the deletion cancelled before
   * the call's `end`: its first write (the health's), or its read number `end`. Each once; `done`
   * says both happened.
   */
  const across = (slot: string, at: number, end: "write" | number, failWrite = false) => {
    let reads = 0;
    let deletion: string | undefined;
    let cancelled = false;
    const thaw = async () => {
      if (deletion === undefined || cancelled) return false;
      cancelled = true;
      await cancel(deletion);
      return true;
    };
    const store = new Proxy(t.store, {
      get(target, prop) {
        const v = Reflect.get(target, prop, target);
        if (prop === "read")
          return async (f: never) => {
            const n = ++reads;
            if (n === at) deletion = await freeze(slot);
            if (n === end) await thaw();
            return (v as (f: never) => unknown).call(target, f);
          };
        if (prop === "write")
          return async (f: never) => {
            if (end === "write" && (await thaw()) && failWrite)
              throw Object.assign(new Error("injected"), { code: "57P01" });
            return (v as (f: never) => unknown).call(target, f);
          };
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as LocalTenant["store"];
    return { store, done: () => cancelled };
  };

  /**
   * The answer of `f` called first after the cancellation: the health stored is still what the
   * freezing wrote, which a get's summary, read before its evaluation, gives.
   */
  const afterCancelling = async (id: string, f: () => Promise<unknown>) => {
    await setStoredHealth(id, "source_removed");
    return answer(f());
  };

  const CALLS = [
    ["artifact.health", artifactHealth, {}],
    ["artifact.evaluate", artifactEvaluate, {}],
    ["artifact.evaluate with if_none_match", artifactEvaluate, { if_none_match: "none" }],
    ["get with evaluate", artifactGet, { evaluate: true }],
    ["get with check", artifactGet, { check: true }],
    ["get with evaluate and check", artifactGet, { evaluate: true, check: true }],
  ] as const;

  for (const as of ["user", "connection"] as const)
    for (const [what, f, params] of CALLS)
      it(
        `${what}, ${as}: frozen before its queries, cancelled before the health is written`,
        async () => {
          const name = `thaw_${as}_${what.replace(/\W+/g, "_")}`;
          const slot = await slotWith(name, 1);
          const made = (await artifactCreate(call(spend(name), { as }))) as Loose;
          const id = made.artifact.id as string;
          const p = { artifact: id, ...params };
          const x = across(slot, 2, "write");
          const r = await answer(f(call(p, { as, store: x.store })));
          expect(x.done()).toBe(true);
          expect(await storedHealth(id)).toBe("ok");
          expect(r).toEqual(await afterCancelling(id, () => f(call(p, { as }))));
        },
        T,
      );

  it(
    "frozen before the call, cancelled before the health is written: source_removed is not stored for the slot live again",
    async () => {
      const name = "thaw_from_frozen";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const id = made.artifact.id as string;
      for (const [f, params] of [
        [artifactHealth, {}],
        [artifactGet, { evaluate: true, check: true }],
      ] as const) {
        const deletion = await freeze(slot);
        expect(await storedHealth(id)).toBe("source_removed");
        const p = { artifact: id, ...params };
        const r = await answer(
          f(call(p, { store: beforeWrite(async () => void (await cancel(deletion))) })),
        );
        expect(await storedHealth(id)).toBe("ok");
        expect(r).toEqual(await afterCancelling(id, () => f(call(p))));
      }
    },
    T,
  );

  it(
    "the confirmation's marking landing after the cancellation: listed, the health of the slot live again left as it is",
    async () => {
      const name = "thaw_late_marking";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const id = made.artifact.id as string;
      const mark = () => slotDeletedArtifacts(served(), slot, () => {});
      const deletion = await freeze(slot);
      await setStoredHealth(id, "ok");
      const listed = await mark();
      expect(listed.map((x) => x.id)).toEqual([id]);
      expect(await storedHealth(id)).toBe("source_removed");
      await cancel(deletion);
      await setStoredHealth(id, "ok");
      expect(await mark()).toEqual(listed);
      expect(await storedHealth(id)).toBe("ok");
    },
    T,
  );

  it(
    "the health write failing once the deletion is cancelled: answered from the slot live again",
    async () => {
      const name = "thaw_write_fails";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const p = { artifact: made.artifact.id };
      const x = across(slot, 2, "write", true);
      const r = await answer(artifactHealth(call(p, { store: x.store })));
      expect(x.done()).toBe(true);
      expect(r).toEqual({ health: "ok" });
      expect(await storedHealth(made.artifact.id)).toBe("ok");
    },
    T,
  );

  it(
    "an evaluation that writes no health (an older revision), cancelled before the slot is read again",
    async () => {
      const name = "thaw_old_revision";
      const slot = await slotWith(name, 1);
      const as = "connection" as const;
      const made = (await artifactCreate(call(spend(name), { as }))) as Loose;
      const id = made.artifact.id as string;
      const spec = { ...spend(name).spec, title: "Second" };
      await artifactUpdate(call({ artifact: id, base_rev: made.artifact.rev_token, spec }, { as }));
      const p = { artifact: id, rev: 1, evaluate: true };
      // Its reads: the Artifact, its revisions, the query, then the slot again.
      const x = across(slot, 3, 4);
      const r = (await answer(artifactGet(call(p, { as, store: x.store })))) as Loose;
      expect(x.done()).toBe(true);
      expect(r.evaluation.queries.total.status).toBe("ok");
      expect(r).toEqual(await answer(artifactGet(call(p, { as }))));
    },
    T,
  );

  it(
    "a slot frozen and cancelled once before: the later round is told apart from the earlier one",
    async () => {
      const name = "thaw_second_round";
      const slot = await slotWith(name, 1);
      const made = (await artifactCreate(call(spend(name)))) as Loose;
      const id = made.artifact.id as string;
      for (const [f, params] of [
        [artifactHealth, {}],
        [artifactGet, { evaluate: true, check: true }],
      ] as const) {
        await cancel(await freeze(slot));
        await setStoredHealth(id, "ok");
        const p = { artifact: id, ...params };
        const x = across(slot, 2, "write");
        const r = await answer(f(call(p, { store: x.store })));
        expect(x.done()).toBe(true);
        expect(await storedHealth(id)).toBe("ok");
        expect(r).toEqual(await afterCancelling(id, () => f(call(p))));
      }
    },
    T,
  );
});

describe("a save's trial run that meets its slot frozen: answered from the slot as it is, never as a wrong Spec (04-lifecycle §2)", () => {
  /** Two queries, so that the freezing can fall between them. */
  const two = (name: string, title: string) => ({
    ...spend(name).spec,
    title,
    queries: {
      total: { sql: "SELECT count(*) AS n FROM spend" },
      items: { sql: "SELECT item FROM spend" },
    },
  });
  const freeze = async (slot: string): Promise<string> => {
    const preview = await op("deletion_preview", { kind: "slot", slot_id: slot });
    return (await op("delete", { confirm: preview.confirm })).deletion.id as string;
  };

  /** The store, each of `at` run once before the read of that number; the reads counted. */
  const reading = (at: Readonly<Record<number, () => Promise<unknown>>>) => {
    let reads = 0;
    const store = new Proxy(t.store, {
      get(target, prop) {
        const v = Reflect.get(target, prop, target);
        if (prop === "read")
          return async (f: never) => {
            await at[++reads]?.();
            return (v as (f: never) => unknown).call(target, f);
          };
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as LocalTenant["store"];
    return { store, reads: () => reads };
  };

  /** The revisions the reads of `artifact`'s trial runs name, buffered or written. */
  const trialReads = (artifact: string): Promise<number[]> =>
    t.store.read(async (tx) => {
      const written = await tx.query<{ origin: unknown }>(
        "SELECT origin FROM read_log WHERE origin IS NOT NULL",
      );
      return [
        ...written.rows.map((r) => r.origin),
        ...readBufferOf(t.store)
          .entries()
          .map((e) => e.origin),
      ]
        .map((o) => o as { artifact?: string; rev: number; trial?: true } | undefined)
        .filter((o) => o?.artifact === artifact && o.trial === true)
        .map((o) => o?.rev as number);
    });
  const cancel = (deletion: string | undefined) => op("slots.cancel_deletion", { deletion });
  /** The Artifacts of `slot` deleted, so that the tenant's limit is not met. */
  const clear = async (slot: string) => {
    for (const a of ((await artifactList(call({ slot }))) as Loose).artifacts)
      await artifactDelete(call({ artifact: a.id, base_rev: a.rev_token }));
  };

  type As = "user" | "connection";
  /**
   * Each save: what it is before (an Artifact, for an update and a restore), the call, and what a
   * slot gone is answered with.
   */
  const SAVES = {
    create: {
      before: async () => undefined,
      run: (name: string, _made: Loose, o: Loose) =>
        artifactCreate(call({ slot: name, spec: two(name, "Saved") }, o)),
      gone: "slot",
      rev: 1,
    },
    update: {
      before: async (name: string, as: As) => artifactCreate(call(spend(name), { as })),
      run: (name: string, made: Loose, o: Loose) =>
        artifactUpdate(
          call(
            {
              artifact: made.artifact.id,
              base_rev: made.artifact.rev_token,
              spec: two(name, "Saved"),
            },
            o,
          ),
        ),
      gone: "artifact",
      rev: 2,
    },
    restore: {
      before: async (name: string, as: As) => {
        const made = (await artifactCreate(
          call({ slot: name, spec: two(name, "Saved") }, { as }),
        )) as Loose;
        return artifactUpdate(
          call(
            {
              artifact: made.artifact.id,
              base_rev: made.artifact.rev_token,
              spec: { ...spend(name).spec, title: "Second" },
            },
            { as },
          ),
        );
      },
      run: (_name: string, made: Loose, o: Loose) =>
        artifactRestore(
          call({ artifact: made.artifact.id, base_rev: made.artifact.rev_token, to_rev: 1 }, o),
        ),
      gone: "artifact",
      rev: 3,
    },
  } as const;

  /** How many reads `save` makes with nothing in its way: the places something can fall. */
  const readsOf = async (save: keyof typeof SAVES, name: string, as: As) => {
    const made = await SAVES[save].before(name, as);
    const x = reading({});
    await SAVES[save].run(name, made, { as, store: x.store });
    return x.reads();
  };

  for (const save of ["create", "update", "restore"] as const)
    for (const as of ["user", "connection"] as const) {
      it(
        `${save}, ${as}: frozen before any one of its reads and cancelled before any later one: saved, or not found (${SAVES[save].gone})`,
        async () => {
          const name = `back_${save}_${as}`;
          const slot = await slotWith(name, 1);
          const total = await readsOf(save, name, as);
          let again = 0;
          let mostReads = 0;
          for (let from = 1; from <= total; from++)
            for (let to = from + 1; to <= total + 1; to++) {
              await clear(slot);
              const made = await SAVES[save].before(name, as);
              const before = await stored();
              let deletion: string | undefined;
              let live = true;
              const thaw = async () => {
                if (live) return;
                live = true;
                await cancel(deletion);
              };
              const x = reading({
                [from]: async () => {
                  live = false;
                  deletion = await freeze(slot);
                },
                [to]: thaw,
              });
              const r = (await answer(
                SAVES[save].run(name, made, { as, store: x.store }),
              )) as Loose;
              const where = `frozen before read ${from}, cancelled before read ${to}`;
              if (r.code === undefined) {
                expect(r.rev, where).toBe(SAVES[save].rev);
                // Every run's reads name the revision saved; none is lost nor says none was made.
                const revs = await trialReads(r.artifact.id);
                expect(revs, where).not.toContain(0);
                const own = revs.filter((v) => v === SAVES[save].rev).length;
                expect(own, where).toBeGreaterThanOrEqual(2);
                mostReads = Math.max(mostReads, own);
                if (x.reads() > total) again++;
              } else {
                // Gone at a look the save makes of its slot: as for a slot removed, nothing saved.
                expect(r, where).toEqual({ code: "not_found", reason: SAVES[save].gone });
                expect(await stored(), where).toEqual(before);
              }
              await thaw();
            }
          // The trial run was done again, and once after its first query had read.
          expect(again).toBeGreaterThan(0);
          expect(mostReads).toBe(3);
        },
        T * 2,
      );

      it(
        `${save}, ${as}: frozen before any one of its reads and still so: not found (${SAVES[save].gone}), nothing saved`,
        async () => {
          const name = `gone_${save}_${as}`;
          const slot = await slotWith(name, 1);
          const total = await readsOf(save, name, as);
          for (let from = 1; from <= total; from++) {
            await clear(slot);
            const made = await SAVES[save].before(name, as);
            const before = await stored();
            let deletion: string | undefined;
            const x = reading({
              [from]: async () => {
                deletion = await freeze(slot);
              },
            });
            const r = (await answer(SAVES[save].run(name, made, { as, store: x.store }))) as Loose;
            // Once it is saved, the receipt's own reads: the save stands.
            if (r.code === undefined) expect((await stored()).length).toBe(before.length + 1);
            else {
              expect(r, `read ${from}`).toEqual({ code: "not_found", reason: SAVES[save].gone });
              expect(await stored(), `read ${from}`).toEqual(before);
            }
            await cancel(deletion);
          }
        },
        T,
      );
    }

  it(
    "a Spec that is wrong stays refused as one, the slot frozen and back during its trial run",
    async () => {
      const name = "back_wrong_spec";
      const slot = await slotWith(name, 1);
      const spec = {
        ...two(name, "Wrong"),
        queries: {
          total: { sql: "SELECT count(*) AS n FROM spend" },
          items: { sql: "SELECT nothing FROM spend" },
        },
      };
      let deletion: string | undefined;
      const x = reading({
        4: async () => {
          deletion = await freeze(slot);
        },
        5: () => cancel(deletion),
      });
      const r = await refusal(artifactCreate(call({ slot: name, spec }, { store: x.store })));
      expect(deletion).toBeDefined();
      expect(r).toMatchObject({
        code: "validation_failed",
        details: [{ path: "/queries/items/sql", code: "query_failed" }],
      });
    },
    T,
  );

  it(
    "sent twice at once: the first saves, then the slot is frozen before the second's queries: the second replays the first",
    async () => {
      const name = "gone_sent_twice";
      const slot = await slotWith(name, 1);
      const params = { slot: name, spec: two(name, "Twice"), idempotency_key: "twice" };
      let first: Loose;
      const x = reading({
        4: async () => {
          first = await artifactCreate(call(params, { task: "twice" }));
          await freeze(slot);
        },
      });
      const second = (await artifactCreate(
        call(params, { task: "twice", store: x.store }),
      )) as Loose;
      expect(second).toMatchObject({ replayed: true, artifact: { id: first.artifact.id } });
    },
    T,
  );
});
