// Sharing an Artifact, in the owner's tenant (12-artifacts/06-sharing §1–§5, §7): what the share
// hash covers, what the other account is given, when it is paused, resumed and ended. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelSlotDeletion,
  confirmSlotDeletion,
  type LinkedProvider,
  linkedProviders,
  previewSlotDeletion,
  resolve,
  type StorageBackend,
  schemaDraft,
  visibleSlots,
  write,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "../app-storage.ts";
import { artifactRegisterFile, FileArtifactRegister } from "../artifact-register-file.ts";
import { cleanUpArtifactRequests } from "../artifact-requests.ts";
import { settleArtifactRegister } from "../artifact-settle.ts";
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
import { CheckIntervals } from "./interval.ts";
import type { ArtifactCall } from "./reads.ts";
import { type SharedCall, sharedEvaluate } from "./share-evaluate.ts";
import {
  ownShares,
  resumeShare,
  shareableNow,
  shareNow,
  withdrawShare,
  writeShare,
} from "./share-owner.ts";
import { SHARES_MAX } from "./share-storage.ts";
import { artifactCreate, artifactDelete, artifactUpdate } from "./writes.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-12T17:30:00.000Z";
const S = APP_SCHEMA;
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-share-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

const watch: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async () => ({
    outcome: "resolved",
    resolution: {
      fields: [
        { name: "day", type: "date", description: "the day" },
        { name: "steps", type: "integer", description: "steps that day" },
      ],
      time: { type: "event", field: "day" },
      structure_version: "1",
    },
  }),
  read: async () => ({
    outcome: "rows",
    rows: [{ day: "2026-12-12", steps: "8000" }],
    filtered: [],
  }),
};
const linked = linkedProviders({ channels: watch });

let t: LocalTenant;
let keys: CursorKeys;
let register: FileArtifactRegister;

const served = (store?: LocalTenant["store"]): ServedTenant => ({
  tenant: t.tenant,
  store: store ?? t.store,
  anchor: t.anchor,
  connections: {} as never,
  linked,
  artifacts: {
    mode: "local",
    role: DEFAULT_APP_ROLE,
    intervals: new CheckIntervals(),
    register,
  },
});
let n = 0;
const call = (params: Record<string, unknown> = {}, now = NOW): ArtifactCall => ({
  tenant: served(),
  ctx: { ...localUserContext(t, { now }), task: `task-${++n}` },
  principal: "user",
  cursors: keys,
  params,
});
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ContractError) return { code: e.code, ...e.detail };
    throw e;
  }
  return undefined;
};
const app = <R>(f: Parameters<typeof withAppStorage<R>>[2]): Promise<R> =>
  t.store.write((tx) => withAppStorage(tx, DEFAULT_APP_ROLE, f));

const field = (id: string | undefined, name: string, more: object = {}) => ({
  ...(id !== undefined ? { id } : {}),
  name,
  type: "text",
  description: `the ${name}`,
  ...more,
});
/** The IDs the slot's first version was given: t1, t2 and f1 to f6 stand for them below. */
let ids: Record<string, string> = {};
/** The tables of a slot, with the IDs of its first version when `known`. */
const tables = (known: boolean) => {
  const id = (x: string) => (known ? ids[x] : undefined);
  return [
    {
      ...(known ? { id: ids["t1"] } : {}),
      name: "spend",
      kind: "base",
      description: "one row per purchase",
      time: { type: "none" },
      fields: [
        field(id("f1"), "item", { required: true }),
        field(id("f2"), "amount", { type: "decimal", scale: 2 }),
        field(id("f3"), "day", { type: "date" }),
        field(id("f4"), "shop"),
      ],
    },
    {
      ...(known ? { id: ids["t2"] } : {}),
      name: "refunds",
      kind: "base",
      description: "one row per refund",
      time: { type: "none" },
      fields: [
        field(id("f5"), "item", { required: true }),
        field(id("f6"), "amount", { type: "decimal", scale: 2 }),
      ],
    },
  ];
};
type Tables = ReturnType<typeof tables>;

