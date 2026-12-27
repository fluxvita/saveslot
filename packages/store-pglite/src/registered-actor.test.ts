// Who may write to the log (09-event-format §5.3 «The actor was registered»): an operation whose
// `actor` was never registered is refused and nothing is written; a log that already holds such
// actors (written through release 0.6.0's kernel package alone, registered-actor-sample-make.test.ts)
// is imported, read, replayed and exported as it is, and says which they are. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  actorsAsOf,
  appendImportEvent,
  appendOperation,
  createOpsContext,
  createTenant,
  history,
  importIntoStaging,
  issueConnection,
  LogAppendError,
  type NewOperation,
  pending,
  type ReadTx,
  readEnd,
  readTail,
  reconcileLog,
  restoreTenant,
  schemaDraft,
  slotCreators,
  unregisteredOf,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { actorsNow } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/registered-actor/v0.6.0");
const TENANT = `tn_${"7".repeat(26)}`;
const NEW_TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NEW_USER = `u_${"4".repeat(26)}`;
const CONNECTION = `ci_${"2".repeat(26)}`;
const OTHER_USER = `u_${"3".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let live: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  live = await openReusable("saveslot-registered-actor-");
  scratch = await openReusable("saveslot-registered-actor-scratch-");
}, T);
afterAll(async () => {
  await live?.close();
  await scratch?.close();
}, T);
let minute = 0;
beforeEach(async () => {
  minute = 0;
  await live.reset();
  await scratch.reset();
}, T);

const now = () =>
  new Date(Date.parse("2026-11-11T08:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = (actor: string, tenant = TENANT) =>
  createOpsContext({
    tenant,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const document = {
  document: {
    slot: "home",
    base_version: null,
    timezone: "UTC",
    tables: [
      {
        name: "trips",
        kind: "base",
        description: "a trip and what it cost",
        time: { type: "none" },
        fields: [{ name: "place", type: "text", required: true, description: "where to" }],
      },
    ],
  },
} as never;
const insert = (actor: string, place: string, tenant = TENANT): Promise<Any> =>
  write(live.store, ctx(actor, tenant), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `to the ${place}` }],
    ops: [{ table: "trips", intent: "insert", set: { place } }],
  } as never);
const all = () => live.store.read(snapshot);

/** Refused as the caller's defect, naming the ID, with every table as it was. */
const refused = async (run: () => Promise<unknown>, id: string) => {
  const before = await all();
  const e: Any = await run().then(
    () => undefined,
    (x) => x,
  );
  expect(e).toBeInstanceOf(LogAppendError);
  expect(e.message).toContain(id);
  expect(e.message).toContain("issueConnection");
  expect(await all()).toEqual(before);
};

describe("a new operation", () => {
  it(
    "is refused for a connection and a user never registered, and taken once the connection is",
    async () => {
      await createTenant(live.store, ctx(USER));
      await refused(() => schemaDraft(live.store, ctx(CONNECTION), document), CONNECTION);
      await schemaDraft(live.store, ctx(USER), document);
      await refused(() => insert(CONNECTION, "coast"), CONNECTION);
      await refused(() => insert(OTHER_USER, "coast"), OTHER_USER);
      await issueConnection(live.store, ctx(USER), {
        id: CONNECTION as never,
        name: "laptop",
        via: "token",
      });
      expect((await insert(CONNECTION, "coast")).status).toBe("saved");
    },
    T,
  );

  it(
    "appended straight to the log is held to the same, whether or not the caller read its end before",
    async () => {
      await createTenant(live.store, ctx(USER));
      const op = (actor: string) =>
        ({
          actor,
          now: now(),
          events: [
            {
              type: "write.head",
              slot: `sl_${"3".repeat(16)}`,
              blocks: {
                ctx: {
                  now: now(),
                  today: "2026-11-11",
                  ruleset_version: 1,
                  policy_version: 1,
                  literal_checker: "literal@1",
                },
                request: { ops: 0 },
              },
            },
          ],
        }) as unknown as NewOperation;
      for (const id of [CONNECTION, OTHER_USER]) {
        await refused(() => live.store.write((tx) => appendOperation(tx, op(id))), id);
        await refused(
          () =>
            live.store.write(async (tx) =>
              appendOperation(tx, op(id), await readEnd(tx, id as never)),
            ),
          id,
        );
      }
      // The same operation of a registered one is taken.
      await live.store.write((tx) => appendOperation(tx, op(USER)));
    },
    T,
  );
});

describe("a log release 0.6.0's kernel wrote for principals never registered", () => {
  const made = JSON.parse(readFileSync(join(SAMPLE, "made.json"), "utf8")) as {
    row: string;
    item: string;
    events: { actor: string; n: number }[];
  };
  const WROTE = made.events
    .filter((e) => e.actor !== USER && e.actor !== "system")
    .sort((a, b) => b.n - a.n)
    .map((e) => ({ principal: e.actor, events: e.n }));
  const sampleLines = () =>
    gunzipSync(readFileSync(join(SAMPLE, "log.ndjson.gz")))
      .toString("utf8")
      .split("\n")
      .filter((l) => l !== "");

  /** Imports `lines` into the live store as another tenant: what the import says of its actors. */
  const load = async (lines: string[], user = NEW_USER) => {
    const s = await importIntoStaging({ staging: live.store, body: bodyOf(lines) });
    await appendImportEvent(live.store, {
      user: user as never,
      tenant: NEW_TENANT as never,
      manifest: s.manifest,
      now: now() as never,
    });
    return live.store.read((tx) => unregisteredOf(tx, s.actors));
  };
  const reconciled = async () => {
    await scratch.reset();
    const r = await reconcileLog({ live: live.store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
    return r;
  };

  it(
    "is imported and replayed as it is, and both say who they are and how many events each wrote",
    async () => {
      expect(WROTE.map((x) => x.principal)).toEqual([CONNECTION, OTHER_USER]);
      const said = { unregistered_actors: WROTE, unregistered_actors_total: 2 };
      expect(await load(sampleLines())).toEqual(said);
      expect(await reconciled()).toMatchObject(said);
      // Nobody registered them: there is nothing for a credential to stand for.
      const known = await live.store.read((tx: ReadTx) =>
        tx.query("SELECT id FROM principals WHERE id = ANY($1)", [
          [CONNECTION, OTHER_USER],
        ] as never),
      );
      expect(known.rows).toEqual([]);
      // Exported again and imported elsewhere: said again.
      const lines: string[] = [];
      await live.store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      await live.reset();
      expect(await load(lines)).toEqual(said);
    },
    T,
  );

  it(
    "101 of them: 100 are listed, the most events first, and all are counted",
    async () => {
      await live.reset();
      await createTenant(live.store, ctx(USER));
      const id = (n: number) => `ci_${String(n).padStart(26, "0")}`;
      // The last has the most events; the first, with the fewest, is the one left out.
      const tally = new Map(Array.from({ length: 101 }, (_, n) => [id(n), n + 1]));
      const r = await live.store.read((tx) =>
        unregisteredOf(tx, new Map([...tally, [USER, 500], ["system", 500]])),
      );
      expect(r.unregistered_actors_total).toBe(101);
      expect(r.unregistered_actors).toEqual(
        Array.from({ length: 100 }, (_, i) => ({ principal: id(100 - i), events: 101 - i })),
      );
    },
    T,
  );

  it(
    "is read with each named by its ID and told by the ID's form",
    async () => {
      await load(sampleLines());
      const connection = { kind: "connection", id: CONNECTION, name: CONNECTION };
      const user = { kind: "user", id: OTHER_USER, name: OTHER_USER };
      const slot = await live.store.read((tx) =>
        tx.query<{ slot: string }>("SELECT DISTINCT slot FROM log_events WHERE slot IS NOT NULL"),
      );
      const id = slot.rows[0]?.slot as never;
      expect((await live.store.read((tx) => slotCreators(tx, [id]))).get(id)).toBe("connection");
      const item = JSON.stringify(
        await pending(live.store, ctx(NEW_USER, NEW_TENANT), { id: made.item }),
      );
      expect(item).toContain(JSON.stringify(connection));
      const past = JSON.stringify(
        await history(live.store, ctx(NEW_USER, NEW_TENANT), {
          table: "trips",
          row: made.row,
        } as never),
      );
      expect(past).toContain(JSON.stringify(connection));
      expect(past).toContain(JSON.stringify(user));
    },
    T,
  );

  it(
    "is restored as it is",
    async () => {
      await load(sampleLines());
      const dir = mkdtempSync(join(tmpdir(), "saveslot-registered-actor-anchor-"));
      try {
        const r = await restoreTenant({
          store: live.store,
          anchor: openFileAnchorStore(join(dir, "anchor.json")),
          tenant: NEW_TENANT,
          now: now(),
        } as never);
        expect(r).toMatchObject({ restoreCount: 1 });
        expect(await reconciled()).toMatchObject({ unregistered_actors: WROTE });
        await refused(() => insert(CONNECTION, "hill", NEW_TENANT), CONNECTION);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    T,
  );

  it(
    "a receipt names one as of its own operation: by the ID, also once registered under a name",
    async () => {
      await load(sampleLines());
      const at = (seq: number) =>
        live.store.read(async (tx) =>
          (await actorsAsOf(tx, [CONNECTION, OTHER_USER], seq as never)).get(CONNECTION),
        );
      const now0 = () =>
        live.store.read(async (tx) => (await actorsNow(tx, [CONNECTION])).get(CONNECTION));
      const byId = { kind: "connection", id: CONNECTION, name: CONNECTION };
      const end = (await live.store.read(readTail))?.seq as number;
      expect([await at(end), await now0()]).toEqual([byId, byId]);
      await issueConnection(live.store, ctx(NEW_USER, NEW_TENANT), {
        id: CONNECTION as never,
        name: "laptop",
        via: "token",
      });
      expect(await at(end)).toEqual(byId);
      expect(await now0()).toMatchObject({ kind: "connection", name: "laptop" });
    },
    T,
  );

  it(
    "takes no more from either ID, until a user registers the connection's; a user's cannot be",
    async () => {
      await load(sampleLines());
      await refused(() => insert(CONNECTION, "hill", NEW_TENANT), CONNECTION);
      await refused(() => insert(OTHER_USER, "hill", NEW_TENANT), OTHER_USER);
      const issue = (id: string | undefined, name: string) =>
        issueConnection(live.store, ctx(NEW_USER, NEW_TENANT), {
          ...(id === undefined ? {} : { id: id as never }),
          name,
          via: "token",
        });
      await issue(CONNECTION, "laptop");
      expect((await insert(CONNECTION, "hill", NEW_TENANT)).status).toBe("saved");
      await expect(issue(OTHER_USER, "desk")).rejects.toThrow("not a new connection ID");
      const other: Any = await issue(undefined, "desk");
      expect((await insert(other.id, "lake", NEW_TENANT)).status).toBe("saved");
      // Registered since, it is no longer among them, its old events included.
      expect(await reconciled()).toMatchObject({
        unregistered_actors: WROTE.filter((x) => x.principal === OTHER_USER),
        unregistered_actors_total: 1,
      });
    },
    T,
  );

  it(
    "imported by the user never registered, it takes that user's writes and reports the ID no more",
    async () => {
      const said = {
        unregistered_actors: WROTE.filter((x) => x.principal === CONNECTION),
        unregistered_actors_total: 1,
      };
      expect(await load(sampleLines(), OTHER_USER)).toEqual(said);
      expect((await insert(OTHER_USER, "hill", NEW_TENANT)).status).toBe("saved");
      expect(await reconciled()).toMatchObject(said);
      // The users registered before it are disabled.
      const states = await live.store.read((tx: ReadTx) =>
        tx.query("SELECT id, state FROM principals WHERE id = ANY($1) ORDER BY id", [
          [USER, OTHER_USER],
        ] as never),
      );
      expect(states.rows).toEqual([
        { id: USER, state: "disabled" },
        { id: OTHER_USER, state: "active" },
      ]);
    },
    T,
  );
});

it(
  "a log whose principals are all registered says nothing of it",
  async () => {
    await createTenant(live.store, ctx(USER));
    const r = await reconcileLog({ live: live.store, scratch: scratch.store });
    expect(r).not.toHaveProperty("unregistered_actors");
    expect(r).not.toHaveProperty("unregistered_actors_total");
  },
  T,
);
