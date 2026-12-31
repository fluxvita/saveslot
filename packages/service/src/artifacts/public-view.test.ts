// What anyone with the link of a public Artifact is given (12-artifacts/07-public-links «3. The gate
// every visit passes first», «4. Refreshing and the cache»), with a real control database and
// tenant and a clock the tests move. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readsList,
  type StorageBackend,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { DEFAULT_APP_ROLE } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import { CursorKeys } from "../cursor.ts";
import { initLocalAccounts } from "../local-accounts.ts";
import { type HomeLock, initLocalHome } from "../local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "../local-tenant.ts";
import { initControlPlane, type ServerControlPlane } from "../server-control-plane.ts";
import { type OpenTenant, type TenantPool, TenantPoolError } from "../tenant-pool.ts";
import { CheckIntervals } from "./interval.ts";
import { PUBLIC_LIMITS, PublicView } from "./public-view.ts";
import { ArtifactPublishing } from "./publishing.ts";
import type { ArtifactCall } from "./reads.ts";
import { artifactShareRows } from "./share-index.ts";
import { artifactCreate, artifactUpdate } from "./writes.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-12T17:30:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-public-view-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let db: TenantStore;
let t: LocalTenant;
let open: OpenTenant;
let keys: CursorKeys;
let publishing: ArtifactPublishing;
let view: PublicView;
let clock = 0;
/** Uses of the tenant the view made: none while it answers from the cache. */
let uses = 0;
/** Run within the next use of the tenant by the view, after the evaluation. */
let during: () => Promise<unknown> = async () => {};
let closed: Error | undefined;
/** What a use of the tenant by the view waits for first. */
let blocked: Promise<unknown> | undefined;
/** Run once the gate has read, before what it read is there: a connection that stalls. */
let stalls: () => unknown = () => {};
let control: ServerControlPlane;
/** The Artifact register can be read by the view: its entries can be settled. */
let settles = true;

let n = 0;
const call = (params: Record<string, unknown> = {}): ArtifactCall => ({
  tenant: {
    tenant: t.tenant,
    store: t.store,
    anchor: t.anchor,
    connections: {} as never,
    artifacts: {
      mode: "server",
      role: DEFAULT_APP_ROLE,
      intervals: new CheckIntervals(),
      ...(counts ? { revised: (of) => artifactShareRows(db).revised(t.tenant, of) } : {}),
    },
  },
  ctx: { ...localUserContext(t, { now: NOW }), task: `task-${++n}` },
  principal: "user",
  cursors: keys,
  params,
});
let slot: string;
let artifact: string;
/** Whether a revision saved is counted: not when the control database cannot be written then. */
let counts = false;
let token: string;
const spec = (columns = "item, amount") => ({
  spec_version: 1,
  title: "Spending",
  params: {
    amount: {
      kind: "choice",
      label: "Amount",
      value_type: "text",
      default: "12",
      options: [
        { value: "12", label: "Twelve" },
        { value: "13", label: "Thirteen" },
      ],
    },
  },
  queries: {
    rows: {
      sql: `SELECT ${columns} FROM spend WHERE amount = $1 ORDER BY item`,
      args: [{ param: "amount" }],
    },
  },
  blocks: [{ id: "all", type: "list", query: "rows", column: "item" }],
});
const insert = (item: string) =>
  write(t.store, call().ctx, {
    sv: 1,
    evidence: [{ kind: "user_message", text: item }],
    ops: [{ table: `${slot}.spend`, intent: "insert", set: { item, amount: "12" } }],
  } as never);
const publish = async () => {
  const { acceptance } = await publishing.state(t.tenant, artifact);
  return publishing.publish(t.tenant, artifact, acceptance ?? "");
};
const sql = (text: string, values: readonly unknown[] = []) =>
  db.write((tx) => tx.query<Loose>(text, values as never));