let slots = 0;
let slot: string;
let sv: number;
const document = (base: number | null, ts: readonly unknown[]) => ({
  document: { slot, base_version: base, timezone: "UTC", tables: ts },
});
/** Switches the slot to a version with `ts` changed, confirmed when it has to be. */
const change = async (edit: (ts: Tables) => unknown) => {
  const ts = tables(true);
  const changed = (edit(ts) as readonly unknown[] | undefined) ?? ts;
  const r = (await schemaDraft(t.store, call().ctx, document(sv, changed) as never, {
    linked,
  })) as Loose;
  if (r.item !== undefined)
    await resolve(t.store, call().ctx, {
      id: r.item.id,
      decision: "confirm",
      item_ver: r.item.item_ver,
    } as never);
  sv = r.sv ?? sv + 1;
};
const spend = async (item: string, amount: string, day: string) =>
  (
    (await write(t.store, call().ctx, {
      sv,
      evidence: [{ kind: "user_message", text: item }],
      ops: [
        { table: `${slot}.spend`, intent: "insert", set: { item, amount, day, shop: "corner" } },
      ],
    } as never)) as Loose
  ).ops[0].target.row as string;

const SPEC = {
  spec_version: 1,
  title: "Spending",
  params: { period: { kind: "date_range", label: "Period", default: "this_month" } },
  queries: {
    total: {
      sql: "SELECT sum(amount) AS total, count(*) AS n FROM spend WHERE day BETWEEN $1 AND $2",
      args: [
        { param: "period", part: "from" },
        { param: "period", part: "to" },
      ],
    },
    rows: { sql: "SELECT item, amount, shop FROM spend ORDER BY item" },
    back: { sql: "SELECT item AS returned FROM refunds" },
  },
  blocks: [
    { id: "kpis", type: "stats", query: "total", items: [{ label: "Spent", column: "total" }] },
    {
      id: "all",
      type: "table",
      query: "rows",
      columns: [
        { label: "Item", column: "item" },
        { label: "Amount", column: "amount" },
      ],
    },
    { id: "say", type: "insight", body: "Mostly lunch.", based_on: ["total", "back"] },
    { id: "own", type: "list", query: "back", column: "returned", hidden: true },
  ],
};

const create = async (spec: unknown = SPEC): Promise<string> =>
  ((await artifactCreate(call({ slot, spec }))) as Loose).artifact.id;
const update = async (id: string, spec: unknown) => {
  const rev = await app(async (a) =>
    Number(
      (await a.query<{ rev: number }>(`SELECT rev FROM ${S}.artifacts WHERE id = $1`, [id])).rows[0]
        ?.rev,
    ),
  );
  await artifactUpdate(call({ artifact: id, base_rev: `${rev}.0`, spec }));
};
const newId = (p: "sh" | "vw") => `${p}_${String(++n).padStart(16, "0")}`;
const indexed = async () => true;
/** Shares `artifact` as it is with a new viewer. */
const share = async (artifact: string) => {
  const { hash } = await shareableNow(call(), artifact);
  const s = { share: newId("sh"), viewer: newId("vw") };
  await writeShare(call(), { artifact, ...s, hash, indexed });
  return s;
};
const see = (
  s: { share: string; viewer: string },
  o: { params?: unknown; etag?: string; now?: string; store?: LocalTenant["store"] } = {},
): Promise<Loose> => {
  const c: SharedCall = {
    tenant: served(o.store),
    ctx: localUserContext(t, { now: o.now ?? NOW }),
    cursors: keys,
    ...s,
    params: o.params,
    ...(o.etag !== undefined ? { ifNoneMatch: o.etag } : {}),
  };
  return sharedEvaluate(c);
};
const standing = async (artifact: string) => (await ownShares(call(), artifact))[0] as Loose;

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  register = new FileArtifactRegister(artifactRegisterFile(controlDir(home)));
}, T);
afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  slot = `money_${++slots}`;
  sv = 1;
  await schemaDraft(t.store, call().ctx, document(null, tables(false)) as never);
  ids = await t.store.read(async (tx) => {
    const all = await visibleSlots(tx, { kind: "all" });
    const [a, b] = all.find((x) => x.name === slot)?.compiled.tables ?? [];
    return Object.fromEntries([
      ["t1", a?.id],
      ["t2", b?.id],
      ...[...(a?.fields ?? []), ...(b?.fields ?? [])].map((f, i) => [`f${i + 1}`, f.id]),
    ]) as Record<string, string>;
  });
  await spend("lunch", "12.50", "2026-12-10");
}, T);

