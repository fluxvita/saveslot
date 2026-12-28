// Members in the connection state of the anchor store (03-data-model/03-deletion.md «Connection
// state: a restore does not undo revocations and range changes»; 09-event-format §5.3): a change
// and a revocation of a member write it before their events, the opening corrects it from the log,
// and a restore puts back what the restored log lacks, a member's scopes in both directions. What
// holds for connections alone is in connection-state.test.ts. Fictional IDs and names.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  changeMember,
  createOpsContext,
  createTenant,
  issueConnection,
  type PrincipalEntry,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  registerMember,
  restoreTenant,
  revokeMember,
  revokeOnAccountDeletion,
  schemaDraft,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}` as const;
const USER = `u_${"1".repeat(26)}`;
const M = `mb_${"3".repeat(26)}` as never;
const N = `mb_${"4".repeat(26)}` as never;
const READ = ["saveslot.read"];
const CONNECT = ["saveslot.read", "saveslot.connect"];
const NOW = "2026-11-12T08:00:00.000Z" as Parameters<typeof restoreTenant>[0]["now"];

let minute = 0;
const ctx = (actor: string = USER, trigger: string | null = null) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60)}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  } as never);

let main: ReusableStore;
let ra: ReusableStore;
let rb: ReusableStore;
let store: TenantStore;
let root: string;
let file: string;
let anchor: AnchorStore;
let A: string;
let B: string;

beforeAll(async () => {
  main = await openReusable("saveslot-member-state-");
  ra = await openReusable("saveslot-member-state-a-");
  rb = await openReusable("saveslot-member-state-b-");
}, T);
afterAll(async () => {
  await main?.close();
  await ra?.close();
  await rb?.close();
}, T);

const slot = async (name: string): Promise<string> => {
  const r = (await schemaDraft(store, ctx(), {
    document: {
      slot: name,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "one row each",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "what" }],
        },
      ],
    },
  } as never)) as unknown as { slot_id: string };
  return r.slot_id;
};

beforeEach(async () => {
  minute = 0;
  await main.reset();
  store = main.store;
  root = mkdtempSync(join(tmpdir(), "saveslot-member-state-anchor-"));
  file = join(root, "anchor.json");
  anchor = openFileAnchorStore(file);
  await createTenant(store, ctx());
  [A, B] = [await slot("health"), await slot("gym")].sort() as [string, string];
}, T);
afterEach(() => rmSync(root, { recursive: true, force: true }));

const register = (id = M, label = "Alex", connect = true, slots?: string[]) =>
  registerMember(store, ctx(), {
    id,
    label,
    connect,
    ...(slots === undefined ? {} : { slots: slots as never }),
  });
const issue = async (actor: string, name: string) =>
  (await issueConnection(store, ctx(actor), { name, via: "token", scopes: READ as never })).id;
const change = (o: { slots?: string[] | "all"; connect?: boolean }, a = anchor) =>
  changeMember(store, a, ctx(), { id: M, ...o } as never);
const held = async (a = anchor) => (await a.read(TENANT)).principals;
const entry = (
  principal: string,
  state: PrincipalEntry["state"],
  scopes: string[],
  slots?: string[],
): PrincipalEntry => ({ principal, state, scopes, ...(slots === undefined ? {} : { slots }) });
const tail = () => store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const row = async (id: string) => {
  const r = await store.read((tx) =>
    tx.query<{ state: string; scopes: string; slots: string | null }>(
      "SELECT state, scopes, slots FROM principals WHERE id = $1",
      [id],
    ),
  );
  const x = r.rows[0];
  if (x === undefined) return undefined;
  return entry(
    id,
    x.state as PrincipalEntry["state"],
    JSON.parse(x.scopes) as string[],
    x.slots === null ? undefined : (JSON.parse(x.slots) as string[]),
  );
};
/** The principal events after `seq`: type, `v`, trigger and whose. */
const eventsAfter = async (seq: number) => {
  const last = await tail();
  const events = await store.read((tx) => readEvents(tx, seq + 1, last));
  return events
    .filter((e) => String(e.header["type"]).startsWith("principal."))
    .map((e) => [
      e.header["type"],
      e.header["v"],
      e.header["trigger"],
      (e.blocks.get("principal") as unknown as { value: { principal: string } }).value.principal,
    ]);
};
/** `anchor`, each write of the connection state noted; `down`: refusing them. */
const watched = (down = false) => {
  const writes: string[][] = [];
  const watching = new Proxy(anchor, {
    get(target, k) {
      if (k === "putPrincipals")
        return async (t: typeof TENANT, entries: readonly PrincipalEntry[]) => {
          writes.push(entries.map((e) => e.principal));
          if (down) throw new Error("the anchor store is down");
          await target.putPrincipals(t, entries);
        };
      const v = Reflect.get(target, k);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  return { store: watching, writes };
};
const restore = (cleaned: string[] = [], a = anchor) =>
  restoreTenant({
    store,
    anchor: a,
    tenant: TENANT,
    now: NOW,
    revokedCleanup: async (ids) => {
      cleaned.push(...ids);
    },
  });
const correct = () => reconcileDeletionRegistry({ store, anchor, tenant: TENANT });
const replays = () => replaysAsLive(main.store, ra, rb, { exportedAt: "2026-11-13T08:00:00.000Z" });

describe("a member changed or revoked", () => {
  it(
    "a change writes scopes and range as they will be; what is the same writes nothing",
    async () => {
      await register();
      await change({ connect: false, slots: [B, A] });
      expect(await held()).toEqual([entry(M, "active", READ, [A, B])]);
      const w = watched();
      await change({ connect: false }, w.store);
      expect(w.writes).toEqual([]);
      await change({ connect: true, slots: "all" });
      expect(await held()).toEqual([entry(M, "active", CONNECT)]);
      expect((await anchor.read(TENANT)).highWater).toBe(await tail());
    },
    T,
  );

  it.each(["by the user", "by itself", "its account deleted"] as const)(
    "a revocation %s writes the member and its connections in one write",
    async (how) => {
      await register();
      await register(N, "Sam");
      const [c, d] = [await issue(M, "c"), await issue(M, "d")];
      await issue(N, "other");
      const w = watched();
      const end = await tail();
      if (how === "its account deleted")
        await revokeOnAccountDeletion(store, w.store, ctx("system", "revokeOnAccountDeletion"), {
          id: M,
        });
      else await revokeMember(store, w.store, ctx(how === "by itself" ? M : USER), { id: M });
      expect(w.writes).toEqual([[c, d, M]]);
      expect(await held()).toEqual([
        entry(c, "revoked", READ),
        entry(d, "revoked", READ),
        entry(M, "revoked", CONNECT),
      ]);
      expect((await eventsAfter(end)).map((e) => e[3])).toEqual([c, d, M]);
      expect((await anchor.read(TENANT)).highWater).toBe(await tail());
    },
    T,
  );

  it(
    "the anchor store down: nothing is appended, no connection of the member's either",
    async () => {
      await register();
      const c = await issue(M, "c");
      const end = await tail();
      const w = watched(true);
      await expect(revokeMember(store, w.store, ctx(), { id: M })).rejects.toThrow("is down");
      await expect(change({ connect: false }, w.store)).rejects.toThrow("is down");
      expect(await tail()).toBe(end);
      expect([(await row(M))?.state, (await row(c))?.state]).toEqual(["active", "active"]);
      expect(await held()).toEqual([]);
    },
    T,
  );
});

describe("the opening", () => {
  it(
    "takes a member's state, scopes and range from the log; one the log does not have stays",
    async () => {
      await register();
      await change({ connect: false, slots: [A] });
      const right = await held();
      const stranger = entry(N, "revoked", READ);
      for (const wrong of [
        entry(M, "revoked", READ, [A]),
        entry(M, "active", CONNECT, [A]),
        entry(M, "active", READ),
      ]) {
        await anchor.putPrincipals(TENANT, [wrong, stranger]);
        expect(await correct()).toMatchObject({ connections: [M] });
        expect(await held()).toEqual([...right, stranger]);
      }
      expect(await correct()).toMatchObject({ connections: [] });
      // Missing altogether, as in an anchor store from before members were kept.
      anchor = openFileAnchorStore(join(root, "fresh.json"));
      await correct();
      expect(await held()).toEqual(right);
    },
    T,
  );

  it(
    "takes back what a change that never committed left of a member never changed",
    async () => {
      await register();
      await anchor.putPrincipals(TENANT, [entry(M, "revoked", CONNECT)]);
      await correct();
      expect(await held()).toEqual([entry(M, "active", CONNECT)]);
    },
    T,
  );
});

/** `store`, each of its write transactions failing once its work is done. */
const failing = () =>
  new Proxy(store, {
    get(target, k) {
      if (k === "write")
        return (fn: (tx: unknown) => Promise<unknown>) =>
          target.write(async (tx) => {
            await fn(tx);
            throw new Error("the transaction failed");
          });
      const v = Reflect.get(target, k);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });

describe("a revocation stopped between the anchor and its commit", () => {
  let c: string;
  let d: string;
  beforeEach(async () => {
    await register();
    [c, d] = [await issue(M, "c"), await issue(M, "d")];
    const end = await tail();
    await expect(revokeMember(failing(), anchor, ctx(), { id: M })).rejects.toThrow("failed");
    expect(await tail()).toBe(end);
    expect((await held()).map((e) => e.state)).toEqual(["revoked", "revoked", "revoked"]);
  }, T);

  it(
    "opened next: every entry is the log's again",
    async () => {
      expect(await correct()).toMatchObject({ connections: [c, d, M].sort() });
      expect(await held()).toEqual([
        entry(c, "active", READ),
        entry(d, "active", READ),
        entry(M, "active", CONNECT),
      ]);
    },
    T,
  );

  it(
    "restored before it is opened: all are revoked, and named",
    async () => {
      expect((await restore()).reapplied).toEqual({
        revoked: [
          { id: c, name: "c" },
          { id: d, name: "d" },
        ],
        ranges: [],
        members: { revoked: [{ id: M, name: "Alex" }], changed: [] },
      });
      await replays();
    },
    T,
  );
});

describe("the restore flow", () => {
  it(
    "revokes again a member and its connections, the member last, and names them apart",
    async () => {
      await register();
      const c = await issue(M, "c");
      const own = await issue(USER, "own");
      const end = await tail();
      // The member's own entry first: the order is not the anchor's.
      await anchor.putPrincipals(TENANT, [
        entry(M, "revoked", CONNECT),
        entry(c, "revoked", READ),
        entry(own, "revoked", READ),
        entry(N, "revoked", READ),
      ]);
      const cleaned: string[] = [];
      const r = await restore(cleaned);
      expect(r.reapplied).toEqual({
        revoked: [
          { id: c, name: "c" },
          { id: own, name: "own" },
        ],
        ranges: [],
        members: { revoked: [{ id: M, name: "Alex" }], changed: [] },
      });
      expect(await eventsAfter(end)).toEqual([
        ["principal.revoked", 2, "restore", c],
        ["principal.revoked", 2, "restore", own],
        ["principal.revoked", 2, "restore", M],
      ]);
      // The clean-up is of connections: a member has no tokens of its own.
      expect(cleaned).toEqual([c, own]);
      const after = await tail();
      expect((await restore()).reapplied.members.revoked).toEqual([]);
      expect(await eventsAfter(after)).toEqual([]);
      await replays();
    },
    T,
  );

  it(
    "revokes no connection of the member's that has no entry",
    async () => {
      await register();
      const c = await issue(M, "c");
      await anchor.putPrincipals(TENANT, [entry(M, "revoked", CONNECT)]);
      await restore();
      expect([(await row(M))?.state, (await row(c))?.state]).toEqual(["revoked", "active"]);
      await replays();
    },
    T,
  );

  it.each([
    ["saveslot.connect taken away", true, READ, undefined],
    ["saveslot.connect given", false, CONNECT, undefined],
    ["the range alone", true, CONNECT, "A"],
    ["both", true, READ, "A"],
    ["the range to a slot the restored log lacks", true, CONNECT, "none"],
  ] as const)(
    "puts back a change of the member: %s",
    async (_, connect, scopes, range) => {
      await register(M, "Alex", connect);
      const end = await tail();
      const lost = `sl_${"C".repeat(16)}`;
      const slots = range === undefined ? undefined : range === "A" ? [A] : [lost];
      await anchor.putPrincipals(TENANT, [entry(M, "active", [...scopes], slots)]);
      const r = await restore();
      expect(r.reapplied).toEqual({
        revoked: [],
        ranges: [],
        members: { revoked: [], changed: [{ id: M, name: "Alex" }] },
      });
      expect(await eventsAfter(end)).toEqual([["principal.scope_changed", 4, "restore", M]]);
      expect(await row(M)).toEqual(entry(M, "active", [...scopes], range === "none" ? [] : slots));
      await replays();
    },
    T,
  );

  it(
    "the same scopes and range: nothing",
    async () => {
      await register(M, "Alex", true, [A]);
      const end = await tail();
      await anchor.putPrincipals(TENANT, [entry(M, "active", CONNECT, [A])]);
      expect((await restore()).reapplied.members).toEqual({ revoked: [], changed: [] });
      expect(await eventsAfter(end)).toEqual([]);
    },
    T,
  );
});

describe("with an anchor store put back from before the log's last change of the member", () => {
  /** `changing` run, the anchor store then as it was before it. */
  const missed = async (changing: () => Promise<unknown>) => {
    const kept = readFileSync(file);
    await changing();
    writeFileSync(file, kept);
    anchor = openFileAnchorStore(file);
  };

  it.each([
    ["saveslot.connect taken away since", true, { connect: false }, READ, undefined],
    ["saveslot.connect given since", false, { connect: true }, READ, undefined],
    ["narrowed and given saveslot.connect since", false, { connect: true, slots: "A" }, READ, "A"],
  ] as const)(
    "%s: what both have, no more",
    async (_, connect, since, scopes, range) => {
      await register(M, "Alex", !connect);
      // Changed once, so that the anchor store has an entry of it.
      await change({ connect });
      await missed(() =>
        change({ connect: since.connect, ...("slots" in since ? { slots: [A] } : {}) }),
      );
      await restore();
      const want = entry(M, "active", [...scopes], range === undefined ? undefined : [A]);
      expect(await row(M)).toEqual(want);
      expect((await held()).find((e) => e.principal === M)).toEqual(want);
      // Once more, the high water past the change: the same.
      await restore();
      expect(await row(M)).toEqual(want);
      await replays();
    },
    T,
  );

  it(
    "revoked since, with its connection: both stay revoked",
    async () => {
      await register();
      const c = await issue(M, "c");
      await change({ slots: [A] });
      await missed(() => revokeMember(store, anchor, ctx(), { id: M }));
      expect((await held()).map((e) => e.state)).toEqual(["active"]);
      const cleaned: string[] = [];
      await restore(cleaned);
      expect([(await row(M))?.state, (await row(c))?.state]).toEqual(["revoked", "revoked"]);
      expect((await held()).map((e) => [e.principal, e.state])).toEqual([
        [M, "revoked"],
        [c, "revoked"],
      ]);
      expect(cleaned).toEqual([c]);
    },
    T,
  );

  it(
    "whose change it was not known: a member's too",
    async () => {
      await register();
      await change({ slots: [A] });
      await change({ slots: [A, B] });
      await missed(() => change({ connect: false, slots: [B] }));
      await store.write((tx) =>
        tx.query(
          `DELETE FROM log_content WHERE path = 'principal' AND seq =
             (SELECT max(seq) FROM log_events WHERE type = 'principal.scope_changed')`,
        ),
      );
      await restore();
      expect(await row(M)).toEqual(entry(M, "active", READ, [B]));
    },
    T,
  );
});