/** What a visitor is given, read. */
const visit = async (o: { token: unknown; ifNoneMatch?: unknown }): Promise<Loose> => {
  const r = await view.evaluate(o);
  return r instanceof Uint8Array ? JSON.parse(new TextDecoder().decode(r)) : r;
};
/** The items a visitor sees; or why none. */
const seen = async (): Promise<unknown> => {
  try {
    const r = await visit({ token });
    return r.available === false ? "paused" : r.queries.rows.rows.flat();
  } catch (e) {
    if (e instanceof ContractError) return e.code;
    throw e;
  }
};
/** A deletion register entry in this state, of the control database the gate reads. */
const registered = async (state: "intent" | "pending" | undefined) => {
  await sql("DELETE FROM anchor_deletions WHERE tenant = $1", [t.tenant]);
  await sql(
    `INSERT INTO anchors (tenant, high_water, restore_count, deletion_count) VALUES ($1, 0, 0, 1)
       ON CONFLICT (tenant) DO UPDATE SET deletion_count = anchors.deletion_count + 1`,
    [t.tenant],
  );
  if (state !== undefined)
    await sql("INSERT INTO anchor_deletions (tenant, position, entry) VALUES ($1, 0, $2)", [
      t.tenant,
      JSON.stringify({ state }),
    ]);
};
/** Past what the gate keeps, and nothing else. */
const second = () => {
  clock += PUBLIC_LIMITS.gateMs;
};

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  db = await backend.open({ kind: "pglite", dir: join(root, "control") }, { create: true });
  control = (await initControlPlane(db)) as ServerControlPlane;
  await initLocalAccounts(db);
  await sql(
    "INSERT INTO accounts (id, name, password_hash, state) VALUES ($1, $1, 'x', 'active')",
    [t.user],
  );
  await sql(
    "INSERT INTO tenants (id, owner, cell, database, state) VALUES ($1, $2, 'c', 'd', 'active')",
    [t.tenant, t.user],
  );
  open = { tenant: t.tenant, owner: t.user, store: t.store, anchor: t.anchor } as OpenTenant;
  publishing = new ArtifactPublishing({
    db,
    pool: { use: (_, fn) => fn(open) },
    keys,
    role: DEFAULT_APP_ROLE,
    address: (x) => x,
  });
  const pool: Pick<TenantPool, "use"> = {
    use: async (_, fn) => {
      if (closed !== undefined) throw closed;
      uses++;
      await blocked;
      const out = await fn(open);
      const then = during;
      during = async () => {};
      await then();
      return out;
    },
  };
  view = new PublicView({
    db: {
      read: async (f) => {
        const r = await db.read(f);
        await stalls();
        return r;
      },
    },
    pool,
    register: {
      ...control.artifactRegister,
      read: async (tenant) => {
        if (!settles) throw new Error("not to be read");
        return control.artifactRegister.read(tenant);
      },
    },
    cursors: keys,
    role: DEFAULT_APP_ROLE,
    warn: () => {},
    monotonic: () => clock,
  });
}, T);
afterAll(async () => {
  await db?.close();
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  closed = undefined;
  blocked = undefined;
  stalls = () => {};
  settles = true;
  open = { ...open, anchor: t.anchor };
  counts = false;
  during = async () => {};
  await registered(undefined);
  await sql("DELETE FROM anchor_artifact_deletions");
  await sql("UPDATE anchors SET import_id = NULL");
  await sql("UPDATE tenants SET state = 'active'");
  await sql("UPDATE accounts SET state = 'active'");
  slot = `money_${++n}`;
  await schemaDraft(t.store, call().ctx, {
    document: {
      slot,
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
            { name: "amount", type: "text", description: "how much" },
          ],
        },
      ],
    },
  } as never);
  await insert("lunch");
  artifact = ((await artifactCreate(call({ slot, spec: spec() }))) as Loose).artifact.id;
  token = ((await publishing.link(t.tenant, artifact)) as { link: string }).link;
  clock += 60 * 60_000;
  uses = 0;
}, T);