describe("what the other account is given", () => {
  it(
    "the bound columns, the blocks shown, the parameters; nothing of the queries, the hidden block, the IDs",
    async () => {
      const id = await create();
      const s = await share(id);
      const r = await see(s);
      expect(r).toEqual({
        share: s.share,
        at: NOW,
        view: {
          spec_version: 1,
          title: "Spending",
          params: SPEC.params,
          blocks: [SPEC.blocks[0], SPEC.blocks[1], { ...SPEC.blocks[2], based_on: ["total"] }],
        },
        params: {
          period: {
            kind: "date_range",
            preset: "this_month",
            from: "2026-12-01",
            to: "2026-12-31",
          },
        },
        timezone: "UTC",
        etag: expect.any(String),
        queries: {
          total: {
            status: "ok",
            columns: [expect.objectContaining({ name: "total" })],
            rows: [["12.5"]],
          },
          rows: {
            status: "ok",
            columns: [
              expect.objectContaining({ name: "item" }),
              expect.objectContaining({ name: "amount" }),
            ],
            rows: [["lunch", "12.5"]],
          },
        },
        blocks_meta: { say: { written_at: NOW } },
      });
      const text = JSON.stringify(r);
      for (const x of ["SELECT", "corner", "shop", "back", "returned", id, "sl_"])
        expect(text).not.toContain(x);
    },
    T,
  );

  it(
    "live: a later write is there; the etag moves with it and not with the clock, and is each share's own",
    async () => {
      const id = await create();
      const [a, b] = [await share(id), await share(id)];
      const first = await see(a);
      expect(await see(a, { etag: first.etag, now: "2026-12-12T18:00:00.000Z" })).toEqual({
        not_modified: true,
        etag: first.etag,
      });
      expect((await see(b)).etag).not.toBe(first.etag);
      await spend("dinner", "30.00", "2026-12-11");
      const then = await see(a, { etag: first.etag });
      expect(then.queries.total.rows).toEqual([["42.5"]]);
    },
    T,
  );

  it(
    "data disputed or awaiting is only said to be there; a mark that tells of a deletion is not said at all",
    async () => {
      const s = await share(await create());
      const row = await spend("tea", "3.00", "2026-12-12");
      const mark = (flag: string) =>
        t.store.write((tx) =>
          tx.query(
            `INSERT INTO flags (table_id, row_id, flag, item_id, fields, spans)
             VALUES ($1, $2, $3, 'pi_X', NULL, NULL)`,
            [ids["t1"] as string, row, flag],
          ),
        );
      await mark("premise_changed");
      expect((await see(s)).queries.rows).not.toHaveProperty("marked");
      await mark("disputed");
      const r = await see(s);
      expect(r.queries.rows.marked).toBe(true);
      expect(JSON.stringify(r)).not.toContain("pi_X");
      expect(JSON.stringify(r)).not.toContain("marks_summary");
    },
    T,
  );

  it(
    "only the parameters declared; paused, a wrong parameter is not told",
    async () => {
      const id = await create();
      const s = await share(id);
      expect(await refusal(see(s, { params: { colour: "red" } }))).toMatchObject({
        code: "invalid_argument",
        param: "params/colour",
      });
      await update(id, {
        ...SPEC,
        params: { period: { ...SPEC.params.period, default: "today" } },
      });
      expect(await see(s, { params: { colour: "red" } })).toEqual({
        share: s.share,
        available: false,
      });
    },
    T,
  );

  it(
    "another viewer's share, one that is not there, one of a kind not known: the one answer",
    async () => {
      const s = await share(await create());
      const none = { code: "not_found", reason: "share" };
      expect(await refusal(see({ ...s, viewer: newId("vw") }))).toEqual(none);
      expect(await refusal(see({ ...s, share: newId("sh") }))).toEqual(none);
      await app((a) =>
        a.query(`UPDATE ${S}.artifact_shares SET kind = 'link' WHERE id = $1`, [s.share]),
      );
      expect(await refusal(see(s))).toEqual(none);
    },
    T,
  );
});