it(
  "given to anyone with the token once public: the content alone, from the cache",
  async () => {
    expect(await seen()).toBe("not_found");
    expect(uses).toBe(0);
    const { share } = await publish();
    second();
    const r = await visit({ token });
    expect(Object.keys(r).sort()).toEqual(["at", "etag", "queries", "timezone", "view"]);
    expect(Object.keys(r.view).sort()).toEqual(["blocks", "spec_version", "title"]);
    expect(r.queries.rows.columns.map((c: Loose) => c.name)).toEqual(["item"]);
    const text = JSON.stringify(r);
    for (const hidden of [artifact, share, slot, t.user, "amount", "Twelve", "SELECT"])
      expect(text).not.toContain(hidden);
    for (let i = 0; i < 5; i++) expect(await seen()).toEqual(["lunch"]);
    expect(uses).toBe(1);
    expect(await visit({ token, ifNoneMatch: r.etag })).toEqual({
      not_modified: true,
      etag: r.etag,
    });
    for (const wrong of ["x", "", undefined, 7, `${token.slice(1)}A`])
      await expect(view.evaluate({ token: wrong })).rejects.toMatchObject({ code: "not_found" });
    // One evaluation, one read record, of the share and of no viewer.
    const reads = ((await readsList(t.store, call().ctx, {} as never)) as Loose).reads.filter(
      (x: Loose) => x.origin?.share === share,
    );
    expect(reads).toHaveLength(1);
    expect(reads[0].origin).not.toHaveProperty("viewer");
  },
  T,
);

it(
  "new data appears once the result is five minutes old: the old one given meanwhile, none past fifteen",
  async () => {
    await publish();
    const { at } = await visit({ token });
    await insert("tea");
    clock += PUBLIC_LIMITS.freshMs - 1;
    expect(await seen()).toEqual(["lunch"]);
    expect(uses).toBe(1);
    clock += 1;
    expect(await seen()).toEqual(["lunch"]);
    await expect.poll(seen).toEqual(["lunch", "tea"]);
    expect(uses).toBe(2);
    await insert("milk");
    clock += PUBLIC_LIMITS.staleMs;
    expect(await seen()).toEqual(["lunch", "milk", "tea"]);
    // Refreshed with nothing new: the time shown stays.
    const before = await visit({ token });
    clock += PUBLIC_LIMITS.staleMs;
    expect((await visit({ token })).at).toBe(before.at);
    expect(before.at).not.toBe(at);
  },
  T,
);

it.each<[string, () => Promise<unknown>, unknown]>([
  ["stopped", () => publishing.unpublish(t.tenant, artifact), "not_found"],
  ["its link reset", () => publishing.reset(t.tenant, artifact), "not_found"],
  [
    "the tenant being deleted",
    () => sql("UPDATE tenants SET state = 'deleting' WHERE id = $1", [t.tenant]),
    "not_found",
  ],
  [
    "its owner's account disabled",
    () => sql("UPDATE accounts SET state = 'disabled' WHERE id = $1", [t.user]),
    "not_found",
  ],
  [
    "restored",
    () =>
      sql("UPDATE artifact_links SET public_restore_count = -1 WHERE artifact = $1", [artifact]),
    "not_found",
  ],
])(
  "%s: nothing is given a second later, though the result kept is fresh",
  async (_, what, answer) => {
    await publish();
    expect(await seen()).toEqual(["lunch"]);
    await what();
    second();
    expect(await seen()).toBe(answer);
    expect(uses).toBe(1);
  },
  T,
);

it(
  "a deletion registered: a second later the result is a new one",
  async () => {
    await publish();
    expect(await seen()).toEqual(["lunch"]);
    await registered("pending");
    second();
    expect(await seen()).toEqual(["lunch"]);
    expect(uses).toBe(2);
  },
  T,
);

it(
  "a deletion registered during the evaluation: that result is dropped, and it is evaluated again",
  async () => {
    await publish();
    during = async () => {
      await registered("pending");
      await insert("tea");
    };
    expect(await seen()).toEqual(["lunch", "tea"]);
    expect(uses).toBe(2);
  },
  T,
);

it.each([
  ["data", () => registered("intent")],
  [
    "an Artifact",
    () =>
      sql(
        `INSERT INTO anchor_artifact_deletions (tenant, artifact, at, attempt, state)
           VALUES ($1, 'ar_1', $2, 'a1', 'intent')`,
        [t.tenant, NOW],
      ),
  ],
])(
  "while a deletion of %s is being confirmed, and it cannot be settled: used for a second only",
  async (_, confirming) => {
    settles = false;
    await publish();
    await confirming();
    expect(await seen()).toEqual(["lunch"]);
    const before = uses;
    await seen();
    expect(uses).toBe(before);
    second();
    await seen();
    expect(uses).toBeGreaterThan(before);
  },
  T,
);

it(
  "a revision saved: a second later what it took out is given no more; not counted, until the result is fifteen minutes old",
  async () => {
    const save = (rev: number, title: string) =>
      artifactUpdate(call({ artifact, base_rev: `${rev}.0`, spec: { ...spec(), title } }));
    const title = async () => (await visit({ token })).view?.title;
    const generation = async () =>
      Number(
        (await sql("SELECT generation FROM artifact_links WHERE artifact = $1", [artifact])).rows[0]
          ?.generation,
      );
    // Not public: nothing is written.
    counts = true;
    const was = await generation();
    await save(1, "Before");
    expect(await generation()).toBe(was);
    await publish();
    expect(await title()).toBe("Before");
    const other = [`pl_${"1".repeat(16)}`, "tn_other", artifact, "0".repeat(64), "sh_other"];
    await sql(
      `INSERT INTO tenants (id, owner, cell, database, state)
         VALUES ('tn_other', 'u_other', 'c', 'other', 'active')`,
    );
    await sql(
      `INSERT INTO artifact_links (link, tenant, artifact, token_hash, public_share,
         public_restore_count, generation, created_at) VALUES ($1, $2, $3, $4, $5, 0, 7, '${NOW}')`,
      other,
    );
    await save(2, "After");
    const { rows } = await sql("SELECT generation FROM artifact_links WHERE tenant = 'tn_other'");
    expect(rows.map((r) => Number(r.generation))).toEqual([7]);
    await sql("DELETE FROM artifact_links WHERE tenant = 'tn_other'");
    await sql("DELETE FROM tenants WHERE id = 'tn_other'");
    second();
    expect(await title()).toBe("After");
    counts = false;
    await save(3, "Later");
    second();
    expect(await title()).toBe("After");
    clock += PUBLIC_LIMITS.staleMs;
    expect(await title()).toBe("Later");
  },
  T,
);

it.each([
  // Back to what was confirmed first: that one stands as it did.
  ["before the share is written: not resumed", 1, "confirmation_mismatch", ["lunch"]],
  ["before the link names it again: resumed, and paused by the revision", 2, "done", "paused"],
] as const)(
  "a revision saved while it is being resumed, %s",
  async (_, before, answer, shown) => {
    await publish();
    await artifactUpdate(call({ artifact, base_rev: "1.0", spec: spec("amount, item") }));
    counts = true;
    let writes = 0;
    const { acceptance } = await publishing.state(t.tenant, artifact);
    const own = new ArtifactPublishing({
      db: {
        read: db.read.bind(db),
        write: async (f) => {
          if (++writes === before)
            await artifactUpdate(call({ artifact, base_rev: "2.0", spec: spec("item, amount") }));
          return db.write(f);
        },
      },
      pool: { use: (_, fn) => fn(open) },
      keys,
      role: DEFAULT_APP_ROLE,
      address: (x) => x,
    });
    const said = await own.publish(t.tenant, artifact, acceptance ?? "").then(
      () => "done",
      (e: ContractError) => e.code,
    );
    expect(said).toBe(answer);
    second();
    expect(await seen()).toEqual(shown);
  },
  T,
);

it(
  "an intent left by a process that stopped, in either register: settled once, and the result kept",
  async () => {
    // Both registers in the control database, as a server has them.
    open = { ...open, anchor: control.anchors };
    await publish();
    const states = async () => [
      (await control.anchors.read(t.tenant)).deletions.map((d) => d.state),
      (await control.artifactRegister.read(t.tenant)).entries.map((e) => e.state),
    ];
    // Neither transaction: that of the data did not commit, that of the Artifact did.
    await control.anchors.putDeletion(t.tenant, {
      deletion: `pi_${"1".repeat(16)}`,
      kind: "privacy",
      state: "intent",
      dueAt: NOW,
      confirmedSeq: 1000,
      sources: [900],
      positions: [{ seq: 901, path: "text" }],
    } as never);
    await control.artifactRegister.put(t.tenant, {
      artifact: `ar_${"1".repeat(16)}`,
      at: NOW,
      attempt: "a1",
      state: "intent",
    });
    // Deleted and there all the same: for the tenant's opening to delete again, not for a visit.
    await control.artifactRegister.put(t.tenant, {
      artifact,
      at: NOW,
      attempt: "a2",
      state: "deleted",
    });
    expect(await states()).toEqual([["intent"], ["intent", "deleted"]]);
    expect(await seen()).toEqual(["lunch"]);
    expect(await states()).toEqual([[], ["deleted", "deleted"]]);
    const before = uses;
    second();
    expect(await seen()).toEqual(["lunch"]);
    expect(uses).toBe(before);
  },
  T,
);