describe("paused, resumed", () => {
  it(
    "what the Agent writes and lays out does not pause; a query, a parameter, a bound column does",
    async () => {
      const id = await create();
      const s = await share(id);
      await update(id, {
        ...SPEC,
        title: "Money",
        blocks: [{ id: "new", type: "text", body: "Look." }, ...SPEC.blocks],
      });
      expect((await see(s)).view.title).toBe("Money");
      for (const [spec, changes] of [
        [
          { ...SPEC, queries: { ...SPEC.queries, rows: { ...SPEC.queries.rows, max_rows: 3 } } },
          {
            queries: [
              {
                name: "rows",
                before: SPEC.queries.rows,
                after: { ...SPEC.queries.rows, max_rows: 3 },
              },
            ],
          },
        ],
        [
          { ...SPEC, params: { period: { ...SPEC.params.period, presets: ["today"] } } },
          { params: [expect.objectContaining({ name: "period" })] },
        ],
        [
          {
            ...SPEC,
            blocks: [...SPEC.blocks, { id: "where", type: "text", body: "{{total.n}} times" }],
          },
          { columns_added: [{ query: "total", column: "n" }] },
        ],
        [
          { ...SPEC, blocks: SPEC.blocks.filter((b) => b.id !== "all") },
          {
            columns_removed: [
              { query: "rows", column: "amount" },
              { query: "rows", column: "item" },
            ],
          },
        ],
      ] as const) {
        await update(id, spec);
        expect(await see(s)).toEqual({ share: s.share, available: false });
        const own = await standing(id);
        expect(own.state).toBe("paused");
        expect(own.changes).toEqual({
          queries: [],
          params: [],
          columns_added: [],
          columns_removed: [],
          tables: [],
          ...changes,
        });
      }
      // Back to what was confirmed: it goes on by itself.
      await update(id, SPEC);
      expect((await see(s)).queries.total.status).toBe("ok");
      expect(await standing(id)).toMatchObject({ state: "active" });
    },
    T,
  );

  it(
    "a query and a parameter with the name of a member of every object: said as added, and as removed",
    async () => {
      const id = await create();
      const s = await share(id);
      const more = {
        ...SPEC,
        params: {
          ...SPEC.params,
          constructor: { kind: "date_range", label: "Other", default: "today" },
        },
        queries: { ...SPEC.queries, constructor: { sql: "SELECT shop FROM spend" } },
        blocks: [...SPEC.blocks, { id: "l", type: "list", query: "constructor", column: "shop" }],
      };
      await update(id, more);
      const own = await standing(id);
      expect(own.changes).toEqual({
        queries: [{ name: "constructor", after: more.queries.constructor }],
        params: [{ name: "constructor", after: expect.objectContaining({ label: "Other" }) }],
        columns_added: [{ query: "constructor", column: "shop" }],
        columns_removed: [],
        tables: [],
      });
      await resumeShare(call(), { artifact: id, share: s.share, acceptance: own.acceptance });
      expect((await see(s)).queries.constructor.rows).toEqual([["corner"]]);
      await update(id, SPEC);
      expect((await standing(id)).changes).toMatchObject({
        queries: [{ name: "constructor", before: more.queries.constructor }],
        params: [{ name: "constructor" }],
        columns_removed: [{ query: "constructor", column: "shop" }],
      });
    },
    T,
  );

  it.each<[string, (ts: Tables) => unknown, object]>([
    [
      "a field renamed",
      (ts) => Object.assign(ts[0]?.fields[1] as object, { name: "cost" }),
      { tables: [{ name: "spend", changed: ["fields"] }] },
    ],
    [
      "a field added",
      (ts) => void ts[0]?.fields.push(field(undefined, "tip") as never),
      { tables: [{ name: "spend", changed: ["fields"] }] },
    ],
    [
      "two tables given each other's names",
      (ts) => {
        Object.assign(ts[0] as object, { name: "refunds" });
        Object.assign(ts[1] as object, { name: "spend" });
      },
      {},
    ],
  ])(
    "%s: pauses, and what changed is said",
    async (what, edit, changes) => {
      const id = await create({
        ...SPEC,
        params: undefined,
        queries: {
          rows: { sql: "SELECT item, amount FROM spend" },
          back: { sql: "SELECT item AS returned FROM refunds" },
        },
        blocks: [SPEC.blocks[1]],
      });
      const s = await share(id);
      await change((ts) => void edit(ts));
      expect(await see(s)).toEqual({ share: s.share, available: false });
      const own = await standing(id);
      expect(own).toMatchObject({ state: "paused", changes });
      const c = own.changes;
      // Whatever it was, something is said.
      expect(c.queries.length + c.params.length + c.tables.length, what).toBeGreaterThan(0);
      if (own.blocked === undefined) {
        await resumeShare(call(), { artifact: id, share: s.share, acceptance: own.acceptance });
        expect(await standing(id)).toMatchObject({ state: "active" });
      }
    },
    T,
  );

  it(
    "a description, an alias, a display name, a limit of values: goes on",
    async () => {
      const s = await share(await create());
      await change((ts) => {
        Object.assign(ts[0] as object, { description: "purchases", label: { en: "Spending" } });
        Object.assign(ts[0]?.fields[1] as object, {
          description: "how much it was",
          aliases: ["cost"],
          label: { en: "Amount" },
          min: "0",
          max: "100000",
        });
      });
      const r = await see(s);
      expect(r.queries.total.status).toBe("ok");
      expect(r.queries.rows.columns[1].label).toEqual({ en: "Amount" });
    },
    T,
  );

  it(
    "resumed only with what was shown: changed again since, refused",
    async () => {
      const id = await create();
      const s = await share(id);
      const rows = (max_rows: number) => ({
        ...SPEC,
        queries: { ...SPEC.queries, rows: { ...SPEC.queries.rows, max_rows } },
      });
      await update(id, rows(3));
      const { acceptance } = await standing(id);
      await update(id, rows(4));
      const resume = (a: string) =>
        resumeShare(call(), { artifact: id, share: s.share, acceptance: a });
      expect(await refusal(resume(acceptance))).toEqual({
        code: "confirmation_mismatch",
        reason: "changed",
      });
      await resume((await standing(id)).acceptance);
      expect((await see(s)).queries.rows.status).toBe("ok");
    },
    T,
  );

  it(
    "a derived table's rule, at any depth, is part of it",
    async () => {
      const derived = (id: string | undefined, name: string, sql: string, fields: string[]) => ({
        ...(id !== undefined ? { id } : {}),
        name,
        kind: "derived",
        description: name,
        rule: { sql, time_dependency: "none" },
        fields: fields.map((f) => ({ name: f, description: f })),
      });
      await change((ts) => [
        ...ts,
        derived(
          undefined,
          "by_item",
          "SELECT item AS item, sum(amount) AS total FROM spend GROUP BY item",
          ["item", "total"],
        ),
      ]);
      const id = await create({
        spec_version: 1,
        title: "By item",
        queries: { q: { sql: "SELECT item, total FROM by_item" } },
        blocks: [{ id: "l", type: "list", query: "q", column: "item" }],
      });
      const { content } = await shareableNow(call(), id);
      const kinds = Object.values(content.tables).map((x) => x.kind);
      expect(kinds.sort()).toEqual(["base", "derived"]);
      expect(Object.keys(content.tables)).toContain(ids["t1"]);
      // What it is computed from changed: the query and the derived table are as they were.
      const s = await share(id);
      expect((await see(s)).queries.q.status).toBe("ok");
      const [by] = await t.store.read(async (tx) =>
        (await visibleSlots(tx, { kind: "all" }))
          .filter((x) => x.name === slot)
          .flatMap((x) => x.compiled.tables.filter((y) => y.kind === "derived")),
      );
      await change((ts) => {
        ts[0]?.fields.push(field(undefined, "tip") as never);
        const d = derived(
          by?.id,
          "by_item",
          "SELECT item AS item, sum(amount) AS total FROM spend GROUP BY item",
          ["item", "total"],
        );
        const known = d.fields.map((f, i) => ({ ...f, id: by?.fields[i]?.id }));
        return [...ts, { ...d, fields: known }];
      });
      expect(await see(s)).toEqual({ share: s.share, available: false });
      expect((await standing(id)).changes.tables).toEqual([
        { table: ids["t1"], name: "spend", changed: ["fields"] },
      ]);
    },
    T,
  );
});

describe("what cannot be shared", () => {
  it(
    "a linked table read, directly; none of it read for the check",
    async () => {
      slot = `watch_${slots}`;
      await schemaDraft(
        t.store,
        call().ctx,
        document(null, [
          {
            name: "steps",
            kind: "linked",
            description: "steps, from the watch",
            link: { provider: "channels", target: "watch/steps" },
          },
        ]) as never,
        { linked },
      );
      const id = await create({
        spec_version: 1,
        title: "Steps",
        queries: { q: { sql: "SELECT day, steps FROM steps" } },
        blocks: [{ id: "l", type: "chart", kind: "bar", query: "q", x: "day", y: ["steps"] }],
      });
      expect(await refusal(shareableNow(call(), id))).toEqual({
        code: "invalid_argument",
        reason: "share_linked_table",
        tables: [{ name: "steps" }],
      });
    },
    T,
  );

  it(
    "a linked table read through a derived one: named, with the derived table the query reads",
    async () => {
      await change((ts) => [
        ...ts,
        {
          name: "steps",
          kind: "linked",
          description: "steps, from the watch",
          link: { provider: "channels", target: "watch/steps" },
        },
        {
          name: "walked",
          kind: "derived",
          description: "days walked",
          rule: {
            sql: "SELECT day AS day, sum(steps) AS steps FROM steps GROUP BY day",
            time_dependency: "now",
          },
          fields: ["day", "steps"].map((f) => ({ name: f, description: f })),
        },
      ]);
      const id = await create({
        spec_version: 1,
        title: "Steps",
        queries: { q: { sql: "SELECT day, steps FROM walked" } },
        blocks: [{ id: "l", type: "chart", kind: "bar", query: "q", x: "day", y: ["steps"] }],
      });
      expect(await refusal(shareableNow(call(), id))).toEqual({
        code: "invalid_argument",
        reason: "share_linked_table",
        tables: [{ name: "steps", via: "walked" }],
      });
    },
    T,
  );

  it(
    "a table only counted, none of its fields named: covered, or refused when it is a linked one",
    async () => {
      const steps = {
        name: "steps",
        kind: "linked",
        description: "steps, from the watch",
        link: { provider: "channels", target: "watch/steps" },
      };
      await change((ts) => [...ts, steps]);
      const counting = (from: string) =>
        create({
          spec_version: 1,
          title: "How many",
          queries: { q: { sql: `SELECT count(*) AS n FROM ${from}` } },
          blocks: [{ id: "l", type: "list", query: "q", column: "n" }],
        });
      expect(await refusal(shareableNow(call(), await counting("steps")))).toMatchObject({
        reason: "share_linked_table",
        tables: [{ name: "steps" }],
      });
      // A derived rule that only counts, by which a table could be read and not told, is refused.
      for (const from of ["spend", "steps"])
        await expect(
          change((ts) => [
            ...ts,
            steps,
            {
              name: "how_many",
              kind: "derived",
              description: "how many rows",
              rule: { sql: `SELECT count(*) AS n FROM ${from}`, time_dependency: "now" },
              fields: [{ name: "n", description: "how many" }],
            },
          ]),
        ).rejects.toMatchObject({ code: "not_in_this_version" });
      const id = await counting("spend");
      expect(Object.keys((await shareableNow(call(), id)).content.tables)).toEqual([ids["t1"]]);
      const s = await share(id);
      expect((await see(s)).queries.q.rows).toEqual([["1"]]);
      await change((ts) => {
        ts[0]?.fields.push(field(undefined, "tip") as never);
        return [...ts, steps];
      });
      expect(await see(s)).toEqual({ share: s.share, available: false });
    },
    T,
  );

  it(
    "a query that does not bind any more: not newly shared; a share made is paused, with no way to resume",
    async () => {
      const id = await create();
      const s = await share(id);
      await change((ts) => [
        {
          ...ts[0],
          fields: ts[0]?.fields.filter((f) => f.name !== "shop"),
          drop_fields: ["shop"],
        },
      ]);
      const r = await refusal(shareableNow(call(), id));
      expect(r).toMatchObject({ reason: "share_unavailable" });
      expect(await see(s)).toEqual({ share: s.share, available: false });
      expect(await standing(id)).toMatchObject({ state: "paused", blocked: "share_unavailable" });
    },
    T,
  );

  it(
    `more than ${SHARES_MAX}`,
    async () => {
      const id = await create();
      for (let i = 0; i < SHARES_MAX; i++) await share(id);
      expect(await refusal(shareableNow(call(), id, { room: true }))).toMatchObject({
        reason: "too_many_shares",
      });
      await withdrawShare(call(), (await standing(id)).share.id);
      expect(await refusal(shareableNow(call(), id, { room: true }))).toBeUndefined();
    },
    T,
  );
});