it(
  "the gate's reading stalls, and the link is stopped meanwhile: read again, and nothing given; one that always stalls: unavailable",
  async () => {
    await publish();
    expect(await seen()).toEqual(["lunch"]);
    second();
    stalls = async () => {
      stalls = () => {};
      await publishing.unpublish(t.tenant, artifact);
      second();
    };
    expect(await seen()).toBe("not_found");
    second();
    stalls = second;
    expect(await seen()).toBe("unavailable");
    stalls = () => {
      throw new Error("the control database is gone");
    };
    second();
    expect(await seen()).toBe("unavailable");
  },
  T,
);

it(
  "being imported into, before an evaluation or by its end: unavailable",
  async () => {
    await publish();
    const importing = () => sql("UPDATE anchors SET import_id = 'im_1'");
    during = importing;
    expect(await seen()).toBe("unavailable");
    second();
    const before = uses;
    expect(await seen()).toBe("unavailable");
    expect(uses).toBe(before);
  },
  T,
);

it(
  "the time shown stays while the content does, through a deletion elsewhere and a revision that changes nothing shown",
  async () => {
    await publish();
    const { etag, at } = await visit({ token });
    counts = true;
    for (const change of [
      () => registered("pending"),
      () => artifactUpdate(call({ artifact, base_rev: "1.0", spec: spec() })),
    ]) {
      const before = uses;
      await change();
      second();
      expect(await visit({ token })).toMatchObject({ etag, at });
      expect(uses).toBeGreaterThan(before);
    }
    await insert("tea");
    clock += PUBLIC_LIMITS.staleMs;
    const then = await visit({ token });
    expect([then.etag === etag, then.at === at]).toEqual([false, false]);
  },
  T,
);

it(
  "revisions saved one after another while it is evaluated: one refresh of the link at a time",
  async () => {
    await publish();
    counts = true;
    const go = Promise.withResolvers<void>();
    blocked = go.promise;
    const visits = [seen()];
    await expect.poll(() => uses).toBe(1);
    for (const rev of [1, 2, 3]) {
      await artifactUpdate(call({ artifact, base_rev: `${rev}.0`, spec: spec() }));
      second();
      visits.push(seen());
      // Time enough for one that starts another to have done so.
      await new Promise((r) => setTimeout(r, 50));
      expect(uses).toBe(1);
    }
    go.resolve();
    for (const v of await Promise.all(visits)) expect(v).toEqual(["lunch"]);
  },
  T,
);

it(
  "two refreshes at once of one tenant's links; the others wait their turn, and nobody longer than ten seconds",
  async () => {
    const tokens: string[] = [];
    for (let i = 0; i < 5; i++) {
      artifact = ((await artifactCreate(call({ slot, spec: spec() }))) as Loose).artifact.id;
      tokens.push(((await publishing.link(t.tenant, artifact)) as { link: string }).link);
      await publish();
    }
    const go = Promise.withResolvers<void>();
    blocked = go.promise;
    const from = performance.now();
    const visits = tokens.map((x) =>
      view.evaluate({ token: x }).then(
        () => "given",
        (e: ContractError) => e.code,
      ),
    );
    await expect.poll(() => uses).toBe(PUBLIC_LIMITS.tenantRefreshes);
    expect(await Promise.all(visits)).toEqual(Array(5).fill("unavailable"));
    expect(performance.now() - from).toBeLessThan(PUBLIC_LIMITS.waitMs + 5_000);
    expect(uses).toBe(PUBLIC_LIMITS.tenantRefreshes);
    go.resolve();
    second();
    for (const x of tokens) expect(await visit({ token: x })).toHaveProperty("view");
  },
  T,
);

it(
  "stopped during the evaluation: its result is given to nobody",
  async () => {
    await publish();
    during = () => publishing.unpublish(t.tenant, artifact);
    expect(await seen()).toBe("not_found");
    second();
    expect(await seen()).toBe("not_found");
  },
  T,
);

it(
  "paused: said without why, looked at again after 30 seconds, and seen at once when resumed",
  async () => {
    await publish();
    await artifactUpdate(call({ artifact, base_rev: "1.0", spec: spec("amount, item") }));
    expect(await visit({ token })).toEqual({ available: false });
    expect(await seen()).toBe("paused");
    expect(uses).toBe(1);
    clock += PUBLIC_LIMITS.pausedMs;
    expect(await seen()).toBe("paused");
    expect(uses).toBe(2);
    await publish();
    second();
    expect(await seen()).toEqual(["lunch"]);
  },
  T,
);

it(
  "the tenant cannot be read: the result kept until it is fifteen minutes old, then unavailable",
  async () => {
    await publish();
    expect(await seen()).toEqual(["lunch"]);
    closed = new TenantPoolError("pool_closed", "closed");
    clock += PUBLIC_LIMITS.freshMs;
    expect(await seen()).toEqual(["lunch"]);
    clock += PUBLIC_LIMITS.staleMs - PUBLIC_LIMITS.freshMs;
    expect(await seen()).toBe("unavailable");
    closed = undefined;
    expect(await seen()).toEqual(["lunch"]);
  },
  T,
);

it(
  "many at once: one evaluation; past 600 a minute of one link, refused",
  async () => {
    await publish();
    const all = await Promise.all(Array.from({ length: 50 }, seen));
    expect(all).toEqual(Array.from({ length: 50 }, () => ["lunch"]));
    expect(uses).toBe(1);
    const more = await Promise.all(Array.from({ length: PUBLIC_LIMITS.perMinute }, seen));
    expect(more.filter((x) => x === "rate_limited")).toHaveLength(50);
  },
  T,
);

it(
  "kept as the bytes that are sent, the same for every visit; 64 MiB of them, those looked at longest ago dropped",
  async () => {
    const words = (i: number) => `${i} `.padEnd(8_000, "lorem ipsum ");
    for (let i = 0; i < 120; i += 40)
      await write(t.store, call().ctx, {
        sv: 1,
        evidence: [{ kind: "user_message", text: "many" }],
        ops: Array.from({ length: 40 }, (_, k) => ({
          table: `${slot}.spend`,
          intent: "insert",
          set: { item: words(i + k), amount: "12" },
        })),
      } as never);
    const large = spec();
    const queries = { rows: { ...large.queries.rows, max_rows: 500 } };
    const tokens: string[] = [];
    for (let i = 0; i < 72; i++) {
      artifact = ((await artifactCreate(call({ slot, spec: { ...large, queries } }))) as Loose)
        .artifact.id;
      tokens.push(((await publishing.link(t.tenant, artifact)) as { link: string }).link);
      await publish();
    }
    const given = async (x: string | undefined) => {
      const r = await view.evaluate({ token: x });
      if (!(r instanceof Uint8Array)) throw new Error("no bytes");
      return r;
    };
    const one = await given(tokens[0]);
    expect(await given(tokens[0])).toBe(one);
    // Nothing else is kept with them.
    expect(one.buffer.byteLength).toBe(one.byteLength);
    expect(one.byteLength).toBeGreaterThan(900 * 1024);
    expect(one.byteLength).toBeLessThanOrEqual(PUBLIC_LIMITS.resultBytes);
    for (const x of tokens) await given(x);
    expect(uses).toBe(tokens.length);
    const fit = Math.floor(PUBLIC_LIMITS.cacheBytes / one.byteLength);
    expect(fit).toBeLessThan(tokens.length);
    for (const x of tokens.slice(-fit)) await given(x);
    expect(uses).toBe(tokens.length);
    await given(tokens.at(-fit - 1));
    expect(uses).toBe(tokens.length + 1);
  },
  T,
);