describe("written once, ended for good", () => {
  it(
    "written again: as it is, not a second one; another hash: refused, nothing written",
    async () => {
      const id = await create();
      const { hash } = await shareableNow(call(), id);
      const o = { artifact: id, share: newId("sh"), viewer: newId("vw"), hash, indexed };
      expect(await refusal(writeShare(call(), { ...o, hash: "1.other" }))).toMatchObject({
        code: "confirmation_mismatch",
        reason: "changed",
      });
      expect(await shareNow(call(), o.share)).toBeUndefined();
      const first = await writeShare(call(), o);
      expect(await writeShare(call({}, "2026-12-12T19:00:00.000Z"), o)).toEqual(first);
      expect(await ownShares(call(), id)).toHaveLength(1);
    },
    T,
  );

  it(
    "written again after the Artifact changed: as it is; withdrawn since: said so; of another Artifact or viewer: not there",
    async () => {
      const [id, other] = [await create(), await create()];
      const { hash } = await shareableNow(call(), id);
      const o = { artifact: id, share: newId("sh"), viewer: newId("vw"), hash, indexed };
      const first = await writeShare(call(), o);
      await update(id, {
        ...SPEC,
        params: { period: { ...SPEC.params.period, default: "today" } },
      });
      expect(await writeShare(call(), o)).toEqual(first);
      for (const wrong of [{ artifact: other }, { viewer: newId("vw") }])
        expect(await refusal(writeShare(call(), { ...o, ...wrong }))).toEqual({
          code: "not_found",
          reason: "share",
        });
      await withdrawShare(call(), o.share);
      expect(await refusal(writeShare(call(), o))).toMatchObject({
        code: "invalid_argument",
        reason: "share_withdrawn",
      });
    },
    T,
  );

  it(
    "a second share for the same viewer: refused; one a restore made void does not count",
    async () => {
      const id = await create();
      const s = await share(id);
      const { hash } = await shareableNow(call(), id);
      const next = { artifact: id, share: newId("sh"), viewer: s.viewer, hash, indexed };
      expect(await refusal(writeShare(call(), next))).toMatchObject({
        code: "invalid_argument",
        reason: "already_has_access",
      });
      expect(await shareNow(call(), next.share)).toBeUndefined();
      await app((a) =>
        a.query(`UPDATE ${S}.artifact_shares SET restore_count = -1 WHERE id = $1`, [s.share]),
      );
      await writeShare(call(), next);
      expect((await ownShares(call(), id)).map((x) => x.share.id)).toEqual([next.share]);
      expect(await shareNow(call(), s.share)).toMatchObject({ state: "withdrawn" });
    },
    T,
  );

  it(
    "a share for the same viewer whose index row is gone, as after an older control database: ended, and the new one written; the viewer's other Artifact is left",
    async () => {
      const [id, other] = [await create(), await create()];
      const viewer = newId("vw");
      const write = async (artifact: string, index: (share: string) => Promise<boolean>) => {
        const { hash } = await shareableNow(call(), artifact);
        const share = newId("sh");
        await writeShare(call(), { artifact, share, viewer, hash, indexed: index });
        return { share, viewer };
      };
      const kept = await write(other, indexed);
      const old = await write(id, indexed);
      // Not read is not gone: nothing ended, nothing written.
      const failed = write(id, async () => {
        throw new Error("the control database is gone");
      });
      expect(await refusal(failed)).toMatchObject({ code: "unavailable", reason: "busy" });
      expect((await ownShares(call(), id)).map((x) => x.share.id)).toEqual([old.share]);
      const asked: string[] = [];
      const next = await write(id, async (x) => {
        // Asked once the share is seen, and before anything is changed.
        expect(await shareNow(call(), x)).toMatchObject({ state: "active" });
        asked.push(x);
        return false;
      });
      expect(asked).toEqual([old.share]);
      expect(await shareNow(call(), old.share)).toMatchObject({ state: "withdrawn" });
      expect(await refusal(see(old))).toMatchObject({ reason: "share" });
      for (const x of [next, kept]) expect((await see(x)).queries.total.status).toBe("ok");
    },
    T,
  );

  it(
    "withdrawn: gives nothing, keeps nothing of what it covered, is not written again; the viewer can be given another",
    async () => {
      const id = await create();
      const s = await share(id);
      await withdrawShare(call(), s.share);
      await withdrawShare(call({}, "2026-12-13T00:00:00.000Z"), s.share);
      await withdrawShare(call(), newId("sh"));
      expect(await refusal(see(s))).toEqual({ code: "not_found", reason: "share" });
      const left = await shareNow(call(), s.share);
      expect(left).toMatchObject({
        state: "withdrawn",
        share: { content: null, withdrawnAt: NOW },
      });
      const { hash } = await shareableNow(call(), id);
      expect(
        await refusal(writeShare(call(), { artifact: id, ...s, hash, indexed })),
      ).toMatchObject({
        reason: "share_withdrawn",
      });
      const next = { share: newId("sh"), viewer: s.viewer };
      await writeShare(call(), { artifact: id, ...next, hash, indexed });
      expect((await see(next)).share).toBe(next.share);
      // Kept 30 days, then gone.
      const clean = (now: string) =>
        cleanUpArtifactRequests(t.store, DEFAULT_APP_ROLE, now, (e) => {
          throw e;
        });
      await clean("2027-01-11T17:29:00.000Z");
      expect(await shareNow(call(), s.share)).toBeDefined();
      await clean("2027-01-11T17:30:00.000Z");
      expect(await shareNow(call(), s.share)).toBeUndefined();
      expect((await see(next)).share).toBe(next.share);
    },
    T,
  );

  it(
    "deleted with the Artifact; all of them with a restore",
    async () => {
      const [a, b] = [await create(), await create()];
      const [x, y] = [await share(a), await share(b)];
      await artifactDelete(call({ artifact: a, base_rev: "1.0" }));
      expect(await refusal(see(x))).toMatchObject({ reason: "share" });
      expect(await shareNow(call(), x.share)).toBeUndefined();
      await settleArtifactRegister({
        store: t.store,
        register,
        tenant: t.tenant,
        restoreCount: (await register.read(t.tenant)).redeletedUpTo + 1,
        role: DEFAULT_APP_ROLE,
      });
      expect(await refusal(see(y))).toMatchObject({ reason: "share" });
    },
    T,
  );
});

describe("checked once more before it is given", () => {
  /** The store, `then` run once after the first query of an evaluation has run. */
  const during = (then: () => Promise<unknown>): LocalTenant["store"] => {
    let done = false;
    return new Proxy(t.store, {
      get(target, k) {
        const v = Reflect.get(target, k, target) as unknown;
        if (typeof v !== "function") return v;
        if (k !== "read") return v.bind(target);
        return async (f: (tx: { query(sql: string, p?: unknown): unknown }) => unknown) => {
          let ran = false;
          const r = await (target.read as (f: unknown) => Promise<unknown>)((tx: Loose) =>
            f(
              new Proxy(tx, {
                get(x, m) {
                  const w = Reflect.get(x, m, x) as unknown;
                  if (typeof w !== "function") return w;
                  return (...args: unknown[]) => {
                    if (typeof args[0] === "string" && /sum\(/i.test(args[0])) ran = true;
                    return (w as (...a: unknown[]) => unknown).apply(x, args);
                  };
                },
              }),
            ),
          );
          if (ran && !done) {
            done = true;
            await then();
          }
          return r;
        };
      },
    });
  };

  it(
    "withdrawn meanwhile: nothing given",
    async () => {
      const s = await share(await create());
      let ran = false;
      const store = during(async () => {
        ran = true;
        await withdrawShare(call(), s.share);
      });
      expect(await refusal(see(s, { store }))).toEqual({ code: "not_found", reason: "share" });
      expect(ran).toBe(true);
    },
    T,
  );

  it.each([
    ["for good: paused", false],
    ["and put back: started again, and given", true],
  ])(
    "the slot frozen meanwhile, %s",
    async (_, back) => {
      const s = await share(await create());
      let ran = 0;
      const store = during(async () => {
        ran++;
        const c = () => call().ctx;
        const slot_id = await t.store.read(
          async (tx) =>
            (await visibleSlots(tx, { kind: "all" })).find((x) => x.name === slot)?.slot as string,
        );
        const { binding } = await previewSlotDeletion(t.store, c(), { slot_id } as never);
        const d = await confirmSlotDeletion(t.store, t.anchor, c(), { binding, handle: "dc_s" });
        if (back) await cancelSlotDeletion(t.store, t.anchor, c(), { deletion: d.deletion.id });
      });
      const r = await see(s, { store });
      expect(ran).toBe(1);
      if (back) expect(r.queries.total.rows).toEqual([["12.5"]]);
      else expect(r).toEqual({ share: s.share, available: false });
    },
    T,
  );

  it(
    "the schema switched meanwhile: started again, and paused by what it is now",
    async () => {
      const s = await share(await create());
      let ran = false;
      const store = during(async () => {
        ran = true;
        await change((ts) => void ts[0]?.fields.push(field(undefined, "tip") as never));
      });
      expect(await see(s, { store })).toEqual({ share: s.share, available: false });
      expect(ran).toBe(true);
    },
    T,
  );
});
